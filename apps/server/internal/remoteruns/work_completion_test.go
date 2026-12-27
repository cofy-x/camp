package remoteruns

import (
	"context"
	"database/sql"
	"net/http"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"
	"github.com/cofy-x/camp/apps/server/internal/configuration"
	"github.com/cofy-x/camp/apps/server/internal/nativeexecutor"
	"github.com/cofy-x/camp/apps/server/internal/orchestration"
	p "github.com/cofy-x/camp/apps/server/internal/runnerprotocol"
)

func TestRemoteAutomaticWorkPublishesAndCompletesAcrossLostReplyAndRestart(t *testing.T) {
	h := newRemoteHarness(t, configuration.ModelInput{})
	runner := h.start(t, h.join(t, "completion-fixture", "fixture", nil, nativeexecutor.Config{}))
	room, writer := h.room(t, "Authorized completion", runner.config.RunnerID)
	for _, mode := range []string{"automatic", "human"} {
		request := orchestration.WorkItemInput{RequestID: "completion-" + mode, Goal: "[fixture:finish] Prepare the saved result", CompletionMode: mode, Start: true, ParticipantAgentIDs: []string{writer.ID}, FirstAgentID: writer.ID}
		h.lostResponse.Store(true)
		work, err := h.manager.Load().CreateWorkItem(h.actor, room.ID, request)
		if err != nil {
			t.Fatal(err)
		}
		taskID := work.ActiveTaskID
		task := h.taskState(t, taskID, "completed")
		remoteEventually(t, 10*time.Second, "parent Work did not accept the published result", func() bool {
			current, readErr := h.store.GetWorkItem(h.actor, work.ID)
			return readErr == nil && current.ActiveTaskID == "" && current.Result != nil && current.Result.Published
		})
		current, err := h.store.GetWorkItem(h.actor, work.ID)
		if err != nil || current.Usage.Tasks != 1 || current.Result.Commit != task.PublishedCommit {
			t.Fatal(current, err)
		}
		if mode == "automatic" {
			if current.Status != "completed" || task.WorkItemCompletion == nil || !task.WorkItemCompletion.CriteriaMet {
				t.Fatal("authorized judgment did not cross the Runner protocol", current, task)
			}
		} else if current.Status != "waiting_for_person" || current.QuestionKind != orchestration.WorkQuestionCompletion || task.WorkItemCompletion != nil {
			t.Fatal("human confirmation was bypassed", current, task)
		}
		h.restartTaskServer(t)
		duplicate, err := h.manager.Load().CreateWorkItem(h.actor, room.ID, request)
		if err != nil || duplicate.ID != work.ID || duplicate.ActiveTaskID != taskID {
			t.Fatal("creation receipt changed after restart", duplicate, err)
		}
		tasks, err := h.store.WorkItemHistory(h.actor, work.ID, "tasks", "", 20)
		if err != nil || len(tasks.Items) != 1 {
			t.Fatal("reply loss admitted another task", tasks, err)
		}
	}
}

func TestQueuedAutomaticWorkWithIncompatibleRunnerDoesNotBlockOtherRuns(t *testing.T) {
	h, m := preparationHarness(t)
	defer func() {
		m.cancel()
		m.preparationWG.Wait()
		close(m.done)
	}()
	original := h.start(t, h.join(t, "automatic-work-runner", "fixture", nil, nativeexecutor.Config{}))
	healthy := h.start(t, h.join(t, "healthy-runner", "fixture", nil, nativeexecutor.Config{}))
	room, writer := h.room(t, "Queued automatic Work", original.config.RunnerID)
	otherRoom, otherWriter := h.room(t, "Unrelated run", healthy.config.RunnerID)
	work, err := m.CreateWorkItem(h.actor, room.ID, orchestration.WorkItemInput{
		RequestID: "queued-automatic-work", Goal: "Prepare the saved result", CompletionMode: "automatic", Start: true,
		ParticipantAgentIDs: []string{writer.ID}, FirstAgentID: writer.ID,
	})
	if err != nil {
		t.Fatal(err)
	}
	task, err := h.store.GetTask(h.actor, work.ActiveTaskID)
	if err != nil {
		t.Fatal(err)
	}
	other := h.send(t, otherRoom, otherWriter, "Run independently.")
	original.stop(t)
	connection, _, err := websocket.Dial(h.ctx, strings.Replace(h.server.URL, "https://", "wss://", 1)+"/api/daemon/connect", &websocket.DialOptions{
		HTTPClient: h.server.Client(), HTTPHeader: http.Header{"Authorization": []string{"Bearer " + original.config.Credential}},
	})
	if err != nil {
		t.Fatal(err)
	}
	defer connection.CloseNow()
	if err = wsjson.Write(h.ctx, connection, p.Message{Type: "hello", RequestID: "replacement-hello", Hello: &p.Hello{
		Version: p.Version - 1, StorageID: original.config.StorageID, BootID: "older-capabilities",
		Capabilities: p.Capabilities{Executor: "fixture", Ready: true, Slots: 1, Fingerprint: "other"},
	}}); err != nil {
		t.Fatal(err)
	}
	read, stop := context.WithTimeout(h.ctx, 3*time.Second)
	defer stop()
	var welcome p.Message
	if err = wsjson.Read(read, connection, &welcome); err != nil || welcome.Type != "rejected" {
		t.Fatal("mismatched Runner was not rejected", err)
	}
	if err = m.tick(h.ctx); err != nil {
		t.Fatal("an incompatible queued run interrupted the scheduler", err)
	}
	current, err := h.store.GetRun(h.ctx, other.ID)
	if err != nil || current.AttemptID == "" || current.Status != "preparing" {
		t.Fatal("unrelated run was not admitted", current.Status, err)
	}
	queued, err := m.GetRunSummary(h.ctx, task.ActiveRunID)
	if err != nil || queued.Status != "queued" || !strings.Contains(queued.WaitingReason, "connect") {
		t.Fatal("queued Work lost its offline reason", queued.Status, queued.WaitingReason, err)
	}
}

// A retained attachment row does not prove that the immutable bytes are
// readable today. Never start with just the newer workspace if a pin is lost.
func TestWorkStartRequiresReadableAttachedVersion(t *testing.T) {
	h := newRemoteHarness(t, configuration.ModelInput{})
	runner := h.join(t, "missing-pin", "fixture", nil, nativeexecutor.Config{})
	room, writer := h.room(t, "Review pinned inputs", runner.RunnerID)
	manager := h.manager.Load()
	work, err := manager.CreateWorkItem(h.actor, room.ID, orchestration.WorkItemInput{RequestID: newID(), Goal: "Use the attached plan."})
	if err != nil {
		t.Fatal(err)
	}
	res, err := h.store.GetResource(h.actor, room.ResourceID)
	if err != nil {
		t.Fatal(err)
	}
	file := orchestration.WorkFileVersion{ResourceID: res.ID, Commit: res.CurrentCommit, Path: "missing.md"}
	work, err = h.store.AttachWorkFile(h.actor, work.ID, orchestration.AttachWorkFileInput{RequestID: newID(), Revision: work.Revision, File: file}, retainedWorkFile{file})
	if err != nil {
		t.Fatal(err)
	}
	_, err = manager.OperateWorkItem(h.actor, work.ID, orchestration.WorkItemOperation{
		RequestID: newID(), Kind: "execute", Revision: work.Revision, ParticipantAgentIDs: []string{writer.ID},
		BaselineCommit: res.CurrentCommit, InputFiles: &[]orchestration.WorkFileVersion{file},
	})
	if errorCode(err) != "invalid_reference" {
		t.Fatal("lost pin allowed", err)
	}
	current, err := h.store.GetCurrentWorkItem(h.actor, work.ID)
	if err != nil || current.Revision != work.Revision || current.Usage.Tasks != 0 || current.ActiveTaskID != "" {
		t.Fatal("failed preflight changed Work", err)
	}
}

type retainedWorkFile struct{ orchestration.WorkFileVersion }

func (v retainedWorkFile) ResourceFiles(context.Context, string, string) ([]string, string, error) {
	return []string{v.Path}, v.Commit, nil
}

// A failed publication must keep its checkpoint private without monopolizing
// the scheduler. The same Runner can still publish a different Room's work.
func TestPublicationFailureDoesNotBlockIndependentWork(t *testing.T) {
	h := newRemoteHarness(t, configuration.ModelInput{})
	runner := h.start(t, h.join(t, "publication", "fixture", nil, nativeexecutor.Config{}))
	blocked, writer := h.room(t, "Blocked", runner.config.RunnerID)
	other, editor := h.room(t, "Independent", runner.config.RunnerID)
	db, err := sql.Open("sqlite", filepath.Join(h.data, "camp.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if _, err = db.Exec(`PRAGMA busy_timeout = 5000; CREATE TRIGGER fail_publication BEFORE INSERT ON resource_publications WHEN NEW.resource_id='` + blocked.ResourceID + `' BEGIN SELECT RAISE(ABORT,'injected publication failure'); END`); err != nil {
		t.Fatal(err)
	}
	start := func(roomID, agentID string) string {
		t.Helper()
		work, err := h.manager.Load().CreateWorkItem(h.actor, roomID, orchestration.WorkItemInput{
			RequestID: newID(), Goal: "[fixture:finish] Save this report", CompletionMode: "automatic", Start: true,
			ParticipantAgentIDs: []string{agentID}, FirstAgentID: agentID})
		if err != nil {
			t.Fatal(err)
		}
		return work.ActiveTaskID
	}
	id := start(blocked.ID, writer.ID)
	pending := h.taskState(t, id, "publishing")
	h.taskState(t, start(other.ID, editor.ID), "completed")
	before, err := h.store.GetResource(h.actor, blocked.ResourceID)
	if err != nil || before.CurrentCommit != pending.BaseSharedCommit {
		t.Fatal("failed publication changed the head", err)
	}
	if _, err = db.Exec("DROP TRIGGER fail_publication"); err != nil {
		t.Fatal(err)
	}
	h.manager.Load().Wake()
	completed := h.taskState(t, id, "completed")
	if completed.PublishedCommit == "" || completed.PublishedCommit != pending.CheckpointCommit || completed.TurnsUsed != 1 {
		t.Fatal("expected the original checkpoint without another turn")
	}
}
