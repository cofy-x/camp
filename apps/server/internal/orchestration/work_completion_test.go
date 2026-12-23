package orchestration

import (
	"errors"
	"testing"
	"time"

	"github.com/cofy-x/camp/apps/server/internal/rejection"
)

func TestTaskResultRequiresPublishedStateAndFrozenWorkAuthority(t *testing.T) {
	now := time.Unix(100, 0).UTC()
	initial := WorkItemState{
		Status: "running", Revision: 3, ActiveTaskID: "current", ExpiresAt: now.Add(time.Hour).Format(time.RFC3339),
		CompletionMode: "automatic", CompletionCriteria: "approved brief",
	}
	task := TaskState{Status: "publishing", WorkItemCompletionAuthorized: true, WorkItemCompletion: &WorkItemCompletion{CriteriaMet: true, Reason: "brief is ready"}}
	work := initial
	work.SettleTask("current", "approved brief", task, now)
	task.Status = "completed"
	work.SettleTask("earlier", "approved brief", task, now)
	if work != initial {
		t.Fatal("Unpublished or unrelated task changed its parent", work)
	}

	result := work.SettleTask("current", "approved brief", task, now)
	if work.Status != "open" || work.ActiveTaskID != "" || result.Judgment != task.WorkItemCompletion || result.EventStatus != "context" {
		t.Fatal("A positive judgment should be considered for delivery without closing Work", work, result)
	}
	for _, tc := range []struct {
		name                    string
		configure               func(*WorkItemState, *TaskState)
		wantStatus, eventStatus string
		question                WorkQuestionKind
	}{
		{"criteria changed", func(w *WorkItemState, _ *TaskState) { w.CompletionCriteria = "new scope" }, "open", "context", ""},
		{"grant missing", func(_ *WorkItemState, task *TaskState) { task.WorkItemCompletionAuthorized = false }, "open", "context", ""},
		{"expired", func(w *WorkItemState, _ *TaskState) { w.ExpiresAt = now.Format(time.RFC3339) }, "open", "context", ""},
		{"human acceptance", func(w *WorkItemState, _ *TaskState) { w.CompletionMode = "human" }, "waiting_for_person", "context", WorkQuestionCompletion},
		{"criteria unmet", func(_ *WorkItemState, task *TaskState) {
			task.WorkItemCompletion = &WorkItemCompletion{Reason: "approval missing"}
		}, "waiting_for_person", "context", WorkQuestionJudgment},
		{"rule follow-up", func(w *WorkItemState, task *TaskState) { w.PolicyID = "rule"; task.WorkItemCompletion = nil }, "open", "pending", ""},
		{"interrupted", func(_ *WorkItemState, task *TaskState) { task.Status = "interrupted" }, "needs_attention", "context", ""},
		{"stop requested", func(w *WorkItemState, _ *TaskState) { w.StopRequested = true }, "cancelled", "context", ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			w, child := initial, task
			tc.configure(&w, &child)
			outcome := w.SettleTask("current", "approved brief", child, now)
			if w.Status != tc.wantStatus || w.QuestionKind != tc.question || outcome.Judgment != nil || outcome.EventStatus != tc.eventStatus {
				t.Fatal(w, outcome)
			}
			if tc.question != "" && (outcome.Notice.Text != w.Question || outcome.Notice.Kind != "work_item_attention") {
				t.Fatal("Question lacks an operator notice", outcome)
			}
			if child.Status == "interrupted" && (w.WorkRecovery == nil || w.WorkRecovery.TaskID != "current") {
				t.Fatal("Missing recovery for the interrupted execution", w.WorkRecovery)
			}
		})
	}
}

func TestWorkCompletionUsesExplicitActorAndRetainsDecisionProvenance(t *testing.T) {
	for _, mode := range []string{"human", "", "automatic"} {
		w := WorkItemState{Status: "open", Revision: 1, CompletionMode: mode, CompletionCriteria: "criteria"}
		proposal := WorkDecision{Kind: "complete", ActorKind: "system", ActorID: "assessment", Reason: "reported done", EvaluationID: "evaluation"}
		outcome, err := w.ProposeCompletion(w, proposal, true)
		if err != nil {
			t.Fatal(err)
		}
		decision := outcome.Decision(proposal)
		if decision.ActorID != proposal.ActorID || decision.EvaluationID != proposal.EvaluationID || outcome.Completed() {
			t.Fatal(decision)
		}
		if mode == "automatic" {
			if decision.Kind != "wait" || w.Status != "waiting" || w.Question != "" {
				t.Fatal(decision, w)
			}
			continue
		}
		if decision.Kind != "request_judgment" || w.QuestionKind != WorkQuestionCompletion {
			t.Fatal("A system proposal bypassed human confirmation", decision, w)
		}
		operator := WorkDecision{Kind: "complete", ActorKind: "user", ActorID: "owner", Reason: "Accepted"}
		outcome, err = w.ProposeCompletion(w, operator, true)
		decision = outcome.Decision(operator)
		if err != nil || outcome != CompletionAwaitingReceipts || decision.Kind != "wait" || decision.ReasonSource != "system" || w.Question != "" {
			t.Fatal(outcome, decision, w, err)
		}
	}
}

func TestWorkCompletionRejectsConcurrentChangesBeforeMutation(t *testing.T) {
	for code, state := range map[string]WorkItemState{
		"revision_conflict":  {Revision: 1},
		"work_item_finished": {Revision: 2, StopRequested: true},
		"task_busy":          {Revision: 2, ActiveTaskID: "task"},
	} {
		original := state
		_, err := state.ProposeCompletion(WorkItemState{Revision: 2}, WorkDecision{Kind: "complete", ActorKind: "user"}, false)
		var rejected *rejection.Error
		if !errors.As(err, &rejected) || rejected.Code != code || state != original {
			t.Fatal(code, state, err)
		}
	}
}

func TestReceiptOnlyClosesACurrentAcceptedJudgment(t *testing.T) {
	now := time.Unix(100, 0).UTC()
	w := WorkItemState{
		Status: "waiting", ExpiresAt: now.Add(time.Second).Format(time.RFC3339),
		PendingCompletion: &PendingWorkCompletion{TaskID: "task", Reason: "approved", EvidenceThrough: 4, DecisionsThrough: 5},
	}
	frontier := CompletionFrontier{OwnerEnabled: true, EvidenceThrough: 4, DecisionsThrough: 5}
	for _, changed := range []CompletionFrontier{
		{OwnerEnabled: true, EvidenceThrough: 6, DecisionsThrough: 5},
		{OwnerEnabled: true, EvidenceThrough: 4, DecisionsThrough: 6},
		{OwnerEnabled: false, EvidenceThrough: 4, DecisionsThrough: 5},
	} {
		copy := w
		if copy.ValidateCompletion(changed) || (changed.OwnerEnabled && copy.PendingCompletion != nil) {
			t.Fatal("A superseded judgment remained eligible", changed)
		}
	}
	if !w.CanSettleCompletion(now) || !w.ValidateCompletion(frontier) {
		t.Fatal("Current receipt could not settle")
	}
	if w.SettleReceipt("uncertain", false, false, now) != nil || w.SettleReceipt("partial", true, true, now) != nil || w.SettleReceipt("late", true, false, now.Add(time.Second)) != nil || w.PendingCompletion == nil {
		t.Fatal("A partial, uncertain or late receipt settled Work")
	}
	decision := w.SettleReceipt("final", true, false, now)
	if decision == nil || decision.TaskID != "task" || decision.Reason != "approved" || decision.EvidenceIDs[0] != "final" || w.Status != "completed" || w.PendingCompletion != nil {
		t.Fatal(w, decision)
	}
	if w.SettleReceipt("duplicate", true, false, now) != nil {
		t.Fatal("A second receipt closed the same Work twice")
	}
}
