package resources

import (
	"bytes"
	"context"
	"crypto/sha1"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/gofrs/flock"
)

func TestAutomaticEmptyResourceNeedsNoGit(t *testing.T) {
	originalPath := os.Getenv("PATH")
	t.Setenv("PATH", t.TempDir())
	ctx := context.Background()
	manager := New(filepath.Join(t.TempDir(), "resources"))
	result, err := manager.Create(ctx, testProjectID)
	if err != nil {
		t.Fatal(err)
	}
	if result.Commit != EmptyRevision {
		t.Fatal(result)
	}
	body := []byte(fmt.Sprintf("commit %d\x00%s", len(emptyCommitBody), emptyCommitBody))
	digest := sha1.Sum(body)
	if hex.EncodeToString(digest[:]) != EmptyRevision {
		t.Fatal("The empty commit body and identifier disagree")
	}
	files, err := manager.ListFiles(ctx, testProjectID, result.Commit)
	if err != nil || len(files) != 0 {
		t.Fatalf("files %v %v", files, err)
	}
	run := t.TempDir()
	if err = manager.Prepare(ctx, testProjectID, result.Commit, run); err != nil {
		t.Fatal(err)
	}
	entries, err := os.ReadDir(filepath.Join(run, "project"))
	if err != nil || len(entries) != 0 {
		t.Fatalf("prepare %v %v", entries, err)
	}
	if _, err = manager.ReadFile(ctx, testProjectID, result.Commit, "missing.md"); !os.IsNotExist(err) {
		t.Fatal(err)
	}
	repository, _ := manager.repository(testProjectID)
	if _, err = os.Stat(filepath.Join(repository, "objects")); !os.IsNotExist(err) {
		t.Fatal("Create eagerly initialized Git", err)
	}
	if _, err = manager.ListFiles(ctx, strings.Repeat("e", 32), EmptyRevision); err == nil {
		t.Fatal("An unowned empty revision was accepted")
	}
	// A later execution can install the native dependency without replacing data.
	t.Setenv("PATH", originalPath)
	writeFile(t, filepath.Join(run, "project"), "report.md", "# First result\n")
	commit, changes, err := manager.Capture(ctx, testProjectID, result.Commit, run)
	if err != nil || len(changes) != 1 {
		t.Fatalf("capture %s %v %v", commit, changes, err)
	}
	if err = checkCommit(ctx, repository, EmptyRevision); err != nil {
		t.Fatal(err)
	}
	cancelled, cancel := context.WithCancel(ctx)
	cancel()
	if err = checkCommit(cancelled, repository, commit); !errors.Is(err, context.Canceled) {
		t.Fatalf("A cancelled read was reported as a missing revision: %v", err)
	}
	patch, err := manager.ExportPatch(ctx, testProjectID, EmptyRevision, commit)
	if err != nil || !strings.Contains(string(patch), "+# First result") {
		t.Fatalf("patch %s %v", patch, err)
	}
	content, err := manager.ReadFile(ctx, testProjectID, commit, "report.md")
	if err != nil || string(content) != "# First result\n" {
		t.Fatalf("result %s %v", content, err)
	}
	// The original empty revision remains available without native tools.
	t.Setenv("PATH", t.TempDir())
	if files, err = manager.ListFiles(ctx, testProjectID, EmptyRevision); err != nil || len(files) != 0 {
		t.Fatalf("empty after capture %v %v", files, err)
	}
}

func TestEmptyMaterializationRecoversPartialGitInitialization(t *testing.T) {
	ctx := context.Background()
	manager := New(filepath.Join(t.TempDir(), "resources"))
	if _, err := manager.Create(ctx, testProjectID); err != nil {
		t.Fatal(err)
	}
	repository, _ := manager.repository(testProjectID)
	if _, err := git(ctx, repository, nil, "init", "--bare", "--template=", "--object-format=sha1", repository); err != nil {
		t.Fatal(err)
	}
	if _, err := git(ctx, repository, nil, "mktree"); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if err := materializeEmptyResource(ctx, repository); err != nil {
			t.Fatal(err)
		}
	}
	body, err := git(ctx, repository, nil, "cat-file", "commit", EmptyRevision)
	if err != nil || string(body) != emptyCommitBody {
		t.Fatalf("commit %s %v", body, err)
	}
}

func TestEmptyMaterializationAcrossManagers(t *testing.T) {
	for _, initial := range []string{"marker", "partial Git initialization"} {
		t.Run(initial, func(t *testing.T) {
			ctx := t.Context()
			root := filepath.Join(t.TempDir(), "resources")
			human, runner := New(root), New(root)
			if _, err := human.Create(ctx, testProjectID); err != nil {
				t.Fatal(err)
			}
			repository, _ := human.repository(testProjectID)
			if initial == "partial Git initialization" {
				if _, err := git(ctx, repository, nil, "init", "--bare", "--template=", "--object-format=sha1", repository); err != nil {
					t.Fatal(err)
				}
				if _, err := git(ctx, repository, nil, "mktree"); err != nil {
					t.Fatal(err)
				}
			}
			marker := filepath.Join(repository, emptyResourceMarker)
			before, err := os.Stat(marker)
			if err != nil {
				t.Fatal(err)
			}
			held := flock.New(marker, flock.SetFlag(os.O_RDONLY))
			if err := held.Lock(); err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { _ = held.Close() })
			wait, cancel := context.WithTimeout(ctx, 250*time.Millisecond)
			_, err = human.WriteFile(wait, testProjectID, EmptyRevision, "too-early", nil)
			cancel()
			if !errors.Is(err, context.DeadlineExceeded) {
				t.Fatalf("write while marker locked: %v", err)
			}
			if err = held.Close(); err != nil {
				t.Fatal(err)
			}
			var archive bytes.Buffer
			if err = writeArchive(ctx, snapshot{"runner.txt": {content: []byte("task result")}}, &archive); err != nil {
				t.Fatal(err)
			}
			type result struct {
				commit, name, content string
				err                   error
			}
			results := make(chan result, 2)
			start := make(chan struct{})
			go func() {
				<-start
				commit, err := human.WriteFile(ctx, testProjectID, EmptyRevision, "human.txt", []byte("human edit"))
				results <- result{commit, "human.txt", "human edit", err}
			}()
			go func() {
				<-start
				commit, _, err := runner.CaptureArchive(ctx, testProjectID, EmptyRevision, &archive, Policy{})
				results <- result{commit, "runner.txt", "task result", err}
			}()
			close(start)
			for range 2 {
				wrote := <-results
				if wrote.err != nil {
					t.Errorf("save %s: %v", wrote.name, wrote.err)
					continue
				}
				content, err := human.ReadFile(ctx, testProjectID, wrote.commit, wrote.name)
				if err != nil || string(content) != wrote.content {
					t.Errorf("read %s: %q, %v", wrote.name, content, err)
				}
			}
			after, err := os.Stat(marker)
			if err != nil || !os.SameFile(before, after) || before.Mode() != after.Mode() {
				t.Fatalf("empty marker replaced or mode changed: %v", err)
			}
			if err := checkEmptyResource(repository); err != nil {
				t.Fatal(err)
			}
			if err := checkCommit(ctx, repository, EmptyRevision); err != nil {
				t.Fatal(err)
			}
			if err := held.Lock(); err != nil {
				t.Fatal(err)
			}
			ready, cancel := context.WithTimeout(ctx, time.Second)
			defer cancel()
			if err := materializeEmptyResource(ready, repository); err != nil {
				t.Fatalf("already materialized parent required the initialization lock: %v", err)
			}
		})
	}
}
