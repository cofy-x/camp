package storage

import (
	"context"
	"time"

	"github.com/cofy-x/camp/apps/server/internal/orchestration"
	"github.com/cofy-x/camp/apps/server/internal/storage/internal/sqlgen"
)

// The Task settlement has already checked the frozen grant and judgment.
// Prepare delivery first so the completion check sees every external effect.
func applyTaskWorkCompletion(ctx context.Context, q *sqlgen.Queries, w *orchestration.WorkItem, task CollaborationTask, evidenceID, reason string) error {
	if err := prepareGitHubDelivery(ctx, q, w, task); err != nil {
		return err
	}
	decision := orchestration.WorkDecision{
		Kind: "complete", Reason: reason, ActorKind: "agent", ActorID: task.CurrentAgentID, TaskID: task.ID, EvidenceIDs: []string{evidenceID},
	}
	outcome, err := completeWorkItem(ctx, q, w, decision)
	if err != nil {
		return err
	}
	if err = appendWorkDecision(ctx, q, *w, outcome.Decision(decision)); err != nil {
		return err
	}
	if outcome != orchestration.CompletionAwaitingReceipts {
		return nil
	}
	if err := populateGitHubDelivery(ctx, q, w); err != nil {
		return err
	}
	if n := w.CheckCompletionDelivery(); n.Kind != "" {
		if err := workNotice(ctx, q, w, n.Kind, n.Text); err != nil {
			return err
		}
	}
	return retainWorkCompletion(ctx, q, w, task.ID, reason)
}

// Read the frontier after inserting the judgment and its audit decision in
// this transaction. A delivery must validate that exact point before writing.
func retainWorkCompletion(ctx context.Context, q *sqlgen.Queries, w *orchestration.WorkItem, taskID, reason string) error {
	frontier, err := workCompletionFrontier(ctx, q, w)
	if err != nil {
		return err
	}
	w.PendingCompletion = frontier.Retain(taskID, reason)
	return nil
}

func workCompletionFrontier(ctx context.Context, q *sqlgen.Queries, w *orchestration.WorkItem) (orchestration.CompletionFrontier, error) {
	row, err := q.WorkCompletionFrontier(ctx, sqlgen.WorkCompletionFrontierParams{WorkItemID: w.ID, OwnerUserID: w.OwnerUserID})
	return orchestration.CompletionFrontier(row), err
}

func advanceWorkCompletionFrontier(ctx context.Context, q *sqlgen.Queries, w *orchestration.WorkItem) error {
	pending := w.PendingCompletion
	if pending == nil {
		return nil
	}
	return retainWorkCompletion(ctx, q, w, pending.TaskID, pending.Reason)
}

func validatePendingWorkCompletion(ctx context.Context, q *sqlgen.Queries, w *orchestration.WorkItem) (bool, error) {
	return checkWorkCompletion(ctx, q, w, time.Now())
}

func checkWorkCompletion(ctx context.Context, q *sqlgen.Queries, w *orchestration.WorkItem, observedAt time.Time) (bool, error) {
	if !w.CanSettleCompletion(observedAt) {
		return false, nil
	}
	frontier, err := workCompletionFrontier(ctx, q, w)
	if err != nil {
		return false, err
	}
	return w.ValidateCompletion(frontier), nil
}

func settleWorkCompletionReceipt(ctx context.Context, q *sqlgen.Queries, w *orchestration.WorkItem, evidenceID string, confirmed bool) error {
	var pending bool
	if confirmed {
		var err error
		pending, err = hasUnsettledWorkDeliveries(ctx, q, w.ID)
		if err != nil {
			return err
		}
	}
	decision := w.SettleReceipt(evidenceID, confirmed, pending, time.Now())
	if decision == nil {
		return advanceWorkCompletionFrontier(ctx, q, w)
	}
	if err := q.CancelWorkTimers(ctx, w.ID); err != nil {
		return err
	}
	if err := workNotice(ctx, q, w, "work_item_finished", decision.Reason); err != nil {
		return err
	}
	return appendWorkDecision(ctx, q, *w, *decision)
}

func hasUnsettledWorkDeliveries(ctx context.Context, q *sqlgen.Queries, workID string) (bool, error) {
	count, err := q.WorkPendingActions(ctx, workID)
	if err != nil || count > 0 {
		return count > 0, err
	}
	deliveries, err := q.GitHubDeliveryUnsettled(ctx, workID)
	return deliveries > 0, err
}

func completeWorkItem(ctx context.Context, q *sqlgen.Queries, w *orchestration.WorkItem, proposal orchestration.WorkDecision) (orchestration.CompletionOutcome, error) {
	current, err := getWorkItem(ctx, q, w.ID)
	if err != nil {
		return 0, err
	}
	pending, err := hasUnsettledWorkDeliveries(ctx, q, w.ID)
	if err != nil {
		return 0, err
	}
	outcome, err := w.ProposeCompletion(current.WorkItemState, proposal, pending)
	if err != nil {
		return 0, err
	}
	if err = q.CancelWorkTimers(ctx, w.ID); err != nil {
		return 0, err
	}
	switch outcome {
	case orchestration.CompletionFinished:
		err = workNotice(ctx, q, w, "work_item_finished", proposal.Reason)
	case orchestration.CompletionAwaitingPerson:
		err = workNotice(ctx, q, w, "work_item_attention", w.Question)
	}
	return outcome, err
}
