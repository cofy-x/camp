package remoteruns

import (
	"archive/tar"
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	p "github.com/cofy-x/camp/apps/server/internal/runnerprotocol"
	"github.com/cofy-x/camp/apps/server/internal/serverstorage"
	"github.com/cofy-x/camp/apps/server/internal/serviceowner"
	"github.com/cofy-x/camp/apps/server/internal/storage"
)

func TestRestoreFinishesPendingRunAndSourceArchivesUnderCurrentRoot(t *testing.T) {
	m, store, actor, attempt, _ := proxyFixtureDatabase(t, "desktop.sqlite", "http://127.0.0.1:1")
	ctx := t.Context()
	runner, err := store.GetRunner(actor, attempt.RunnerID)
	if err != nil {
		t.Fatal(err)
	}
	_, err = store.ConnectRunner(ctx, runner.ID, storage.RunnerConnection{StorageID: runner.StorageID, Runtime: runner.Runtime, Slots: 2, Capabilities: runner.Capabilities, Sources: []storage.RunnerSource{{ID: "notes", Alias: "Notes", Revision: "one", Available: true}}})
	if err != nil {
		t.Fatal(err)
	}
	source, err := store.CreateSourceImport(actor, storage.SourceImportInput{RequestID: "restore-source", RoomName: "Restored notes", RunnerID: runner.ID, SourceID: "notes", ExpectedSourceRevision: "one"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = store.ClaimSourceImport(ctx, source.ID, runner.ID, 5*time.Minute); err != nil {
		t.Fatal(err)
	}
	if _, err = store.BeginFinalizing(actor, attempt.ID, runner.ID); err != nil {
		t.Fatal(err)
	}
	_, enrollment, err := store.CreateRunnerEnrollment(actor, "Other machine", time.Now().Add(time.Hour))
	if err != nil {
		t.Fatal(err)
	}
	other := strings.Repeat("e", 64)
	if _, err = store.JoinRunner(ctx, storage.JoinRunnerInput{Token: enrollment, RegistrationID: "other-archive", StorageID: "other", Credential: other}); err != nil {
		t.Fatal(err)
	}
	credential := strings.Repeat("c", 64)
	operations := []string{attempt.ID, source.ID}
	archives := make(map[string][]byte)
	for _, id := range operations {
		archives[id] = resultArchive(t, "Retained archive for "+id)
		code, receipt := archiveRequest(t, m, credential, http.MethodPut, id, "artifact", archives[id], digest(archives[id]))
		if code != http.StatusOK || receipt.Disposition != "accepted" {
			t.Fatal("original upload", id, code, receipt)
		}
	}
	if err := m.Shutdown(ctx); err != nil {
		t.Fatal(err)
	}
	if err := store.Close(); err != nil {
		t.Fatal(err)
	}
	oldRoot := m.config.DataDir
	owner, err := serviceowner.Acquire(oldRoot)
	if err != nil {
		t.Fatal(err)
	}
	if err := owner.Close(); err != nil {
		t.Fatal(err)
	}
	backup := copyStoppedServer(t, oldRoot)
	filename := func(dir, id string) string {
		return filepath.Join(dir, "remote", id, "result-"+digest(archives[id])+".tar")
	}
	poison := []byte("The former Server is independent.")
	for _, id := range operations {
		if err := os.WriteFile(filename(oldRoot, id), poison, 0600); err != nil {
			t.Fatal(err)
		}
	}
	for _, state := range []string{"old root retained", "old root absent"} {
		t.Run(state, func(t *testing.T) {
			if state == "old root absent" {
				if err := os.Rename(oldRoot, filepath.Join(t.TempDir(), "moved")); err != nil {
					t.Fatal(err)
				}
			}
			dir := copyStoppedServer(t, backup)
			report, err := serverstorage.Inspect(t.Context(), dir, true)
			if err != nil || !report.Complete {
				t.Fatal("stopped restore inspection", err)
			}
			for _, id := range operations {
				protected := false
				for _, object := range report.Objects {
					if object.Path == "remote/"+id && object.Retention == "protected" {
						protected = true
					}
				}
				if !protected {
					t.Fatal("pending upload became eligible for maintenance", id)
				}
			}
			restored, err := storage.Open(filepath.Join(dir, "desktop.sqlite"))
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
			for _, id := range operations {
				t.Run(id, func(t *testing.T) {
					hash := digest(archives[id])
					body, err := json.Marshal(p.Result{CompletionID: "retained-result", Status: "succeeded", CleanupConfirmed: true, Archive: &p.Artifact{SHA256: hash, Bytes: int64(len(archives[id]))}})
					if err != nil {
						t.Fatal(err)
					}
					if code, _ := archiveRequest(t, manager, other, http.MethodPost, id, "complete", body, ""); code != http.StatusForbidden {
						t.Fatal("another Runner could use the restored receipt", code)
					}
					current := filename(dir, id)
					if code, _ := archiveRequest(t, manager, other, http.MethodPut, id, "artifact", archives[id], hash); code != http.StatusForbidden {
						t.Fatal("another Runner could replace a restored upload", code)
					}
					if state == "old root retained" {
						if err := os.Rename(current, current+".saved"); err != nil {
							t.Fatal(err)
						}
						if code, _ := archiveRequest(t, manager, credential, http.MethodPost, id, "complete", body, ""); code != http.StatusServiceUnavailable {
							t.Fatal("a missing current archive must remain retryable", code)
						}
						if err := os.Rename(current+".saved", current); err != nil {
							t.Fatal(err)
						}
					} else {
						if id == source.ID {
							if err := os.Remove(current); err != nil {
								t.Fatal(err)
							}
						}
						code, receipt := archiveRequest(t, manager, credential, http.MethodPut, id, "artifact", archives[id], hash)
						if code != http.StatusOK || receipt.Disposition != "accepted" {
							t.Fatal("identical upload was rejected after restore", code, receipt)
						}
					}
					code, receipt := archiveRequest(t, manager, credential, http.MethodPost, id, "complete", body, "")
					if code != http.StatusOK || receipt.Disposition != "committed" || receipt.Status != "succeeded" {
						t.Fatal("restored completion", code, receipt)
					}
					checkRestoredPublication(t, manager, restored, attempt, id, hash, filename(oldRoot, id))
					if err := os.Remove(filename(dir, id)); err != nil {
						t.Fatal(err)
					}
					if code, replay := archiveRequest(t, manager, credential, http.MethodPost, id, "complete", body, ""); code != http.StatusOK || replay != receipt {
						t.Fatal("terminal replay needed the transfer bytes", code, replay)
					}
					if state == "old root retained" {
						got, err := os.ReadFile(filename(oldRoot, id))
						if err != nil || !bytes.Equal(got, poison) {
							t.Fatal("restore touched the previous Server", err)
						}
					}
				})
			}
		})
	}
}

// A stopped Server backup preserves modes on private settings and Git objects.
func copyStoppedServer(t *testing.T, source string) string {
	t.Helper()
	target := filepath.Join(t.TempDir(), "server")
	cmd := exec.CommandContext(t.Context(), "cp", "-R", "-P", "-p", source, target)
	if output, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("copy stopped Server: %v\n%s", err, output)
	}
	return target
}

func archiveRequest(t *testing.T, m *Manager, credential, method, id, action string, body []byte, hash string) (int, p.Receipt) {
	t.Helper()
	request := httptest.NewRequest(method, "https://camp.test/api/daemon/operations/"+id+"/"+action, bytes.NewReader(body))
	request.Header.Set("Authorization", "Bearer "+credential)
	request.Header.Set("X-Camp-SHA256", hash)
	response := httptest.NewRecorder()
	m.Handler().ServeHTTP(response, request)
	var receipt p.Receipt
	if err := json.Unmarshal(response.Body.Bytes(), &receipt); err != nil {
		t.Fatal(response.Code, err)
	}
	return response.Code, receipt
}

func resultArchive(t *testing.T, text string) []byte {
	t.Helper()
	var archive bytes.Buffer
	writer := tar.NewWriter(&archive)
	content := []byte(text)
	if err := writer.WriteHeader(&tar.Header{Name: "brief.txt", Mode: 0600, Size: int64(len(content))}); err != nil {
		t.Fatal(err)
	}
	if _, err := writer.Write(content); err != nil {
		t.Fatal(err)
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	return archive.Bytes()
}

func checkRestoredPublication(t *testing.T, manager *Manager, restored *storage.Store, attempt storage.Attempt, id, hash, path string) {
	t.Helper()
	var resourceID, commit, savedPath, savedDigest string
	if id == attempt.ID {
		run, err := restored.GetRun(t.Context(), attempt.RunID)
		if err != nil || !run.Published {
			t.Fatal("Run did not publish", run.Status, err)
		}
		value, err := restored.GetAttempt(t.Context(), id)
		if err != nil {
			t.Fatal(err)
		}
		resourceID, commit, savedPath, savedDigest = run.ResourceID, run.ResultCommit, value.ArtifactPath, value.ArtifactDigest
	} else {
		value, err := restored.GetSourceImport(t.Context(), id)
		if err != nil || value.RoomID == "" {
			t.Fatal("source did not publish a Room", err)
		}
		resource, err := restored.GetResource(t.Context(), value.ResourceID)
		if err != nil {
			t.Fatal(err)
		}
		resourceID, commit, savedPath, savedDigest = value.ResourceID, resource.CurrentCommit, value.ArtifactPath, value.ArtifactDigest
	}
	content, err := manager.files.ReadFile(t.Context(), resourceID, commit, "brief.txt")
	if err != nil || string(content) != "Retained archive for "+id || savedPath != path || savedDigest != hash {
		t.Fatal("publication or original upload receipt changed", string(content), savedPath, err)
	}
}

func TestRetainedUploadVerifiesTheRequestAndCurrentArchive(t *testing.T) {
	m := &Manager{config: Config{DataDir: t.TempDir()}}
	id := strings.Repeat("a", 32)
	original := []byte("accepted bytes")
	hash := digest(original)
	filename := "result-" + hash + ".tar"
	saved := filepath.Join(t.TempDir(), "remote", id, filename)
	current := filepath.Join(m.operationDir(id), filename)
	if err := os.MkdirAll(m.operationDir(id), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(current, original, 0600); err != nil {
		t.Fatal(err)
	}
	retry := func(body []byte) error {
		request := httptest.NewRequest(http.MethodPut, "/", bytes.NewReader(body))
		request.Header.Set("X-Camp-SHA256", hash)
		_, _, err := m.receiveArtifact(httptest.NewRecorder(), request, id, hash, saved)
		return err
	}
	if err := retry([]byte("different request")); errorCode(err) != "invalid_artifact" {
		t.Fatal("the incoming duplicate body must match its receipt", err)
	}
	wrongSize := int64(len(original) + 1)
	if _, err := m.openUploadedArchive(id, saved, hash, &wrongSize); errorCode(err) != "invalid_artifact" {
		t.Fatal("the final manifest must match the verified size", err)
	}
	foreign := filepath.Join(t.TempDir(), "remote", strings.Repeat("b", 32), filename)
	if _, err := m.openUploadedArchive(id, foreign, hash, nil); errorCode(err) != "invalid_artifact" {
		t.Fatal("the saved receipt must belong to this operation", err)
	}
	damaged := []byte("damaged current archive")
	if err := os.WriteFile(current, damaged, 0600); err != nil {
		t.Fatal(err)
	}
	if err := retry(original); errorCode(err) != "invalid_artifact" {
		t.Fatal("the retained bytes failed to match their digest", err)
	}
	got, err := os.ReadFile(current)
	if err != nil || !bytes.Equal(got, damaged) {
		t.Fatal("a duplicate upload rewrote retained bytes", err)
	}
}
