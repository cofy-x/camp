package remoteruns

import (
	"database/sql"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/cofy-x/camp/apps/server/internal/orchestration"
	"github.com/cofy-x/camp/apps/server/internal/resources"
	"github.com/cofy-x/camp/apps/server/internal/runfiles"
	p "github.com/cofy-x/camp/apps/server/internal/runnerprotocol"
	"github.com/cofy-x/camp/apps/server/internal/storage"
)

func TestCapturedFilesRecoveryVerifiesImmutableFilesAfterOriginalReceipt(t *testing.T) {
	for _, missing := range []bool{false, true} {
		t.Run(map[bool]string{false: "retained", true: "missing"}[missing], func(t *testing.T) {
			manager, store, actor, priorAttempt, _ := proxyFixture(t, "http://127.0.0.1:1")
			task, run, attempt, _ := prepareTaskProxy(t, manager, actor, priorAttempt)
			commit, err := manager.files.WriteFile(actor, run.ResourceID, run.BaselineCommit, "notes.html", []byte("<main>Partial notes application</main>"))
			if err != nil {
				t.Fatal(err)
			}
			if missing {
				commit = strings.Repeat("f", 40)
			}
			run.Status, run.Error, run.ResultCommit = "failed", "The model reached its observed step limit.", commit
			run.Files = []runfiles.File{{Path: "notes.html", Status: "added", After: "partial implementation"}}
			if _, err = store.FinishRemoteRun(actor, attempt.ID, run.RunnerID, "capture-complete", strings.Repeat("e", 64), run, "Partial files captured.", false, true); err != nil {
				t.Fatal(err)
			}
			paused, err := store.GetTask(actor, task.ID)
			if err != nil {
				t.Fatal(err)
			}
			in := orchestration.TaskOperation{RequestID: "recover-capture", Revision: paused.Revision, FromRunID: run.ID}
			continued, err := manager.OperateTask(actor, task.ID, "continue", in)
			if missing {
				if errorCode(err) != "invalid_task_recovery" {
					t.Fatal("missing immutable files were authorized as a draft", err)
				}
				current, readErr := store.GetTask(actor, task.ID)
				if readErr != nil || current.CheckpointCommit != paused.CheckpointCommit || current.ActiveRunID != "" {
					t.Fatal("failed preflight partially adopted a draft", readErr)
				}
				return
			}
			if err != nil || continued.CheckpointCommit != commit {
				t.Fatal("retained captured files could not be selected explicitly", err)
			}
			// The task baseline has changed, the execution is queued, and the
			// local repository is now unavailable. A lost reply still recovers
			// the original accepted command before any new file preflight.
			manager.files = resources.New(t.TempDir())
			replay, err := manager.OperateTask(actor, task.ID, "continue", in)
			if err != nil || replay.ActiveRunID != continued.ActiveRunID || replay.CheckpointCommit != commit {
				t.Fatal("receipt replay was blocked by later file availability", err)
			}
		})
	}
}

func truncatedProvider(t *testing.T, calls *atomic.Int32) string {
	t.Helper()
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		calls.Add(1)
		w.Header().Set("Content-Type", "text/event-stream")
		io.WriteString(w, "event: message_start\ndata: {\"type\":\"message_start\"}\n\n")
	}))
	t.Cleanup(upstream.Close)
	return upstream.URL
}

func checkInterruptedProxy(t *testing.T, manager *Manager, attempt storage.Attempt, command p.Command, calls *atomic.Int32) {
	t.Helper()
	server := httptest.NewTLSServer(manager.Handler())
	defer server.Close()
	for _, expected := range []int{http.StatusOK, http.StatusForbidden} {
		response := proxyRequest(t, server, attempt, command.Spec.ModelToken, `{"model":"test-model","max_tokens":20,"stream":true}`)
		io.Copy(io.Discard, response.Body)
		response.Body.Close()
		if response.StatusCode != expected || calls.Load() != 1 {
			t.Fatal("interrupted request was retried", response.StatusCode, calls.Load())
		}
	}
}

func TestInterruptedTaskModelRetainsPrivateCaptureWithoutReplay(t *testing.T) {
	var calls atomic.Int32
	manager, store, actor, prior, _ := proxyFixture(t, truncatedProvider(t, &calls))
	task, run, attempt, command := prepareTaskProxy(t, manager, actor, prior)
	checkInterruptedProxy(t, manager, attempt, command, &calls)
	current, err := store.GetAttempt(actor, attempt.ID)
	if err != nil || current.ModelInFlight || !current.CancelRequested || current.Phase == "finished" {
		t.Fatal("interruption did not stop execution while retaining cleanup authority", err)
	}
	commands, err := store.ListRunnerCommands(actor, run.RunnerID)
	if err != nil || len(commands) != 1 || commands[0].Kind != "run.cancel" || commands[0].OperationID != attempt.ID {
		t.Fatal("missing durable stop command", err)
	}
	const text = "Private edits before the model connection closed.\n"
	archive := resultArchive(t, text)
	hash := digest(archive)
	credential := strings.Repeat("c", 64)
	if code, receipt := archiveRequest(t, manager, credential, "POST", attempt.ID, "finalizing", []byte("{}"), ""); code != 200 || receipt.Disposition != "accepted" {
		t.Fatal(code, receipt)
	}
	if code, receipt := archiveRequest(t, manager, credential, "PUT", attempt.ID, "artifact", archive, hash); code != 200 || receipt.Disposition != "accepted" {
		t.Fatal(code, receipt)
	}
	result, err := json.Marshal(p.Result{CompletionID: "interrupted-writer", Status: "cancelled", CleanupConfirmed: true, Archive: &p.Artifact{SHA256: hash, Bytes: int64(len(archive))}})
	if err != nil {
		t.Fatal(err)
	}
	for range 2 {
		code, receipt := archiveRequest(t, manager, credential, "POST", attempt.ID, "complete", result, "")
		if code != 200 || receipt.Disposition != "committed" || receipt.Status != "interrupted" || receipt.RunID != run.ID {
			t.Fatal("missing durable interruption receipt", code, receipt)
		}
	}
	paused, err := store.GetTask(actor, task.ID)
	if err != nil || paused.Status != "needs_attention" || paused.ModelRequestsUsed != 1 || paused.ActiveRunID != "" || paused.CheckpointCommit != task.CheckpointCommit || !strings.Contains(paused.Error, "without a complete response") {
		t.Fatal("interruption lost its reason or changed the draft, charge or active round", paused.Error, err)
	}
	candidate, err := store.TaskRecoveryCandidate(actor, task.ID)
	if err != nil || candidate == nil || candidate.RunID != run.ID || candidate.FileCount != 1 {
		t.Fatal("confirmed capture was unavailable", candidate, err)
	}
	contents, err := manager.files.ReadFile(actor, run.ResourceID, candidate.Commit, "brief.txt")
	if err != nil || string(contents) != text {
		t.Fatal("private capture changed", err)
	}
	resource, err := store.GetResource(actor, run.ResourceID)
	if err != nil || resource.CurrentCommit != task.BaseSharedCommit {
		t.Fatal("interrupted draft escaped into shared files", err)
	}
	continued, err := manager.OperateTask(actor, task.ID, "continue", orchestration.TaskOperation{RequestID: "recover", Revision: paused.Revision, FromRunID: run.ID})
	if err != nil || continued.CheckpointCommit != candidate.Commit || continued.ModelRequestsUsed != 1 || calls.Load() != 1 {
		t.Fatal("explicit recovery failed or replayed the model", err)
	}
}

func TestModelInterruptionRollbackKeepsRequestUncertain(t *testing.T) {
	var calls atomic.Int32
	manager, store, actor, prior, _ := proxyFixture(t, truncatedProvider(t, &calls))
	task, run, attempt, command := prepareTaskProxy(t, manager, actor, prior)
	db, err := sql.Open("sqlite", filepath.Join(manager.config.DataDir, "camp.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	// Fail late in stop dispatch so the pending marker and cancellation
	// must both roll back. A separate EndAttemptModel would still succeed.
	if _, err = db.Exec(`CREATE TRIGGER fail_stop BEFORE INSERT ON runner_commands WHEN NEW.kind='run.cancel'
		BEGIN SELECT RAISE(ABORT,'injected stop failure'); END`); err != nil {
		t.Fatal(err)
	}
	checkInterruptedProxy(t, manager, attempt, command, &calls)
	current, err := store.GetAttempt(actor, attempt.ID)
	if err != nil || !current.ModelInFlight || current.CancelRequested {
		t.Fatal("deferred release erased model uncertainty", err)
	}
	run.Status = "succeeded"
	run.Intent = &orchestration.CoordinationIntent{CallID: "late", Kind: "finish", Summary: "Finished."}
	finished, err := store.FinishRemoteRun(actor, attempt.ID, run.RunnerID, "late", strings.Repeat("a", 64), run, "Finished.", true, true)
	if err != nil || finished.Status != "interrupted" || finished.Intent != nil || finished.Published {
		t.Fatal("an unconfirmed model request accepted a successful result", finished.Status, err)
	}
	paused, err := store.GetTask(actor, task.ID)
	if err != nil || paused.Status != "needs_attention" || paused.ModelRequestsUsed != 1 || paused.ActiveRunID != "" {
		t.Fatal("a failed interruption changed the grant or dispatched a successor", err)
	}
}
