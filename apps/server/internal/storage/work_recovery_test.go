package storage

import (
	"context"
	"database/sql"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/cofy-x/camp/apps/server/internal/orchestration"
	"github.com/cofy-x/camp/apps/server/internal/storage/internal/sqlgen"
)

func assertCurrentWorkRecovery(t *testing.T, s *Store, actor context.Context, id string, kind orchestration.WorkRecoveryKind) orchestration.WorkItem {
	t.Helper()
	w, err := s.GetWorkItem(actor, id)
	if err != nil || w.Status != "needs_attention" || w.WorkRecovery == nil || w.WorkRecovery.Kind != kind || w.Question != "" {
		t.Fatalf("current recovery %q: %+v, %v", kind, w, err)
	}
	list, err := s.ListWorkItems(actor, WorkListOptions{View: "needs_you", RoomID: w.RoomID})
	if err != nil || len(list.Items) != 1 || list.Items[0].WorkRecovery == nil || *list.Items[0].WorkRecovery != *w.WorkRecovery {
		t.Fatalf("Work list did not project the same recovery: %+v, %v", list, err)
	}
	page := attentionFor(t, s, actor, AttentionOptions{RoomID: w.RoomID, Kind: "exception"})
	if page.Counts.Judgment != 0 || page.Counts.Exception != 1 || len(page.Items) != 1 || page.Items[0].WorkRecovery == nil ||
		*page.Items[0].WorkRecovery != *w.WorkRecovery || page.Items[0].Summary != w.WorkRecovery.Message {
		t.Fatalf("Needs me did not project the same recovery: %+v", page)
	}
	return w
}

func TestWorkRecoverySeparatesRuleAndAllowanceFailures(t *testing.T) {
	for _, kind := range []orchestration.WorkRecoveryKind{orchestration.WorkRecoveryReviewRule, orchestration.WorkRecoveryDailyLimit, orchestration.WorkRecoveryIncreaseAllowance} {
		t.Run(string(kind), func(t *testing.T) {
			s, actor, teammate, room, writer, _ := taskFixture(t)
			w, policy := reviewWaitingWork(t, s, actor, room, writer, true)
			switch kind {
			case orchestration.WorkRecoveryReviewRule, orchestration.WorkRecoveryDailyLimit:
				input := reviewPolicyInput(policy)
				if kind == orchestration.WorkRecoveryReviewRule {
					input.Enabled = false
				} else {
					input.DailyEvaluations = 1
				}
				if _, err := s.SaveAutomationPolicy(actor, room.ID, "room", input); err != nil {
					t.Fatal(err)
				}
			case orchestration.WorkRecoveryIncreaseAllowance:
				budget := w.Budget
				budget.MaxEvaluations = w.Usage.Evaluations
				w = decideTestWork(t, s, actor, w, orchestration.WorkItemOperation{Kind: "authorize", Budget: &budget})
			}
			reviewFireWorkTimer(t, s, w)
			if claim, err := s.ClaimAutomationEvaluation(ctx, "model", roomBudget); err != nil || claim != nil {
				t.Fatal("blocked follow-up admitted a model evaluation", claim, err)
			}
			w = assertCurrentWorkRecovery(t, s, actor, w.ID, kind)
			if (kind == orchestration.WorkRecoveryReviewRule || kind == orchestration.WorkRecoveryDailyLimit) && w.WorkRecovery.SourceID != "room" {
				t.Fatal("rule recovery did not identify the saved source", w.WorkRecovery)
			}
			if len(w.Decisions) == 0 || w.Decisions[0].ActorKind != "system" || w.Decisions[0].Reason == w.WorkRecovery.Message {
				t.Fatal("the immutable system reason was lost", w.Decisions)
			}
			for _, action := range []string{"answer", "answer_continue"} {
				_, err := s.OperateWorkItem(actor, w.ID, orchestration.WorkItemOperation{RequestID: newID(), Revision: w.Revision, Kind: action, Content: "This is not a recovery action."}, roomBudget)
				requireCode(t, err, "question_answered")
			}
			if other := attentionFor(t, s, teammate); other.Total != 0 {
				t.Fatal("another member received the owner's recovery", other)
			}
			unrelated := w.Budget
			unrelated.MaxModelRequests++
			w = decideTestWork(t, s, actor, w, orchestration.WorkItemOperation{Kind: "authorize", Budget: &unrelated})
			if w.WorkRecovery == nil || w.WorkRecovery.Kind != kind || w.Status != "needs_attention" {
				t.Fatal("an unrelated authorization hid the unresolved follow-up", w)
			}
			if kind == orchestration.WorkRecoveryIncreaseAllowance {
				budget := w.Budget
				budget.MaxEvaluations++
				w = decideTestWork(t, s, actor, w, orchestration.WorkItemOperation{Kind: "authorize", Budget: &budget})
				if w.WorkRecovery != nil || w.Status != "open" {
					t.Fatal("adding the exhausted allowance did not settle its recovery", w)
				}
			}
			assertScalar(t, s, "SELECT count(*) FROM collaboration_tasks", 0)
			assertScalar(t, s, "SELECT count(*) FROM automation_evaluations", 1)
		})
	}
}

func TestWorkTimerBlockedByAllowanceDoesNotChargeFollowUp(t *testing.T) {
	s, actor, _, room, _, _ := taskFixture(t)
	w := createTestWork(t, s, actor, room)
	w = decideTestWork(t, s, actor, w, orchestration.WorkItemOperation{
		Kind: "wait", WaitCondition: "Check the recorded review.",
		ResumeAt: time.Now().Add(time.Hour).UTC().Format(time.RFC3339Nano),
	})
	budget := w.Budget
	budget.MaxFollowUps = 0
	w = decideTestWork(t, s, actor, w, orchestration.WorkItemOperation{Kind: "authorize", Budget: &budget})

	reviewFireWorkTimer(t, s, w)
	w = assertCurrentWorkRecovery(t, s, actor, w.ID, orchestration.WorkRecoveryIncreaseAllowance)
	if w.Usage.FollowUps != 0 || len(w.Timers) != 1 || w.Timers[0].Status != "fired" {
		t.Fatalf("blocked timer must keep its firing receipt without spending allowance: usage %+v, timers %+v", w.Usage, w.Timers)
	}
	if candidate, err := s.ClaimAutomationEvaluation(ctx, "model", roomBudget); candidate != nil || err != nil {
		t.Fatalf("blocked timer became executable: %v, %v", candidate, err)
	}

	budget.MaxFollowUps = 1
	w = decideTestWork(t, s, actor, w, orchestration.WorkItemOperation{Kind: "authorize", Budget: &budget})
	if w.Status != "open" || w.WorkRecovery != nil || w.Usage.FollowUps != 0 {
		t.Fatalf("one restored slot must settle recovery without replaying the timer: %+v", w)
	}
}

func TestWorkExpiryTakesPrecedenceAndPreservesUnresolvedAllowance(t *testing.T) {
	s, actor, _, room, _, _ := taskFixture(t)
	w := createTestWork(t, s, actor, room)
	w = decideTestWork(t, s, actor, w, orchestration.WorkItemOperation{
		Kind: "wait", WaitCondition: "Check the recorded review.",
		ResumeAt: time.Now().Add(time.Hour).UTC().Format(time.RFC3339Nano),
	})
	budget := w.Budget
	budget.MaxFollowUps = 0
	w = decideTestWork(t, s, actor, w, orchestration.WorkItemOperation{Kind: "authorize", Budget: &budget})
	reviewFireWorkTimer(t, s, w)
	w = assertCurrentWorkRecovery(t, s, actor, w.ID, orchestration.WorkRecoveryIncreaseAllowance)
	if _, err := s.db.Exec("UPDATE work_items SET value=json_set(value,'$.expiresAt','2020-01-01T00:00:00Z') WHERE id=?", w.ID); err != nil {
		t.Fatal(err)
	}
	assertCurrentWorkRecovery(t, s, actor, w.ID, orchestration.WorkRecoveryRenewAuthorization)
	for range 2 {
		if err := s.FireWorkItemTimers(ctx, orchestration.ExecutionBudget{}); err != nil {
			t.Fatal(err)
		}
	}
	assertScalar(t, s, "SELECT count(*) FROM automation_events WHERE kind='workitem.deadline'", 1)
	current := assertCurrentWorkRecovery(t, s, actor, w.ID, orchestration.WorkRecoveryRenewAuthorization)
	if current.Revision != w.Revision+1 || len(current.Timers) != 1 || current.Timers[0] != w.Timers[0] {
		t.Fatal("expiry changed the prior timer receipt or committed twice", current.Timers)
	}
	renewed := decideTestWork(t, s, actor, current, orchestration.WorkItemOperation{
		Kind: "authorize", ExpiresAt: time.Now().Add(time.Hour).UTC().Format(time.RFC3339Nano), Budget: &budget,
	})
	if renewed.WorkRecovery == nil || renewed.WorkRecovery.Kind != orchestration.WorkRecoveryIncreaseAllowance {
		t.Fatal("renewal receipt lost the outstanding allowance recovery", renewed.WorkRecovery)
	}
	w = assertCurrentWorkRecovery(t, s, actor, w.ID, orchestration.WorkRecoveryIncreaseAllowance)
	budget.MaxFollowUps++
	w = decideTestWork(t, s, actor, w, orchestration.WorkItemOperation{Kind: "authorize", Budget: &budget})
	if w.Status != "open" || w.WorkRecovery != nil || w.Usage.FollowUps != 0 {
		t.Fatal("separately restoring the original allowance should settle it", w.Status, w.WorkRecovery)
	}
}

func TestStableTaskReconciliationDoesNotWakeReadersButExpiryDoes(t *testing.T) {
	s, actor, _, room, writer, _ := taskFixture(t)
	w := createTestWork(t, s, actor, room)
	w = decideTestWork(t, s, actor, w, orchestration.WorkItemOperation{Kind: "execute", ParticipantAgentIDs: []string{writer.ID}, FirstAgentID: writer.ID})
	changed := s.WorkspaceEventsChanged()
	if err := s.ReconcileTask(ctx, w.ActiveTaskID); err != nil {
		t.Fatal(err)
	}
	select {
	case <-changed:
		t.Fatal("an unchanged task woke live readers")
	default:
	}
	if _, err := s.db.Exec("UPDATE work_items SET value=json_set(value,'$.expiresAt','2020-01-01T00:00:00Z') WHERE id=?", w.ID); err != nil {
		t.Fatal(err)
	}
	if err := s.ReconcileTask(ctx, w.ActiveTaskID); err != nil {
		t.Fatal(err)
	}
	task, err := s.GetTask(ctx, w.ActiveTaskID)
	if err != nil || task.ActiveRunID != "" || task.Status == "queued" {
		t.Fatal("expired Task retained its execution", task.Status, err)
	}
	select {
	case <-changed:
	default:
		t.Fatal("committed revocation did not wake live readers")
	}
	current, err := s.GetCurrentWorkItem(actor, w.ID)
	if err != nil || current.WorkRecovery == nil || current.WorkRecovery.Kind != orchestration.WorkRecoveryRenewAuthorization ||
		current.WorkRecovery.TaskID != w.ActiveTaskID || current.Execution == nil || current.Execution.Status != "needs_attention" {
		t.Fatal("expired paused session did not offer renewal", current.WorkRecovery, err)
	}
	list, err := s.ListWorkItems(actor, WorkListOptions{View: "needs_you", RoomID: room.ID})
	if err != nil || len(list.Items) != 1 || list.Items[0].WorkRecovery == nil || *list.Items[0].WorkRecovery != *current.WorkRecovery {
		t.Fatal("Work list lost active renewal", err)
	}
	page := attentionFor(t, s, actor, AttentionOptions{RoomID: room.ID, Kind: "exception"})
	if len(page.Items) != 1 || page.Items[0].WorkRecovery == nil || *page.Items[0].WorkRecovery != *current.WorkRecovery ||
		page.Items[0].Summary != current.WorkRecovery.Message {
		t.Fatal("Inbox lost active renewal")
	}
	renewed := decideTestWork(t, s, actor, current, orchestration.WorkItemOperation{
		Kind: "authorize", ExpiresAt: time.Now().Add(time.Hour).UTC().Format(time.RFC3339Nano), Budget: &current.Budget,
	})
	if renewed.WorkRecovery != nil || renewed.ActiveTaskID != w.ActiveTaskID || renewed.Execution == nil ||
		renewed.Execution.ActiveRunID != "" || renewed.Execution.Status != "needs_attention" || renewed.Execution.Error != current.Execution.Error {
		t.Fatal("renewal must preserve the interrupted session for explicit review")
	}
	assertScalar(t, s, "SELECT count(*) FROM runs", 1)
	assertScalar(t, s, "SELECT count(*) FROM run_attempts", 0)
}

func TestWorkRecoveryUsesRecordedCauseAndKeepsReceipts(t *testing.T) {
	s, actor, _, room, writer, _ := taskFixture(t)
	w, _ := reviewWaitingWork(t, s, actor, room, writer, true)
	reviewFireWorkTimer(t, s, w)
	w = decideTestWork(t, s, actor, wAfterRead(t, s, actor, w.ID), orchestration.WorkItemOperation{Kind: "request_judgment", Question: "Should we proceed?"})
	answer := orchestration.WorkItemOperation{RequestID: newID(), Revision: w.Revision, Kind: "answer", Content: "Proceed."}
	receipt, err := s.OperateWorkItem(actor, w.ID, answer, roomBudget)
	if err != nil {
		t.Fatal(err)
	}
	source := testGitHubSource(t, s, actor, room)
	policy, err := s.SaveAutomationPolicy(actor, room.ID, source.ID, orchestration.PolicyInput{
		RequestID: newID(), Enabled: false, Mode: "auto", Rules: "Review the original issue.",
		AllowedActorIDs: []string{"42"}, ParticipantAgentIDs: []string{writer.ID},
		FirstAgentID: writer.ID, DailyEvaluations: 5, DailyTasks: 2,
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := s.transaction(ctx, func(tx *sql.Tx) error {
		q := sqlgen.New(tx)
		current, err := getWorkItem(ctx, q, w.ID)
		if err != nil {
			return err
		}
		current.PolicyID = policy.ID
		if err := markWorkFailure(ctx, q, &current, "policy_not_applicable", ""); err != nil {
			return err
		}
		return saveWorkItem(ctx, q, &current)
	}); err != nil {
		t.Fatal(err)
	}
	var before, after string
	if err := s.db.QueryRow("SELECT value FROM work_items WHERE id=?", w.ID).Scan(&before); err != nil {
		t.Fatal(err)
	}
	current := assertCurrentWorkRecovery(t, s, actor, w.ID, orchestration.WorkRecoveryReviewRule)
	if current.WorkRecovery.SourceID != source.ID {
		t.Fatal("the recorded recovery lost its saved GitHub rule", current.WorkRecovery)
	}
	_, err = s.OperateWorkItem(actor, w.ID, orchestration.WorkItemOperation{RequestID: newID(), Revision: current.Revision, Kind: "answer", Content: "Cannot clear a rule failure."}, roomBudget)
	requireCode(t, err, "question_answered")
	replayed, err := s.OperateWorkItem(actor, w.ID, answer, roomBudget)
	if err != nil || replayed.Revision != receipt.Revision || replayed.Question != receipt.Question {
		t.Fatal("original answer replay did not return its receipt", replayed, err)
	}
	if err := s.db.QueryRow("SELECT value FROM work_items WHERE id=?", w.ID).Scan(&after); err != nil || before != after {
		t.Fatal("reads or rejected answer rewrote the retained matter", err)
	}
	raw, err := json.Marshal(current)
	if err != nil || strings.Contains(string(raw), "recoveryLimit") {
		t.Fatal("private recovery metadata entered the public Work record", err)
	}
	// A human question supersedes the recorded intervention regardless of wording.
	w = decideTestWork(t, s, actor, current, orchestration.WorkItemOperation{Kind: "request_judgment", Question: "Review the follow-up before further autonomous work: policy_not_applicable"})
	if w.WorkRecovery != nil || w.QuestionKind != orchestration.WorkQuestionJudgment || w.Question == "" {
		t.Fatal("the genuine human question was reclassified", w)
	}
}

func TestAllowanceRecoveryUsesRecordedLimit(t *testing.T) {
	for _, tc := range []struct {
		name, producer, outcome, limit string
		targeted                       bool
	}{
		{"intake evaluation", "intake", "", orchestration.RecoveryEvaluations, false},
		{"assessment evaluation", "assessment", "wait", orchestration.RecoveryEvaluations, false},
		{"targeted execution", "assessment", "execute", orchestration.RecoveryExecution, true},
		{"targeted follow-up", "assessment", "wait", orchestration.RecoveryFollowUps, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s, actor, _, room, writer, _ := taskFixture(t)
			w, _ := reviewWaitingWork(t, s, actor, room, writer, true)
			if err := s.transaction(ctx, func(tx *sql.Tx) error {
				q := sqlgen.New(tx)
				current, err := getWorkItem(ctx, q, w.ID)
				if err != nil {
					return err
				}
				current.Usage.Evaluations = current.Budget.MaxEvaluations
				limit := orchestration.RecoveryEvaluations
				if tc.producer == "assessment" {
					limit = orchestration.AssessmentRecoveryLimit(current, tc.targeted, tc.outcome)
				}
				if err := markWorkFailure(ctx, q, &current, "work_budget_exhausted", limit); err != nil {
					return err
				}
				switch tc.limit {
				case orchestration.RecoveryExecution:
					current.Usage.ReservedModelRequests = current.Budget.MaxModelRequests
				case orchestration.RecoveryFollowUps:
					current.Usage.FollowUps = current.Budget.MaxFollowUps
				}
				return saveWorkItem(ctx, q, &current)
			}); err != nil {
				t.Fatal(err)
			}
			w = assertCurrentWorkRecovery(t, s, actor, w.ID, orchestration.WorkRecoveryIncreaseAllowance)
			budget := w.Budget
			budget.MaxActions++
			w = decideTestWork(t, s, actor, w, orchestration.WorkItemOperation{Kind: "authorize", Budget: &budget})
			if w.WorkRecovery == nil || w.Status != "needs_attention" {
				t.Fatal("an unrelated allowance closed retained recovery", w)
			}
			switch tc.limit {
			case orchestration.RecoveryEvaluations:
				budget.MaxEvaluations++
			case orchestration.RecoveryExecution:
				budget.MaxModelRequests++
			case orchestration.RecoveryFollowUps:
				budget.MaxFollowUps++
			}
			w = decideTestWork(t, s, actor, w, orchestration.WorkItemOperation{Kind: "authorize", Budget: &budget})
			if w.WorkRecovery != nil || w.Status != "open" {
				t.Fatal("restoring the exhausted allowance left retained recovery in Needs me", w)
			}
			assertScalar(t, s, "SELECT count(*) FROM collaboration_tasks", 0)
		})
	}
}

func wAfterRead(t *testing.T, s *Store, actor context.Context, id string) orchestration.WorkItem {
	t.Helper()
	w, err := s.GetWorkItem(actor, id)
	if err != nil {
		t.Fatal(err)
	}
	return w
}
