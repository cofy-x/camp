package orchestration

import (
	"testing"
	"time"
)

func TestCurrentDecisionRequiresTheExactUnansweredQuestion(t *testing.T) {
	w := WorkItem{WorkItemState: WorkItemState{Status: "running", ActiveTaskID: "task"}}
	w.Execution = &WorkExecution{
		TaskID: "task", Revision: 9, Status: "waiting_for_person",
		Question: &WorkTaskQuestion{ID: "question", Text: "Which variant?", Options: []string{"A", "B"}},
	}
	decision := w.Decision()
	if decision == nil || decision.Kind != "question" || decision.ID != workQuestionID("question", 9) {
		t.Fatal(decision)
	}
	w.Execution.Revision++
	if w.Decision().ID == decision.ID {
		t.Fatal("changed session kept a stale answer target")
	}
	decision.Options[0] = "changed"
	if w.Execution.Question.Options[0] != "A" {
		t.Fatal("Decision modified the frozen Task options")
	}
	for _, change := range []func(*WorkItem){
		func(w *WorkItem) { w.StopRequested = true },
		func(w *WorkItem) { w.ActiveTaskID = "other" },
		func(w *WorkItem) { w.Execution.ActiveRunID = "running" },
		func(w *WorkItem) { w.Execution.Question.Answer = "A" },
		func(w *WorkItem) { w.GitHubDelivery = &GitHubDelivery{Reconcile: true} },
	} {
		copy, task, question := w, *w.Execution, *w.Execution.Question
		task.Question = &question
		copy.Execution = &task
		change(&copy)
		if d := copy.Decision(); d != nil {
			t.Fatal("Obsolete decision", d)
		}
	}
}

func TestRecoveryRetainsUnderlyingLimitAcrossExpiryAndRenewal(t *testing.T) {
	now := time.Unix(50, 0).UTC()
	w := WorkItem{WorkItemState: WorkItemState{ExpiresAt: now.Add(time.Second).Format(time.RFC3339), Status: "waiting"}}
	status, due := w.FireFollowUp(now)
	if !due || status != "context" || w.Usage.FollowUps != 0 || w.RecoveryLimit != RecoveryFollowUps {
		t.Fatal(w, status)
	}
	expired := now.Add(time.Second)
	if observed, notify := w.ObserveExpiry(expired); !observed || notify {
		t.Fatal("Expiry superseded an existing recovery")
	}
	if observed, _ := w.ObserveExpiry(expired); observed {
		t.Fatal("Duplicate expiry")
	}
	if w.CurrentRecovery(expired).Kind != WorkRecoveryRenewAuthorization || w.RetainedRecovery().Kind != WorkRecoveryIncreaseAllowance {
		t.Fatal("Temporary expiry erased the retained cause")
	}
	previous := w.Budget
	w.ExpiresAt = now.Add(time.Hour).Format(time.RFC3339)
	w.Budget.MaxTasks++
	w.RecoverAllowance(previous, true, expired)
	if w.CurrentRecovery(expired).Kind != WorkRecoveryIncreaseAllowance {
		t.Fatal("An unrelated increase changed the retained cause")
	}
	previous = w.Budget
	w.Budget.MaxFollowUps++
	w.RecoverAllowance(previous, false, expired)
	if w.Status != "open" || w.WorkRecovery != nil || w.RecoveryLimit != "" || w.Usage.FollowUps != 0 {
		t.Fatal("Renewal should clear the obstacle without replaying a timer", w)
	}
}

func TestReceiptProjectionDistinguishesWaitingForAResult(t *testing.T) {
	w := WorkItem{WorkItemState: WorkItemState{Status: "waiting"}}
	w.GitHubDelivery = &GitHubDelivery{Status: "waiting_result"}
	w.ProjectDecision(time.Time{}, true)
	if w.CompletionWait != WorkWaitForResult || w.CurrentDecision != nil {
		t.Fatal(w)
	}
	w.GitHubDelivery.Status = "queued"
	w.ProjectDecision(time.Time{}, true)
	if w.CompletionWait != WorkWaitForDelivery {
		t.Fatal(w)
	}
	w.ProjectDecision(time.Time{}, false)
	if w.CompletionWait != "" {
		t.Fatal("Stale waiting state", w.CompletionWait)
	}
}

func TestRenewalPrecedesReviewOfAnExpiredPausedSession(t *testing.T) {
	now := time.Unix(50, 0).UTC()
	w := WorkItem{WorkItemState: WorkItemState{Status: "running", ActiveTaskID: "active", ExpiresAt: now.Format(time.RFC3339)}}
	w.Execution = &WorkExecution{TaskID: "active", Status: "needs_attention", Error: "Check the last command."}
	for _, status := range []string{"needs_attention", "interrupted"} {
		w.Execution.Status = status
		w.ProjectDecision(now, false)
		if w.WorkRecovery == nil || w.WorkRecovery.Kind != WorkRecoveryRenewAuthorization || w.WorkRecovery.TaskID != "active" {
			t.Fatal("expected renewal before continuation", w.WorkRecovery)
		}
		w.ProjectDecision(now.Add(-time.Second), false)
		if w.WorkRecovery != nil || w.Execution.Error != "Check the last command." || w.Execution.ActiveRunID != "" {
			t.Fatal("the original failure must remain available for review")
		}
	}
	for _, change := range []func(*WorkItem){
		func(w *WorkItem) { w.Execution.Status = "queued" },
		func(w *WorkItem) { w.Execution.Status = "publishing" },
		func(w *WorkItem) { w.Execution.ActiveRunID = "still-running" },
		func(w *WorkItem) { w.Execution.TaskID = "earlier" },
		func(w *WorkItem) { w.Execution = nil },
		func(w *WorkItem) { w.StopRequested = true },
		func(w *WorkItem) { w.GitHubDelivery = &GitHubDelivery{Reconcile: true} },
	} {
		copy, execution := w, *w.Execution
		copy.Execution = &execution
		change(&copy)
		if recovery := copy.CurrentRecovery(now); recovery != nil {
			t.Fatal("renewal requires a paused session awaiting review", recovery)
		}
	}
}
