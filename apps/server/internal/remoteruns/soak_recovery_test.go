package remoteruns

import (
	"context"
	"encoding/json"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/cofy-x/camp/apps/server/internal/configuration"
	"github.com/cofy-x/camp/apps/server/internal/nativeexecutor"
	"github.com/cofy-x/camp/apps/server/internal/orchestration"
	"github.com/cofy-x/camp/apps/server/internal/storage"
)

func TestRenewedAttemptSurvivesStaleSchedulerSnapshot(t *testing.T) {
	m, store, actor, attempt, _ := proxyFixture(t, "http://127.0.0.1:1")
	stream, stop := context.WithCancel(actor)
	defer stop()
	m.proxyCalls[attempt.ID] = map[string]context.CancelFunc{"stream": stop}
	if err := store.BeginAttemptModel(actor, attempt.ID, attempt.RunnerID); err != nil {
		t.Fatal(err)
	}
	// The scan's original deadline has passed. The new lease is already durable.
	stale := attempt
	stale.LeaseUntil = "2000-01-01T00:00:00Z"
	if _, err := store.RenewAttempt(actor, attempt.ID, attempt.RunnerID, time.Minute); err != nil {
		t.Fatal(err)
	}
	if terminal, err := m.reconcileAttemptLease(actor, stale); err != nil || terminal || stream.Err() != nil {
		t.Fatal("interrupted a renewed model stream", terminal, stream.Err(), err)
	}
	final, err := store.RenewAttempt(actor, attempt.ID, attempt.RunnerID, 100*time.Millisecond)
	if err != nil {
		t.Fatal(err)
	}
	deadline, err := time.Parse(time.RFC3339Nano, final.LeaseUntil)
	if err != nil {
		t.Fatal(err)
	}
	time.Sleep(time.Until(deadline))
	if terminal, err := m.reconcileAttemptLease(actor, final); err != nil || !terminal || stream.Err() == nil {
		t.Fatal("failed to stop an expired model stream", terminal, stream.Err(), err)
	}
	run, err := store.GetRun(actor, attempt.RunID)
	if err != nil || run.Status != "interrupted" {
		t.Fatal("missing terminal run after expiry", run.Status, err)
	}
}

// Reopen SQLite with four schedules on one disconnected Runner. Each occurrence
// has spent its last request, but only one has a publishable final checkpoint.
func TestScheduledColdBootParallelSettlement(t *testing.T) {
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	h := newRemoteHarness(t, configuration.ModelInput{})
	m := h.manager.Load()
	m.cancel()
	<-m.done // Hold reconciliation until the cold boot.
	const (
		stream = iota
		publish
		late
		question
		count
	)
	c := h.join(t, "boot", "fixture", nil, nativeexecutor.Config{})
	_, err := h.store.ConnectRunner(h.ctx, c.RunnerID, storage.RunnerConnection{
		StorageID: c.StorageID, Runtime: "fixture", Slots: count, Capabilities: json.RawMessage(`{"executor":"fixture","ready":true,"fingerprint":"v1"}`),
	})
	check(err)
	b, err := m.executionBudget()
	check(err)
	var jobs [count]orchestration.WorkItem
	var attempts [count]string
	due := time.Now().UTC().Add(time.Second)
	for i, goal := range []string{"Review orders", "Review returns", "Review late entries", "Clarify scope"} {
		room, agent := h.room(t, goal, c.RunnerID)
		w, err := m.CreateWorkItem(h.actor, room.ID, orchestration.WorkItemInput{RequestID: newID(), Goal: goal})
		check(err)
		spec := orchestration.ScheduleRequest{AgentID: agent.ID, ScheduleSpec: orchestration.ScheduleSpec{
			Repeat: "hourly", TimeZone: "UTC", ResumeAt: due.Format(time.RFC3339Nano), Runs: 2, RequestsPerRun: 1,
		}}
		review, err := m.PreviewWorkSchedule(h.actor, w.ID, w.Revision, spec)
		check(err)
		spec.Grant = review.Grant
		jobs[i], err = m.OperateWorkItem(h.actor, w.ID, orchestration.WorkItemOperation{Kind: "schedule", Revision: w.Revision, RequestID: newID(), Schedule: &spec})
		check(err)
	}
	time.Sleep(time.Until(due))
	check(h.store.FireWorkItemTimers(h.ctx, b))
	for i, w := range jobs {
		w, err = h.store.GetWorkItem(h.actor, w.ID)
		check(err)
		jobs[i] = w
		task, err := h.store.GetTask(h.actor, w.ActiveTaskID)
		check(err)
		run, a, err := h.store.ClaimRemoteRun(h.ctx, task.ActiveRunID, c.RunnerID, time.Minute)
		check(err)
		attempts[i] = a.ID
		check(m.prepare(h.ctx, run, a))
		_, err = h.store.AcceptAttempt(h.ctx, a.ID, c.RunnerID)
		check(err)
		check(h.store.BeginAttemptModel(h.ctx, a.ID, c.RunnerID))
		if i == stream {
			continue
		}
		check(h.store.EndAttemptModel(h.ctx, a.ID))
		run, err = h.store.GetRun(h.ctx, run.ID)
		check(err)
		run.Status, run.ResultCommit = "succeeded", run.BaselineCommit
		run.Intent = &orchestration.CoordinationIntent{CallID: newID(), Kind: "finish", Summary: "Reviewed.", WorkItemCompletion: &orchestration.WorkItemCompletion{CriteriaMet: true, Reason: "Checked all entries."}}
		if i == question {
			run.Intent = &orchestration.CoordinationIntent{CallID: newID(), Kind: "ask_person", Question: "Which entries?"}
		}
		_, err = h.store.FinishRemoteRun(h.ctx, a.ID, c.RunnerID, newID(), strings.Repeat("f", 64), run, "Reviewed.", false, true)
		check(err)
		if i == late {
			w, err = h.store.GetWorkItem(h.actor, w.ID)
			check(err)
			_, err = m.OperateWorkItem(h.actor, w.ID, orchestration.WorkItemOperation{Kind: "input", RequestID: newID(), Revision: w.Revision, Content: "Include the late arrivals."})
			check(err)
		}
	}

	check(h.store.Close())
	reopened, err := storage.Open(filepath.Join(h.data, "camp.sqlite"))
	check(err)
	h.store = reopened
	h.restartTaskServer(t)
	asked := h.taskState(t, jobs[question].ActiveTaskID, "waiting_for_person")
	owner, err := h.store.GetWorkItem(h.actor, asked.WorkItemID)
	check(err)
	answer := orchestration.WorkItemOperation{Kind: "answer", RequestID: newID(), Revision: owner.Revision, QuestionID: owner.CurrentDecision.ID, Content: "All entries."}
	for range 2 {
		_, err = h.manager.Load().OperateWorkItem(h.actor, owner.ID, answer)
		check(err)
	}
	for i, w := range jobs {
		want := "needs_attention"
		if i == publish {
			want = "completed"
		}
		task := h.taskState(t, w.ActiveTaskID, want)
		if i == question {
			if task.Question == nil || task.Question.Answer != answer.Content {
				t.Fatal("lost the answer after exhaustion")
			}
			// A new retry without further allowance must not duplicate the notice.
			_, err = h.store.OperateTask(h.actor, task.ID, "continue", orchestration.TaskOperation{RequestID: newID(), Revision: task.Revision})
			check(err)
		}
		item, err := h.store.GetWorkItem(h.actor, w.ID)
		check(err)
		a, err := h.store.GetAttempt(h.ctx, attempts[i])
		check(err)
		runs, err := h.store.ListTaskRuns(h.ctx, task.ID)
		check(err)
		if a.Phase != "finished" || a.ModelInFlight || len(runs) != 1 || item.Usage.ModelRequests != 1 || item.Usage.Tasks != 1 {
			t.Errorf("%s: attempt %s, model in flight %v, %d runs, usage %+v", w.Goal, a.Phase, a.ModelInFlight, len(runs), item.Usage)
		}
		if i == publish {
			if item.Status != "waiting" || item.Schedule == nil || len(item.Schedule.Dates) != 1 {
				t.Error("lost the next scheduled date after publication")
			}
			continue
		}
		inbox, err := h.store.ListInbox(h.actor)
		check(err)
		notices := 0
		for _, notice := range inbox {
			if notice.TaskID == task.ID && notice.Kind == "task_attention" {
				notices++
			}
		}
		attention, err := h.store.Attention(h.actor, storage.AttentionOptions{RoomID: w.RoomID})
		check(err)
		if notices != 1 || attention.Total != 1 {
			t.Errorf("%s: got %d recovery notices and %d actionable items, want one each", w.Goal, notices, attention.Total)
		}
	}
}
