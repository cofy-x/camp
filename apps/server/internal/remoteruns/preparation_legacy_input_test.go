package remoteruns

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	p "github.com/cofy-x/camp/apps/server/internal/runnerprotocol"
	"github.com/cofy-x/camp/apps/server/internal/storage"
)

func TestPreparationRespectsPreviouslyCommittedInput(t *testing.T) {
	for _, scenario := range []struct {
		name           string
		olderEncoding  bool
		file           string
		foreignReceipt bool
		wantActivation bool
	}{
		{"retained archive with older encoding", true, "original", false, true},
		{"conflicting file with otherwise reproducible manifest", false, "changed", false, false},
		{"missing reproducible input", false, "missing", false, true},
		{"missing input with a different encoding", true, "missing", false, false},
		{"receipt for another operation", false, "original", true, false},
	} {
		t.Run(scenario.name, func(t *testing.T) {
			m, store, actor, run, attempt, archive := legacyInputFixture(t)
			if scenario.olderEncoding {
				archive.Write(make([]byte, 512)) // TAR readers accept extra end-of-archive padding.
			}
			dir := m.operationDir(attempt.ID)
			if err := os.MkdirAll(dir, 0700); err != nil {
				t.Fatal(err)
			}
			path := filepath.Join(dir, "project.tar")
			before := archive.Bytes()
			savedDigest := digest(before)
			if scenario.file == "changed" {
				before = []byte("Conflicting retained bytes")
			}
			if scenario.file != "missing" {
				if err := os.WriteFile(path, before, 0600); err != nil {
					t.Fatal(err)
				}
			}
			receiptPath := path
			if scenario.foreignReceipt {
				receiptPath = filepath.Join(m.operationDir("another-attempt"), "project.tar")
			}
			saveHistoricalInput(t, m, attempt.ID, receiptPath, savedDigest)
			err := m.prepare(actor, run, attempt)
			saved, readErr := store.GetAttempt(actor, attempt.ID)
			if readErr != nil || saved.InputPath != receiptPath || saved.InputDigest != savedDigest {
				t.Fatal("changed the original input receipt", saved, readErr)
			}
			contents, fileErr := os.ReadFile(path)
			if scenario.wantActivation {
				var command p.Command
				if err != nil || fileErr != nil || !bytes.Equal(contents, archive.Bytes()) || json.Unmarshal(saved.Command, &command) != nil || command.Spec == nil || command.Spec.Project.SHA256 != savedDigest {
					t.Fatal("activation changed the approved input", err, fileErr)
				}
				return
			}
			if err == nil || len(saved.Command) != 0 {
				t.Fatal("activated an input that differed from the retained manifest", err)
			}
			if scenario.file == "missing" {
				if !errors.Is(fileErr, os.ErrNotExist) {
					t.Fatal("published unverified input bytes", fileErr)
				}
			} else if fileErr != nil || !bytes.Equal(contents, before) {
				t.Fatal("overwrote the conflicting original", fileErr)
			}
		})
	}
}

func legacyInputFixture(t *testing.T) (*Manager, *storage.Store, context.Context, storage.Run, storage.Attempt, *bytes.Buffer) {
	t.Helper()
	m, store, actor, previous, _ := proxyFixture(t, "http://127.0.0.1:1")
	original, err := store.GetRun(actor, previous.RunID)
	if err != nil {
		t.Fatal(err)
	}
	original.Status = "succeeded"
	if _, err = store.FinishRemoteRun(actor, previous.ID, previous.RunnerID, "previous", strings.Repeat("d", 64), original, "Done.", false, true); err != nil {
		t.Fatal(err)
	}
	room, err := store.GetRoom(actor, original.RoomID)
	if err != nil {
		t.Fatal(err)
	}
	sent, err := m.Send(actor, room.ID, storage.SendMessageInput{RequestID: "pre-activation", Content: "Keep the original input.", RecipientAgentIDs: []string{original.AgentID}, RunnerRevision: &room.RunnerRevision})
	if err != nil {
		t.Fatal(err)
	}
	run, attempt, err := store.ClaimRemoteRun(actor, sent.Runs[0].ID, previous.RunnerID, time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	var archive bytes.Buffer
	if err := m.files.ExportArchive(actor, run.ResourceID, run.BaselineCommit, &archive); err != nil {
		t.Fatal(err)
	}
	return m, store, actor, run, attempt, &archive
}

func saveHistoricalInput(t *testing.T, m *Manager, id, path, savedDigest string) {
	t.Helper()
	db, err := sql.Open("sqlite", filepath.Join(m.config.DataDir, "camp.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	// Older versions committed this pair before the command and session.
	if _, err := db.ExecContext(t.Context(), "UPDATE run_attempts SET input_digest=?,input_path=? WHERE id=?", savedDigest, path, id); err != nil {
		t.Fatal(err)
	}
}

func TestRestoredPreparationReadsInputFromCurrentServerRoot(t *testing.T) {
	m, store, actor, run, attempt, archive := legacyInputFixture(t)
	archive.Write(make([]byte, 512))
	if err := os.MkdirAll(m.operationDir(attempt.ID), 0700); err != nil {
		t.Fatal(err)
	}
	sourceRoot := m.config.DataDir
	sourcePath := filepath.Join(m.operationDir(attempt.ID), "project.tar")
	if err := os.WriteFile(sourcePath, archive.Bytes(), 0600); err != nil {
		t.Fatal(err)
	}
	savedDigest := digest(archive.Bytes())
	saveHistoricalInput(t, m, attempt.ID, sourcePath, savedDigest)
	if err := m.Shutdown(t.Context()); err != nil {
		t.Fatal(err)
	}
	if err := store.Close(); err != nil {
		t.Fatal(err)
	}
	backup := t.TempDir()
	if err := os.CopyFS(backup, os.DirFS(sourceRoot)); err != nil {
		t.Fatal(err)
	}
	oldBytes := []byte("the previous Server directory is independent")
	if err := os.WriteFile(sourcePath, oldBytes, 0600); err != nil {
		t.Fatal(err)
	}
	for _, state := range []string{"old root retained", "old root absent"} {
		t.Run(state, func(t *testing.T) {
			if state == "old root absent" {
				if err := os.Rename(sourceRoot, filepath.Join(t.TempDir(), "moved")); err != nil {
					t.Fatal(err)
				}
			}
			dir := t.TempDir()
			if err := os.CopyFS(dir, os.DirFS(backup)); err != nil {
				t.Fatal(err)
			}
			restored, err := storage.Open(filepath.Join(dir, "camp.sqlite"))
			if err != nil {
				t.Fatal(err)
			}
			defer restored.Close()
			cfg := m.config
			cfg.DataDir = dir
			manager, err := New(t.Context(), restored, cfg, nil)
			if err != nil {
				t.Fatal(err)
			}
			manager.cancel()
			<-manager.done
			defer manager.Shutdown(context.Background())
			if err := manager.prepare(actor, run, attempt); err != nil {
				t.Fatal("restored input did not activate", err)
			}
			retained, err := restored.AcceptAttempt(actor, attempt.ID, attempt.RunnerID)
			if err != nil || retained.InputPath != sourcePath || retained.InputDigest != savedDigest {
				t.Fatal("relocation changed the stored input receipt", retained, err)
			}
			request := httptest.NewRequest(http.MethodGet, "https://camp.test/api/daemon/operations/"+attempt.ID+"/input?part=project", nil)
			request.Header.Set("Authorization", "Bearer "+strings.Repeat("c", 64))
			response := httptest.NewRecorder()
			manager.Handler().ServeHTTP(response, request)
			if response.Code != http.StatusOK || response.Header().Get("X-Camp-SHA256") != savedDigest || !bytes.Equal(response.Body.Bytes(), archive.Bytes()) {
				t.Fatal("restored HTTP input differs from the verified original", response.Code)
			}
			if state == "old root retained" {
				contents, err := os.ReadFile(sourcePath)
				if err != nil || !bytes.Equal(contents, oldBytes) {
					t.Fatal("restore touched the previous Server directory", err)
				}
			}
		})
	}
}
