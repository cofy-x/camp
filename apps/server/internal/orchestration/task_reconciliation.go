package orchestration

import "github.com/cofy-x/camp/apps/server/internal/rejection"

// TaskReconciliation is evaluated both on the read-only fast path and again
// against fresh facts in the writer transaction. Authority loss is sticky.
type TaskReconciliation uint8

const (
	TaskStable TaskReconciliation = iota
	TaskRevokeRun
	TaskPause
	TaskProcessInputs
	TaskPublish
)

func (t TaskState) Reconcile(authorized bool) TaskReconciliation {
	if t.StoppingOrFinished() {
		return TaskStable
	}
	if !authorized {
		if t.ActiveRunID != "" {
			return TaskRevokeRun
		}
		if t.Status == "needs_attention" && t.Error != "" {
			return TaskStable
		}
		return TaskPause
	}
	if t.Status != "publishing" {
		return TaskStable
	}
	if t.InputRevision > t.CoveredInputRevision {
		return TaskProcessInputs
	}
	return TaskPublish
}

// An explicit revocation records a changed reason even when already paused.
func (t TaskState) Revoke(reason string) TaskReconciliation {
	if t.Status == "needs_attention" && t.ActiveRunID == "" && t.Error != reason {
		return TaskPause
	}
	return t.Reconcile(false)
}

func (t TaskState) PendingPublicationRound() TaskRound {
	return TaskRound{AgentID: t.CurrentAgentID, Instruction: "Process the task inputs received before publication."}
}

// TaskPublication identifies the exact compare-and-swap for a draft. A
// read-only finish returns no publication and never acquires a writer lease.
type TaskPublication struct {
	BaseCommit, Commit string
}

func (t TaskState) PlanPublication(runID, status string, intent *CoordinationIntent) (*TaskPublication, error) {
	if t.Status != "publishing" || runID != t.PublicationRunID || status != "succeeded" || intent == nil || intent.Kind != "finish" {
		return nil, rejection.New("invalid_task", "The final checkpoint has no successful finish intent.")
	}
	if t.CheckpointCommit == t.BaseSharedCommit {
		return nil, nil
	}
	return &TaskPublication{BaseCommit: t.BaseSharedCommit, Commit: t.CheckpointCommit}, nil
}

func (t TaskState) PublicationConflict() TaskTransition {
	return t.Pause("Room files changed while this collaboration was working. The task draft is saved. Continue from latest files to reconcile the changes.")
}
