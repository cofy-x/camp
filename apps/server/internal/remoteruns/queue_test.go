package remoteruns

import (
	"strings"
	"testing"
	"time"

	"github.com/cofy-x/camp/apps/server/internal/nativeexecutor"
	"github.com/cofy-x/camp/apps/server/internal/orchestration"
	"github.com/cofy-x/camp/apps/server/internal/storage"
)

func TestQueueDistinguishesAgentRunnerAndServerWithoutRepeatedEvents(t *testing.T) {
	h, m := preparationHarness(t)
	defer func() { m.cancel(); m.preparationWG.Wait(); close(m.done) }()
	runner := h.start(t, h.join(t, "one-slot", "fixture", nil, nativeexecutor.Config{}))
	room, writer := h.room(t, "Writing", runner.config.RunnerID)
	other, editor := h.room(t, "Editing", runner.config.RunnerID)
	active := h.send(t, room, writer, "First turn")
	if _, _, err := h.store.ClaimRemoteRun(h.ctx, active.ID, runner.config.RunnerID, time.Minute); err != nil {
		t.Fatal(err)
	}
	same := h.send(t, room, writer, "Another turn")
	work, err := m.CreateWorkItem(h.actor, other.ID, orchestration.WorkItemInput{RequestID: newID(), Goal: "Edit the report", CompletionMode: "automatic", Start: true, ParticipantAgentIDs: []string{editor.ID}, FirstAgentID: editor.ID})
	if err != nil {
		t.Fatal(err)
	}
	task, err := h.store.GetTask(h.actor, work.ActiveTaskID)
	if err != nil {
		t.Fatal(err)
	}
	inspect := func(active int, want string) {
		t.Helper()
		if err := m.scheduleQueued(h.ctx, active); err != nil {
			t.Fatal(err)
		}
		agent, err := m.GetRunSummary(h.actor, same.ID)
		if err != nil || !strings.Contains(agent.WaitingReason, "Agent is already working") {
			t.Fatal(agent.WaitingReason, err)
		}
		run, err := m.GetRun(h.actor, task.ActiveRunID)
		if err != nil || !strings.Contains(run.WaitingReason, want) {
			t.Fatal(run.WaitingReason, err)
		}
		page, err := h.store.ListWorkItems(h.actor, storage.WorkListOptions{WaitingReason: m.WaitingReason})
		if err != nil || len(page.Items) != 1 || page.Items[0].Execution == nil || page.Items[0].Execution.WaitingReason != run.WaitingReason {
			t.Fatal("Work and Run reasons diverged", err)
		}
	}
	inspect(1, "runner has no available")
	events, err := h.store.ListWorkspaceEvents(h.actor, 0)
	if err != nil || len(events) == 0 {
		t.Fatal(err)
	}
	inspect(1, "runner has no available")
	again, err := h.store.ListWorkspaceEvents(h.actor, 0)
	if err != nil || len(events) != len(again) {
		t.Fatal("unchanged queue generated events", err)
	}
	inspect(m.config.Concurrency, "Server execution slots")
	persisted, err := h.store.GetRun(h.actor, task.ActiveRunID)
	if err != nil || persisted.WaitingReason != "" || persisted.Status != "queued" {
		t.Fatal("scheduler observations changed the Run", err)
	}
}
