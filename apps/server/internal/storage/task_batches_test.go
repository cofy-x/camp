package storage

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/cofy-x/camp/apps/server/internal/orchestration"
)

func batchTask(t *testing.T, s *Store, actor context.Context, room Room, writer Agent) CollaborationTask {
	t.Helper()
	task, err := startStoredSession(s, actor, room.ID, orchestration.WorkItemInput{RequestID: newID(), Goal: "Preserve the full original goal.", ParticipantAgentIDs: []string{writer.ID}, FirstAgentID: writer.ID}, roomBudget)
	if err != nil {
		t.Fatal(err)
	}
	return task
}
func appendBatch(t *testing.T, s *Store, actor context.Context, task CollaborationTask, n int, content string) CollaborationTask {
	t.Helper()
	for i := range n {
		var err error
		task, err = s.OperateTask(actor, task.ID, "inputs", orchestration.TaskOperation{RequestID: newID(), Content: fmt.Sprintf("%d %s", i, content)})
		if err != nil {
			t.Fatal(err)
		}
	}
	return task
}

func TestTaskBatchesCoverOnlySuccessfulContiguousRangesWithinFiniteGrant(t *testing.T) {
	s, actor, _, room, writer, _ := taskFixture(t)
	task := batchTask(t, s, actor, room, writer)
	task = appendBatch(t, s, actor, task, 261, strings.Repeat("x", 3000)+" Keep every original.")
	for round := range 12 {
		run, _ := s.GetRun(ctx, task.ActiveRunID)
		run, a := prepareTestAttempt(t, s, run)
		if run.TaskInputAfter != int64(round*20) || run.TaskInputRevision != int64((round+1)*20) {
			t.Fatal("unbounded or skipped batch", run)
		}
		inputs, err := s.TaskBatchInputs(ctx, task.ID, run.TaskInputAfter, run.TaskInputRevision)
		data, _ := json.Marshal(inputs)
		if err != nil || len(inputs) != 20 || len(data) > TaskInputPageBytes {
			t.Fatal("invalid batch", err, len(data))
		}
		if round == 0 {
			task = appendBatch(t, s, actor, task, 1, "Arrived after claim.")
			stored, _ := s.GetRun(ctx, run.ID)
			if stored.TaskInputRevision != 20 {
				t.Fatal("late input changed frozen batch")
			}
		}
		run.Status = "succeeded"
		run.Intent = &orchestration.CoordinationIntent{CallID: newID(), Kind: "finish", Summary: "Ready"}
		run.ResultCommit = task.CheckpointCommit
		if _, err = s.FinishRemoteRun(ctx, a.ID, run.RunnerID, "complete-"+a.ID, strings.Repeat("f", 64), run, "Done", true, true); err != nil {
			t.Fatal(err)
		}
		if _, err = s.FinishRemoteRun(ctx, a.ID, run.RunnerID, "complete-"+a.ID, strings.Repeat("f", 64), run, "Done", true, true); err != nil {
			t.Fatal("duplicate completion changed its receipt", err)
		}
		task, err = s.GetTask(ctx, task.ID)
		if err != nil || task.CoveredInputRevision != run.TaskInputRevision {
			t.Fatal(task, err)
		}
		if round < 11 && task.Status != "queued" {
			t.Fatal(task)
		}
	}
	if task.Status != "needs_attention" || task.ActiveRunID != "" || task.TurnsUsed != 12 || task.MaxTurns != 12 || task.InputRevision != 262 || task.CoveredInputRevision != 240 || task.PublishedCommit != "" {
		t.Fatal("pending inputs silently finished or acquired allowance", task)
	}
	// Explicit continuation can consume the remaining two batches, without replaying covered originals.
	var err error
	task, err = s.OperateTask(actor, task.ID, "continue", orchestration.TaskOperation{RequestID: newID(), Revision: task.Revision, AddTurns: 2, Content: "Continue with the remaining originals."})
	if err != nil {
		t.Fatal(err)
	}
	for task.ActiveRunID != "" {
		finishTaskTestRound(t, s, task, task.CheckpointCommit, orchestration.CoordinationIntent{CallID: newID(), Kind: "finish", Summary: "All batches complete."})
		task, err = s.GetTask(ctx, task.ID)
		if err != nil {
			t.Fatal(err)
		}
	}
	if task.Status != "publishing" || task.CoveredInputRevision != 263 || task.TurnsUsed != 14 {
		t.Fatal(task)
	}
	if err = s.ReconcileTask(ctx, task.ID); err != nil {
		t.Fatal(err)
	}
	task, _ = s.GetTask(ctx, task.ID)
	if task.Status != "completed" {
		t.Fatal(task)
	}
}

func TestTaskBatchEscapingFiltersPendingHistoryBeforeLimit(t *testing.T) {
	s, actor, _, room, writer, _ := taskFixture(t)
	task := batchTask(t, s, actor, room, writer)
	task = appendBatch(t, s, actor, task, 130, strings.Repeat("<", 8000))
	run, _ := s.GetRun(ctx, task.ActiveRunID)
	run, _, err := s.ClaimRemoteRun(ctx, run.ID, run.RunnerID, time.Minute)
	if err != nil || run.TaskInputAfter != 0 || run.TaskInputRevision != 1 {
		t.Fatal("escaped JSON exceeded batch budget", run, err)
	}
	inputs, err := s.TaskBatchInputs(ctx, task.ID, 0, 1)
	data, _ := json.Marshal(inputs)
	if err != nil || len(data) > TaskInputPageBytes || len(inputs) != 1 {
		t.Fatal(err, len(data))
	}
	messages, err := s.TaskContextMessages(ctx, room.ID, task.ThreadRootID, 0, run.ContextThroughSeq, task.ID, run.TaskInputRevision)
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, m := range messages {
		if m.ID == inputs[0].MessageID {
			found = true
		}
		if m.TaskID == task.ID && strings.HasPrefix(m.Content, "1 ") {
			t.Fatal("backlog leaked through Room context")
		}
	}
	if !found {
		t.Fatal("pending inputs displaced the eligible original before LIMIT")
	}
	for _, thread := range []string{"", task.ThreadRootID} {
		all, err := s.TaskContextMessages(ctx, room.ID, thread, 0, run.ContextThroughSeq, task.ID, 0)
		if err != nil {
			t.Fatal(err)
		}
		for _, m := range all {
			if strings.Contains(m.Content, strings.Repeat("<", 32)) {
				t.Fatal("future input survived filtering")
			}
		}
	}
}

func TestTaskReadCapabilityIsPrivateStableFrozenAndRevoked(t *testing.T) {
	for _, end := range []string{"cancel", "upload", "expiry", "deadline", "member", "runner", "agent"} {
		t.Run(end, func(t *testing.T) {
			s, actor, _, room, writer, _ := taskFixture(t)
			task := batchTask(t, s, actor, room, writer)
			task = appendBatch(t, s, actor, task, 25, strings.Repeat("x", 3000)+" Original")
			run, _ := s.GetRun(ctx, task.ActiveRunID)
			if _, _, err := s.TaskReadCapability(ctx, run.ID, run.RunnerID); err == nil {
				t.Fatal("Run identity was accepted as Attempt")
			}
			run, a := prepareTestAttempt(t, s, run)
			if _, _, err := s.TaskReadCapability(ctx, a.ID, "other-runner"); err == nil {
				t.Fatal("foreign machine received capability")
			}
			token, frozen, err := s.TaskReadCapability(ctx, a.ID, run.RunnerID)
			if err != nil || len(token) != 64 || frozen.TaskInputRevision != 20 {
				t.Fatal(err, frozen)
			}
			again, _, err := s.TaskReadCapability(ctx, a.ID, run.RunnerID)
			if err != nil || token != again {
				t.Fatal("grant retry changed identity", err)
			}
			task = appendBatch(t, s, actor, task, 1, "Future input")
			for _, bad := range []struct {
				id, token string
				after     int64
				limit     int
			}{{a.ID, "wrong", 0, 20}, {"other", token, 0, 20}, {a.ID, token, 21, 20}, {a.ID, token, -1, 20}, {a.ID, token, 0, 21}, {a.ID, token, 0, 0}} {
				if _, err := s.ReadAttemptTaskInputs(ctx, bad.id, bad.token, bad.after, bad.limit); err == nil {
					t.Fatal("invalid read accepted", bad)
				}
			}
			page, err := s.ReadAttemptTaskInputs(ctx, a.ID, token, 0, 20)
			if err != nil || len(page.Items) != 20 || page.Through != 20 || page.HasMore {
				t.Fatal(page, err)
			}
			state, _ := s.GetTask(ctx, task.ID)
			if state.CoveredInputRevision != 0 || state.TurnsUsed != 1 || state.ModelRequestsUsed != 0 {
				t.Fatal("read changed execution accounting", state)
			}
			stored, _ := s.GetAttempt(ctx, a.ID)
			visible, _ := json.Marshal(stored)
			if strings.Contains(string(visible), token) || strings.Contains(string(stored.Command), token) {
				t.Fatal("private token leaked")
			}
			var mutationErr error
			switch end {
			case "cancel":
				_, mutationErr = s.CancelRemoteRun(actor, run.ID, "Cancelled")
			case "upload":
				_, mutationErr = s.BeginFinalizing(ctx, a.ID, run.RunnerID)
			case "expiry":
				_, mutationErr = s.db.Exec(`UPDATE run_attempts SET lease_expires_at='2000-01-01T00:00:00Z' WHERE id=?`, a.ID)
			case "deadline":
				_, mutationErr = s.db.Exec(`UPDATE run_attempts SET deadline='2000-01-01T00:00:00Z' WHERE id=?`, a.ID)
			case "member":
				_, mutationErr = s.db.Exec(`UPDATE users SET enabled=0 WHERE id=?`, actorID(actor))
			case "runner":
				_, mutationErr = s.db.Exec(`UPDATE runners SET enabled=0 WHERE id=?`, run.RunnerID)
			case "agent":
				_, mutationErr = s.db.Exec(`UPDATE agents SET enabled=0 WHERE id=?`, run.AgentID)
			}
			if mutationErr != nil {
				t.Fatal(mutationErr)
			}
			if _, err = s.ReadAttemptTaskInputs(ctx, a.ID, token, 0, 1); err == nil {
				t.Fatal("ended or revoked Attempt read originals")
			}
		})
	}
}

func TestSmallOriginalsShareOneRoundBeyondTheLegacyLifetimeCount(t *testing.T) {
	s, actor, _, room, writer, _ := taskFixture(t)
	task := batchTask(t, s, actor, room, writer)
	task = appendBatch(t, s, actor, task, 141, "Small original")
	run, _, err := s.ClaimRemoteRun(ctx, task.ActiveRunID, task.Participants[0].RunnerID, time.Minute)
	if err != nil || run.TaskInputRevision != 141 || run.TaskInputAfter != 0 {
		t.Fatal("history page size wasted execution allowance", run, err)
	}
	inputs, err := s.TaskBatchInputs(ctx, task.ID, 0, 141)
	data, _ := json.Marshal(inputs)
	if err != nil || len(inputs) != 141 || len(data)+1 > TaskInputPageBytes {
		t.Fatal(err, len(inputs), len(data))
	}
	page, err := s.TaskInputsPage(ctx, task.ID, 0, &run.TaskInputRevision, 20)
	if err != nil || len(page.Items) != 20 || !page.HasMore {
		t.Fatal("history transport lost its independent page bound", page, err)
	}
}

func TestConcurrentProtocolInputsAndLostRepliesAppendOncePastLegacyLimit(t *testing.T) {
	s, actor, _, room, writer, _ := taskFixture(t)
	task := batchTask(t, s, actor, room, writer)
	var wg sync.WaitGroup
	for i := range 160 {
		for range 2 {
			wg.Go(func() {
				_, err := s.OperateTask(actor, task.ID, "inputs", orchestration.TaskOperation{RequestID: fmt.Sprint(i), Content: fmt.Sprintf("Original %d", i)})
				if err != nil {
					t.Error(err)
				}
			})
		}
	}
	wg.Wait()
	state, err := s.GetTask(ctx, task.ID)
	if err != nil || state.InputRevision != 160 {
		t.Fatal(state, err)
	}
	page, err := s.TaskInputsPage(ctx, task.ID, 0, nil, 20)
	seen := map[string]bool{}
	for {
		if err != nil {
			t.Fatal(err)
		}
		for _, input := range page.Items {
			if seen[input.ID] {
				t.Fatal("duplicated original identity")
			}
			seen[input.ID] = true
		}
		if !page.HasMore {
			break
		}
		page, err = s.TaskInputsPage(ctx, task.ID, *page.NextAfter, &page.Through, 20)
	}
	if len(seen) != 160 {
		t.Fatal("concurrent retries lost originals", len(seen))
	}
}

func TestUncertainBatchRetainsOriginalsWithoutCoverageOrAutomaticRound(t *testing.T) {
	s, actor, _, room, writer, _ := taskFixture(t)
	task := batchTask(t, s, actor, room, writer)
	task = appendBatch(t, s, actor, task, 25, strings.Repeat("x", 3000))
	run, _ := s.GetRun(ctx, task.ActiveRunID)
	run, a := prepareTestAttempt(t, s, run)
	run.Status = "interrupted"
	run.Error = "Unknown provider outcome."
	if _, err := s.FinishRemoteRun(ctx, a.ID, run.RunnerID, newID(), strings.Repeat("f", 64), run, "Uncertain", false, true); err != nil {
		t.Fatal(err)
	}
	state, err := s.GetTask(ctx, task.ID)
	if err != nil || state.CoveredInputRevision != 0 || state.InputRevision != 25 || state.Status != "needs_attention" || state.ActiveRunID != "" || state.TurnsUsed != 1 {
		t.Fatal(state, err)
	}
	state, err = s.OperateTask(actor, task.ID, "continue", orchestration.TaskOperation{RequestID: newID(), Revision: state.Revision})
	if err != nil {
		t.Fatal(err)
	}
	next, _, err := s.ClaimRemoteRun(ctx, state.ActiveRunID, run.RunnerID, time.Minute)
	if err != nil || next.ID == run.ID || next.TaskInputAfter != 0 || next.TaskInputRevision != run.TaskInputRevision {
		t.Fatal("explicit continuation skipped uncertain inputs", next, err)
	}
}

func TestLateProtocolInputBeforePublicationRequiresAnotherAuthorizedBatch(t *testing.T) {
	s, actor, _, room, writer, _ := taskFixture(t)
	task := batchTask(t, s, actor, room, writer)
	finishTaskTestRound(t, s, task, task.CheckpointCommit, orchestration.CoordinationIntent{CallID: newID(), Kind: "finish", Summary: "Ready"})
	task, err := s.GetTask(ctx, task.ID)
	if err != nil || task.Status != "publishing" {
		t.Fatal(task, err)
	}
	task = appendBatch(t, s, actor, task, 1, "Immediately before publication.")
	if err = s.ReconcileTask(ctx, task.ID); err != nil {
		t.Fatal(err)
	}
	task, err = s.GetTask(ctx, task.ID)
	if err != nil || task.Status != "queued" || task.PublishedCommit != "" || task.CoveredInputRevision != 0 {
		t.Fatal("late original was silently published", task, err)
	}
	run, _, err := s.ClaimRemoteRun(ctx, task.ActiveRunID, task.Participants[0].RunnerID, time.Minute)
	if err != nil || run.TaskInputRevision != 1 || run.TaskInputAfter != 0 {
		t.Fatal(run, err)
	}
}
