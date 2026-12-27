package orchestration

import "time"

const (
	RecoveryEvaluations = "evaluations"
	RecoveryExecution   = "execution"
	RecoveryFollowUps   = "follow_ups"
)

func workRecoveryForReason(reason string) WorkRecovery {
	switch reason {
	case "authorization_expired":
		return WorkRecovery{Kind: WorkRecoveryRenewAuthorization, Message: "This Work’s authorization expired."}
	case "policy_not_applicable", "authorization_unavailable", "owning_policy_not_automatic":
		return WorkRecovery{Kind: WorkRecoveryReviewRule, Message: "The linked rule could not process this follow-up."}
	case "daily_evaluation_limit":
		return WorkRecovery{Kind: WorkRecoveryDailyLimit, Message: "The rule reached its daily assessment limit."}
	case "daily_task_limit":
		return WorkRecovery{Kind: WorkRecoveryDailyLimit, Message: "The rule reached its daily task limit."}
	case "work_budget_exhausted":
		return WorkRecovery{Kind: WorkRecoveryIncreaseAllowance, Message: "This Work reached its authorized allowance."}
	case "runner_unavailable":
		return WorkRecovery{Kind: WorkRecoveryReviewActivity, Message: "A Runner could not start the proposed work."}
	case "assessment_reference_limit", "assessment_context_limit", "assessment_related_work_limit":
		return WorkRecovery{Kind: WorkRecoveryReviewActivity, Message: "The assessment exceeded its allowed context."}
	case "stale_assessment":
		return WorkRecovery{Kind: WorkRecoveryReviewActivity, Message: "Work or its rule changed while the assessment was running."}
	default:
		return WorkRecovery{Kind: WorkRecoveryReviewActivity, Message: "The follow-up could not continue. Review its recorded assessment."}
	}
}

func workTaskRecovery(taskID string) WorkRecovery {
	return WorkRecovery{Kind: WorkRecoveryReviewExecution, Message: "The last work session ended before completing this Work.", TaskID: taskID}
}

func (w WorkItemState) FailureRecovery(reason string, now time.Time) WorkRecovery {
	if w.Expired(now) {
		reason = "authorization_expired"
	}
	return workRecoveryForReason(reason)
}

func (r WorkRecovery) NeedsPolicySource() bool {
	return r.Kind == WorkRecoveryReviewRule || r.Kind == WorkRecoveryDailyLimit
}

func (w *WorkItemState) MarkRecovery(recovery WorkRecovery, limit string) {
	if recovery.Kind != WorkRecoveryIncreaseAllowance {
		limit = ""
	}
	w.enter("needs_attention")
	w.WorkRecovery, w.RecoveryLimit = &recovery, limit
}

func (w WorkItemState) canRecover() bool {
	return w.Status == "needs_attention" && !w.Terminal() && w.ActiveTaskID == ""
}

// RetainedRecovery is the unresolved cause underneath a temporary expiry.
func (w WorkItemState) RetainedRecovery() *WorkRecovery {
	if w.canRecover() && w.Question == "" {
		return w.WorkRecovery
	}
	return nil
}

func (w WorkItem) CurrentRecovery(now time.Time) *WorkRecovery {
	if w.deliveryNeedsAttention() || w.Terminal() {
		return nil
	}
	// A paused session owns its failure and checkpoint. Show renewal first
	// without changing either, or offering renewal to a turn still in flight.
	if w.ActiveTaskID != "" {
		t := w.Execution
		if t != nil && t.TaskID == w.ActiveTaskID && t.ActiveRunID == "" &&
			(t.Status == "needs_attention" || t.Status == "interrupted") && w.Expired(now) {
			return &WorkRecovery{Kind: WorkRecoveryRenewAuthorization, TaskID: t.TaskID,
				Message: "Authorization expired. Set a future expiry, then review this session before continuing."}
		}
		return nil
	}
	if !w.canRecover() {
		return nil
	}
	if w.Expired(now) {
		expired := workRecoveryForReason("authorization_expired")
		return &expired
	}
	return w.RetainedRecovery()
}

// ObserveExpiry records each grant once. An active Task or a prior failure
// keeps its recovery path so renewal can expose it again.
func (w *WorkItemState) ObserveExpiry(now time.Time) (observed, notify bool) {
	if w.Terminal() || w.ObservedAuthorizationExpiry == w.ExpiresAt || !w.Expired(now) {
		return false, false
	}
	w.ObservedAuthorizationExpiry = w.ExpiresAt
	w.Reminder = nil
	w.Schedule = nil
	if w.Status == "needs_attention" || w.ActiveTaskID != "" {
		return true, false
	}
	w.MarkRecovery(workRecoveryForReason("authorization_expired"), "")
	return true, true
}

// RecoverAllowance clears only the recorded obstacle. A larger budget for
// an unrelated operation cannot implicitly authorize a retry.
func (w *WorkItemState) RecoverAllowance(previous WorkBudget, expiryChanged bool, now time.Time) {
	recovery := w.RetainedRecovery()
	if recovery == nil || w.Expired(now) {
		return
	}
	switch recovery.Kind {
	case WorkRecoveryRenewAuthorization:
		if !expiryChanged {
			return
		}
	case WorkRecoveryIncreaseAllowance:
		if !w.allowanceRestored(previous) {
			return
		}
	default:
		return
	}
	w.enter("open")
}

func (w WorkItemState) allowanceRestored(previous WorkBudget) bool {
	switch w.RecoveryLimit {
	case RecoveryEvaluations:
		return w.Budget.MaxEvaluations > previous.MaxEvaluations && w.Budget.MaxEvaluations > w.Usage.Evaluations
	case RecoveryExecution:
		return (w.Budget.MaxTasks > previous.MaxTasks || w.Budget.MaxModelRequests > previous.MaxModelRequests) &&
			w.Budget.MaxTasks > w.Usage.Tasks && w.Budget.MaxModelRequests > w.Usage.ReservedModelRequests
	case RecoveryFollowUps:
		return w.Budget.MaxFollowUps > previous.MaxFollowUps && w.Budget.MaxFollowUps > w.Usage.FollowUps
	default:
		return false
	}
}

func AssessmentRecoveryLimit(w WorkItem, targeted bool, outcome string) string {
	if !targeted && w.Usage.Evaluations >= w.Budget.MaxEvaluations {
		return RecoveryEvaluations
	}
	switch outcome {
	case "execute":
		return RecoveryExecution
	case "wait":
		return RecoveryFollowUps
	default:
		return ""
	}
}

// FireFollowUp consumes one due reminder at most. A blocked reminder is still
// evidence, while an ineligible timer is cancelled without producing a fact.
func (w *WorkItemState) FireFollowUp(now time.Time) (eventStatus string, due bool) {
	if w.Terminal() || w.Expired(now) || w.Status != "waiting" || (w.Reminder != nil && w.Reminder.Paused) {
		return "", false
	}
	if w.Usage.FollowUps >= w.Budget.MaxFollowUps {
		w.MarkRecovery(workRecoveryForReason("work_budget_exhausted"), RecoveryFollowUps)
		return "context", true
	}
	w.Usage.FollowUps++
	if w.PolicyID == "" {
		w.MarkRecovery(WorkRecovery{Kind: WorkRecoveryReminder, Message: "Your scheduled follow-up is due."}, "")
		return "context", true
	}
	w.enter("open")
	return "pending", true
}
