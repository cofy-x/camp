package storage

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"

	"github.com/cofy-x/camp/apps/server/internal/orchestration"
	"github.com/cofy-x/camp/apps/server/internal/storage/internal/sqlgen"
)

// Bind the frozen target or insert one matter for a new request. Existing
// matters receive new evidence below. Insertion already links those originals.
func assessmentItem(ctx context.Context, q *sqlgen.Queries, c orchestration.Candidate, plan orchestration.AssessmentPlan) (orchestration.WorkItem, error) {
	if plan.TargetID != "" {
		return getWorkItem(ctx, q, plan.TargetID)
	}
	w, err := insertWorkItem(ctx, q, c.Policy.RoomID, c.Policy.OwnerUserID, plan.NewWorkInput(c))
	if err != nil {
		return w, err
	}
	if err = projectRuleDelivery(ctx, q, &w, c); err != nil {
		return w, err
	}
	// Each batch belongs to one source and Thread.
	source := c.Events[0]
	if source.SourceID == c.Policy.SourceID {
		err = q.SaveWorkWatch(ctx, sqlgen.SaveWorkWatchParams{WorkItemID: w.ID, SourceID: source.SourceID, ThreadKey: source.ThreadKey, Enabled: 1})
	}
	return w, err
}

// A rejected proposal rolls back only its tentative effects. The assessment
// can commit as needs attention without spending another model call.
func applyAutomationWorkDecision(ctx context.Context, tx *sql.Tx, c orchestration.Candidate, plan orchestration.AssessmentPlan) (orchestration.Assessment, string, error) {
	if _, err := tx.ExecContext(ctx, "SAVEPOINT work_decision"); err != nil {
		return plan.Proposal, "", err
	}
	a, taskID, err := applyAutomationWorkDecisionTx(ctx, sqlgen.New(tx), c, plan)
	if err != nil {
		_, rollbackErr := tx.ExecContext(ctx, "ROLLBACK TO work_decision")
		_, releaseErr := tx.ExecContext(ctx, "RELEASE work_decision")
		return plan.Proposal, "", workDecisionRejection(err, rollbackErr, releaseErr)
	}
	_, err = tx.ExecContext(ctx, "RELEASE work_decision")
	return a, taskID, err
}

func applyAutomationWorkDecisionTx(ctx context.Context, q *sqlgen.Queries, c orchestration.Candidate, plan orchestration.AssessmentPlan) (orchestration.Assessment, string, error) {
	current, err := assessmentItem(ctx, q, c, plan)
	if err != nil {
		return plan.Proposal, "", err
	}
	work, err := plan.PlanWork(c, current, time.Now())
	if err != nil {
		return plan.Proposal, "", err
	}
	w, a, d := work.Item, work.Proposal, work.Decision
	if plan.TargetID != "" {
		if err = linkWorkEvidence(ctx, q, &w, d.EvidenceIDs); err != nil {
			return a, "", err
		}
	}
	if plan.Action == orchestration.ExecuteWork {
		task, err := createAutomationTask(ctx, q, c, a, &w)
		if err != nil {
			return a, "", err
		}
		d.TaskID = task.ID
	}
	return a, d.TaskID, commitWorkDecision(ctx, q, &w, d, work.DueAt)
}

// A watched conversation supplies context, not authority to change every
// follower. A targeted follow-up keeps its original Work. A source request
// may use one unambiguous idle Work under the same rule, or needs its own
// human decision. Never overwrite a running Task or an unrelated question.
func recordAssessmentAttention(ctx context.Context, q *sqlgen.Queries, c orchestration.Candidate, plan orchestration.AssessmentPlan) error {
	for _, summary := range c.WorkItems {
		targeted := c.TargetsWork(summary.ID)
		if !targeted && len(c.WorkItems) != 1 {
			continue
		}
		w, err := getWorkItem(ctx, q, summary.ID)
		if err != nil {
			return err
		}
		if !targeted && (w.OwnerUserID != c.Policy.OwnerUserID || w.PolicyID != c.Policy.ID || !w.CanAssess(time.Now())) {
			continue
		}
		// A late internal assessment cannot resurrect stopped work or
		// interfere with an execution started by the owner in the meantime.
		if w.Terminal() || w.ActiveTaskID != "" {
			return nil
		}
		if frontier := plan.FollowUpFrontier(c, w, summary, time.Now()); frontier > 0 {
			superseded, err := workAssessmentSuperseded(ctx, q, c, w.ID, frontier)
			if err != nil {
				return err
			}
			if superseded {
				if err = appendWorkDecision(ctx, q, w, c.AssessmentDecision("superseded", "Newer targeted evidence is pending under the same current delegation. This assessment was retained without applying its proposal.")); err != nil {
					return err
				}
				return event(ctx, q, "work_item.updated", w.RoomID, w.ID)
			}
		}
		if w.Status == "waiting_for_person" || (w.Status == "needs_attention" && (w.Question != "" || w.WorkRecovery != nil)) {
			if err = appendWorkDecision(ctx, q, w, c.AssessmentDecision("superseded", plan.Reason)); err != nil {
				return err
			}
			return saveWorkItem(ctx, q, &w)
		}
		return requireAssessmentReview(ctx, q, w, c, plan)
	}

	// Creation, original links, reason and notification commit atomically
	// with the source claim. No policy, watch or execution grant is inherited.
	w, err := insertWorkItem(ctx, q, c.Policy.RoomID, c.Policy.OwnerUserID, orchestration.WorkItemInput{
		Goal: "Review incoming events", CompletionCriteria: "Record a judgment on the linked source events.", EvidenceIDs: c.EvidenceIDs(),
	})
	if err != nil {
		return err
	}
	return requireAssessmentReview(ctx, q, w, c, plan)
}

func requireAssessmentReview(ctx context.Context, q *sqlgen.Queries, w orchestration.WorkItem, c orchestration.Candidate, plan orchestration.AssessmentPlan) error {
	limit := orchestration.AssessmentRecoveryLimit(w, c.TargetsWork(w.ID), plan.Proposal.Outcome)
	if err := markWorkFailure(ctx, q, &w, plan.Reason, limit); err != nil {
		return err
	}
	if w.PolicyID == "" && w.WorkRecovery.NeedsPolicySource() {
		w.WorkRecovery.SourceID = c.Policy.SourceID
	}
	if err := appendWorkDecision(ctx, q, w, c.AssessmentDecision("request_judgment", plan.Reason)); err != nil {
		return err
	}
	if err := workNotice(ctx, q, &w, "work_item_attention", w.WorkRecovery.Message); err != nil {
		return err
	}
	return saveWorkItem(ctx, q, &w)
}

// A changed matter frontier can reflect ordinary new source evidence. Its new
// targeted fact may spend a fresh assessment slot; the obsolete provider result
// remains audit evidence and is never replayed. Human/configuration changes and
// lost source or execution authority still require judgment.
func workAssessmentSuperseded(ctx context.Context, q *sqlgen.Queries, c orchestration.Candidate, id string, decisionFrontier int64) (bool, error) {
	humanChanges, err := q.HasHumanWorkDecisionAfter(ctx, sqlgen.HasHumanWorkDecisionAfterParams{WorkItemID: id, AfterSeq: decisionFrontier})
	if err != nil {
		return false, err
	}
	if humanChanges != 0 {
		return false, nil
	}
	for _, ev := range c.Events {
		if ev.WorkItemID != "" {
			policy, err := workEventPolicy(ctx, q, ev)
			if errors.Is(err, sql.ErrNoRows) {
				return false, nil
			}
			if err != nil {
				return false, err
			}
			if policy.ID != c.Policy.ID {
				return false, nil
			}
		}
	}
	pending, err := q.HasPendingWorkFollowUp(ctx, sqlgen.HasPendingWorkFollowUpParams{AfterSeq: c.EventFrontier, WorkItemID: id})
	if err != nil {
		return false, err
	}
	for _, r := range pending {
		ev, err := automationEvent(r)
		if err != nil {
			return false, err
		}
		policy, err := workEventPolicy(ctx, q, ev)
		if errors.Is(err, sql.ErrNoRows) {
			continue
		}
		if err != nil {
			return false, err
		}
		if policy.ID == c.Policy.ID {
			return true, nil
		}
	}
	return false, nil
}

// Recovery failure is an outer transaction failure. It must not retain the
// advisory rejection's *rejection.Error type, which completion treats as recoverable.
func workDecisionRejection(rejection, rollbackErr, releaseErr error) error {
	if recoveryErr := errors.Join(rollbackErr, releaseErr); recoveryErr != nil {
		return fmt.Errorf("restore automation decision savepoint: %w", recoveryErr)
	}
	return rejection
}
