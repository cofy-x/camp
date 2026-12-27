package storage

import (
	"strings"
	"testing"
	"time"

	"github.com/cofy-x/camp/apps/server/internal/orchestration"
)

func TestWorkPauseHoldsDispatchWithoutBlockingAgentAndKeepsInput(t *testing.T) {
	s, owner, other, room, writer, _ := taskFixture(t)
	launch := func() orchestration.WorkItem {
		return decideTestWork(t, s, owner, createTestWork(t, s, owner, room), orchestration.WorkItemOperation{Kind: "execute", ParticipantAgentIDs: []string{writer.ID}})
	}
	first := launch()
	key := first.Execution.ActiveRunID
	run, _ := s.GetRun(owner, key)
	pause := orchestration.WorkItemOperation{Kind: "pause", RequestID: newID(), Revision: first.Revision}
	_, err := s.OperateWorkItem(other, first.ID, pause, roomBudget)
	requireCode(t, err, "forbidden")
	held, err := s.OperateWorkItem(owner, first.ID, pause, roomBudget)
	if err != nil || !held.DispatchPaused || held.Usage != first.Usage {
		t.Fatal("pause changed grant", err)
	}
	overview, err := s.DesktopOverview(owner)
	if err != nil || len(overview.Running) != 1 || overview.Running[0].Status != "paused" {
		t.Fatal("the paused session disappeared from Desktop", err)
	}
	_, _, err = s.ClaimRemoteRun(ctx, key, run.RunnerID, time.Minute)
	requireCode(t, err, "run_busy")
	newer := launch()
	second, _ := s.GetRun(owner, newer.Execution.ActiveRunID)
	prepareTestAttempt(t, s, second)
	newer = decideTestWork(t, s, owner, newer, orchestration.WorkItemOperation{Kind: "stop"})
	steer := orchestration.WorkItemOperation{Kind: "input", Content: "Use the corrected prices.", RequestID: newID(), Revision: held.Revision}
	for range 2 {
		held, err = s.OperateWorkItem(owner, held.ID, steer, roomBudget)
		if err != nil || !held.DispatchPaused {
			t.Fatal(err)
		}
	}
	assertScalar(t, s, "SELECT count(*) FROM task_inputs", 1)
	resumed := decideTestWork(t, s, owner, held, orchestration.WorkItemOperation{Kind: "resume"})
	if resumed.DispatchPaused || resumed.ActiveTaskID != first.ActiveTaskID || resumed.Execution.ActiveRunID != key || resumed.Usage != first.Usage {
		t.Fatal("resume replaced the accepted task", resumed)
	}
	old, err := s.OperateWorkItem(owner, first.ID, pause, roomBudget)
	if err != nil || !old.DispatchPaused {
		t.Fatal("pause receipt changed", err)
	}
	current, _ := s.GetCurrentWorkItem(owner, first.ID)
	if current.DispatchPaused {
		t.Fatal("receipt lookup executed pause twice")
	}
	held = decideTestWork(t, s, owner, resumed, orchestration.WorkItemOperation{Kind: "pause"})
	ended := decideTestWork(t, s, owner, held, orchestration.WorkItemOperation{Kind: "stop"})
	if ended.Status != "cancelled" || ended.DispatchPaused {
		t.Fatal("stop was not terminal", ended)
	}
	_, err = s.OperateWorkItem(owner, ended.ID, orchestration.WorkItemOperation{Kind: "resume", RequestID: newID(), Revision: ended.Revision}, roomBudget)
	requireCode(t, err, "work_item_finished")
}

func TestWorkPauseDuringTurnHoldsPublicationUntilExplicitResume(t *testing.T) {
	s, owner, _, room, writer, _ := taskFixture(t)
	task := startTask(t, s, owner, room, writer)
	run, _ := s.GetRun(owner, task.ActiveRunID)
	run, attempt := prepareTestAttempt(t, s, run)
	w, _ := s.GetCurrentWorkItem(owner, task.WorkItemID)
	held := decideTestWork(t, s, owner, w, orchestration.WorkItemOperation{Kind: "pause"})
	run.Status, run.ResultCommit = "succeeded", strings.Repeat("b", 40)
	run.Intent = &orchestration.CoordinationIntent{CallID: newID(), Kind: "finish", Summary: "Saved draft."}
	if _, err := s.FinishRemoteRun(ctx, attempt.ID, run.RunnerID, newID(), strings.Repeat("f", 64), run, "Done.", true, true); err != nil {
		t.Fatal(err)
	}
	if err := s.ReconcileTask(ctx, task.ID); err != nil {
		t.Fatal(err)
	}
	held, err := s.GetCurrentWorkItem(owner, held.ID)
	if err != nil || held.Result == nil || held.Result.Published || held.Result.Commit != run.ResultCommit || !held.DispatchPaused {
		t.Fatal("checkpoint was not held", held, err)
	}
	decideTestWork(t, s, owner, held, orchestration.WorkItemOperation{Kind: "resume"})
	if err = s.ReconcileTask(ctx, task.ID); err != nil {
		t.Fatal(err)
	}
	done, err := s.GetCurrentWorkItem(owner, w.ID)
	if err != nil || done.DispatchPaused || !done.Result.Published || done.Result.Commit != run.ResultCommit {
		t.Fatal("failed to publish held draft", done, err)
	}
	assertScalar(t, s, "SELECT count(*) FROM run_attempts", 1)
}

func TestWorkRecoverySeparatesCheckpointFromLaterToolCalls(t *testing.T) {
	s, owner, _, room, writer, reviewer := taskFixture(t)
	task := startTask(t, s, owner, room, writer, reviewer)
	draft := strings.Repeat("b", 40)
	finishTaskTestRound(t, s, task, draft, orchestration.CoordinationIntent{CallID: newID(), Kind: "handoff", TargetAgentID: reviewer.ID, Instruction: "Read the plan."})
	task, err := s.GetTask(owner, task.ID)
	if err != nil {
		t.Fatal(err)
	}
	finishTaskTestRound(t, s, task, "", orchestration.CoordinationIntent{CallID: newID(), Kind: "handoff", TargetAgentID: writer.ID, Instruction: "Check totals."})
	task, err = s.GetTask(owner, task.ID)
	if err != nil {
		t.Fatal(err)
	}
	run, _ := s.GetRun(owner, task.ActiveRunID)
	run, attempt := prepareTestAttempt(t, s, run)
	for _, call := range []string{`{"name":"edit"}`, `{"name":"read"}`, `{"name":"bash"}`, "incomplete"} {
		if _, err := appendRunEvent(ctx, s.queries(), run.ID, "tool_call", call); err != nil {
			t.Fatal(err)
		}
	}
	run.Status, run.Error = "interrupted", "Runner restarted."
	if _, err := s.FinishRemoteRun(ctx, attempt.ID, run.RunnerID, newID(), strings.Repeat("f", 64), run, "Interrupted.", false, true); err != nil {
		t.Fatal(err)
	}
	w, err := s.GetCurrentWorkItem(owner, task.WorkItemID)
	if err != nil || w.Execution == nil || w.Execution.Checkpoint == nil {
		t.Fatal("missing checkpoint", err)
	}
	c := w.Execution.Checkpoint
	if c.Commit != draft || c.AcceptedAt == "" || c.RunID != run.ID || c.RunStatus != "interrupted" || c.EditCalls != 1 || c.CommandCalls != 1 {
		t.Fatal("wrong recovery facts", c)
	}
	timeline, err := s.WorkItemHistory(owner, w.ID, "timeline", "", 20)
	if err != nil || len(timeline.Items) < 2 || !strings.Contains(string(timeline.Items[0]), "Check totals.") || !strings.Contains(string(timeline.Items[1]), "Read the plan.") {
		t.Fatal("lost handoff", err)
	}
}
