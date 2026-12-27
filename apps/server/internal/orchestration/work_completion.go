package orchestration

import (
	"time"

	"github.com/cofy-x/camp/apps/server/internal/rejection"
)

type WorkNotice struct {
	Kind string
	Text string
}

// TaskSettlement describes the effects of recording a terminal Task. A positive
// judgment can prepare delivery, but completion still depends on its receipts.
type TaskSettlement struct {
	EventStatus  string
	Judgment     *WorkItemCompletion
	CancelTimers bool
	Notice       WorkNotice
}

func (w *WorkItemState) SettleTask(taskID, criteria string, task TaskState, now time.Time) TaskSettlement {
	result := TaskSettlement{EventStatus: "context"}
	if !task.Finished() || taskID == "" || w.ActiveTaskID != taskID {
		return result
	}
	w.ActiveTaskID = ""
	w.DispatchPaused = false
	if w.StopRequested || w.Status == "stopping" {
		w.enter("cancelled")
		result.Notice = WorkNotice{Kind: "work_item_finished", Text: "Further follow-ups are stopped. Collaboration ended with status " + task.Status + ". Its recorded cleanup outcome remains available."}
		return result
	}
	if w.Terminal() {
		return result
	}
	w.enter("open")
	if w.Schedule != nil {
		return result
	}
	if task.Status != "completed" {
		recovery := workTaskRecovery(taskID)
		if w.Expired(now) {
			recovery = workRecoveryForReason("authorization_expired")
		}
		w.MarkRecovery(recovery, "")
		return result
	}
	if w.Expired(now) {
		return result
	}
	judgment := task.WorkItemCompletion
	authorized := w.CompletionMode == "automatic" && task.WorkItemCompletionAuthorized &&
		judgment != nil && criteria != "" && criteria == w.CompletionCriteria
	switch {
	case authorized && judgment.CriteriaMet:
		result.Judgment = judgment
	case w.PolicyID != "":
		result.EventStatus = "pending"
	case authorized:
		w.RequestJudgment("How should this work continue? " + judgment.Reason)
		result.Notice = WorkNotice{Kind: "work_item_attention", Text: w.Question}
	case w.CompletionMode == "human":
		w.requestConfirmation()
		result.CancelTimers = true
		result.Notice = WorkNotice{Kind: "work_item_attention", Text: w.Question}
	}
	return result
}

func (w *WorkItemState) requestConfirmation() {
	w.enter("waiting_for_person")
	w.QuestionKind, w.Question = WorkQuestionCompletion, "Is this work complete?"
}

type CompletionOutcome uint8

const (
	CompletionFinished CompletionOutcome = iota + 1
	CompletionAwaitingReceipts
	CompletionAwaitingPerson
)

func (outcome CompletionOutcome) Completed() bool {
	return outcome == CompletionFinished
}

// Decision retains the original actor and evidence when a proposal cannot
// close the Work yet. A Task's judgment is distinct from an assessment.
func (outcome CompletionOutcome) Decision(d WorkDecision) WorkDecision {
	switch outcome {
	case CompletionAwaitingPerson:
		d.Kind = "request_judgment"
		d.Reason = "Human confirmation is required before completing this matter. " + d.Reason
	case CompletionAwaitingReceipts:
		if d.ActorKind == "agent" {
			d.Kind = "completion_pending"
			break
		}
		if d.ActorKind == "user" {
			d.ReasonSource = "system"
		}
		d.Kind = "wait"
		d.Reason = "Completion deferred until external action receipts are confirmed. " + d.Reason
	}
	return d
}

func (w *WorkItemState) ProposeCompletion(current WorkItemState, proposal WorkDecision, deliveriesPending bool) (CompletionOutcome, error) {
	switch {
	case current.Revision != w.Revision:
		return 0, rejection.New("revision_conflict", "The matter changed before completion.")
	case current.Terminal() || w.Terminal():
		return 0, rejection.New("work_item_finished", "This matter has already finished.")
	case w.ActiveTaskID != "":
		return 0, rejection.New("task_busy", "Finish or cancel the active collaboration before completing its matter.")
	case proposal.ActorKind != "user" && (w.CompletionMode != "automatic" || w.CompletionCriteria == ""):
		w.requestConfirmation()
		return CompletionAwaitingPerson, nil
	default:
		return w.finishWhenDelivered(deliveriesPending), nil
	}
}

func (w *WorkItemState) finishWhenDelivered(pending bool) CompletionOutcome {
	if pending {
		w.Wait("Waiting for confirmed external action delivery receipts.")
		return CompletionAwaitingReceipts
	}
	w.enter("completed")
	return CompletionFinished
}

func (w *WorkItem) CheckCompletionDelivery() WorkNotice {
	if d := w.GitHubDelivery; d != nil && d.Status == "blocked" {
		w.enter("needs_attention")
		w.WaitCondition = d.Reason
		return WorkNotice{Kind: "work_item_attention", Text: d.Reason}
	}
	return WorkNotice{}
}

// CompletionFrontier binds the accepted judgment to the evidence and decisions
// visible after its audit entry. Accounting-only revisions leave it intact.
type CompletionFrontier struct {
	OwnerEnabled     bool
	EvidenceThrough  int64
	DecisionsThrough int64
}

// Retain creates a fresh snapshot so a later receipt cannot change the
// pending judgment captured by an earlier response.
func (frontier CompletionFrontier) Retain(taskID, reason string) *PendingWorkCompletion {
	return &PendingWorkCompletion{
		TaskID: taskID, Reason: reason,
		EvidenceThrough: frontier.EvidenceThrough, DecisionsThrough: frontier.DecisionsThrough,
	}
}

func (w WorkItemState) CanSettleCompletion(now time.Time) bool {
	return w.PendingCompletion != nil && w.Status == "waiting" && !w.StopRequested &&
		w.Question == "" && w.ActiveTaskID == "" && !w.Expired(now)
}

func (w *WorkItemState) ValidateCompletion(frontier CompletionFrontier) bool {
	pending := w.PendingCompletion
	if pending == nil || !frontier.OwnerEnabled {
		return false
	}
	if pending.EvidenceThrough != frontier.EvidenceThrough || pending.DecisionsThrough != frontier.DecisionsThrough {
		w.PendingCompletion = nil
		return false
	}
	return true
}

// Only the receipt writer advances a judgment that was current before the
// receipt. Neither a partial delivery nor an uncertain outcome completes Work.
func (w *WorkItemState) SettleReceipt(evidenceID string, confirmed, deliveriesPending bool, now time.Time) *WorkDecision {
	if !confirmed || deliveriesPending || !w.CanSettleCompletion(now) {
		return nil
	}
	pending := w.PendingCompletion
	w.enter("completed")
	return &WorkDecision{
		Kind: "complete", Reason: pending.Reason, ActorKind: "system", ActorID: "confirmed-receipts",
		TaskID: pending.TaskID, EvidenceIDs: []string{evidenceID},
	}
}
