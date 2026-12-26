package orchestration

import (
	"time"

	"github.com/cofy-x/camp/apps/server/internal/rejection"
)

// TaskAllowance is the intersection of a requested grant and the remaining
// Work ceiling. The original policy and the inputs to the request stay frozen.
func (w WorkItemState) TaskAllowance(maxTurns, maxRequests int, now time.Time) (WorkExecutionAllowance, error) {
	if w.ActiveTaskID != "" {
		return WorkExecutionAllowance{}, rejection.New("task_busy", "A collaboration is already active for this matter.")
	}
	available := w.Budget.MaxModelRequests - w.Usage.ReservedModelRequests
	if w.Terminal() || w.Expired(now) || w.Usage.Tasks >= w.Budget.MaxTasks || maxTurns <= 0 || maxRequests <= 0 || available <= 0 {
		return WorkExecutionAllowance{}, rejection.New("work_budget_exhausted", "This work item cannot authorize another finite collaboration.")
	}
	return WorkExecutionAllowance{MaxTurns: maxTurns, MaxModelRequests: min(maxRequests, available)}, nil
}

// ReserveTask binds the exact grant that will be written to the child. No
// path may attach a larger Task and account for a smaller reservation.
func (w *WorkItemState) ReserveTask(id string, turns, requests int, now time.Time) error {
	grant, err := w.TaskAllowance(turns, requests, now)
	if err != nil {
		return err
	}
	if id == "" || grant.MaxModelRequests != requests {
		return rejection.New("invalid_task", "The task must match its finite Work grant.")
	}
	w.Usage.Tasks++
	w.Usage.ReservedModelRequests += requests
	w.ActiveTaskID = id
	w.enter("running")
	return nil
}

func (w WorkItemState) AuthorizeTask(taskID string, now time.Time) error {
	if taskID == "" || w.Terminal() || w.Expired(now) || w.ActiveTaskID != taskID {
		return rejection.New("work_budget_exhausted", "This work item no longer authorizes execution.")
	}
	return nil
}

func (w *WorkItemState) ChargeTaskRequest(taskID string, now time.Time) error {
	if err := w.AuthorizeTask(taskID, now); err != nil {
		return err
	}
	if w.Usage.ModelRequests >= min(w.Usage.ReservedModelRequests, w.Budget.MaxModelRequests) {
		return rejection.New("work_budget_exhausted", "The work item's cumulative model allowance is exhausted.")
	}
	w.Usage.ModelRequests++
	return nil
}

func (w *WorkItemState) ExtendTask(taskID string, extra int, now time.Time) error {
	if err := w.AuthorizeTask(taskID, now); err != nil {
		return err
	}
	if extra < 0 || extra > w.Budget.MaxModelRequests-w.Usage.ReservedModelRequests {
		return rejection.New("work_budget_exhausted", "The continuation exceeds the work item's cumulative allowance.")
	}
	w.Usage.ReservedModelRequests += extra
	return nil
}

// The transaction consumes the unique reservation before calling ReleaseTask.
// Settlement can run after revocation, but can never refund charged requests.
func (w *WorkItemState) ReleaseTask(granted, spent int) (int, error) {
	unused := granted - spent
	if spent < 0 || unused < 0 || unused > w.Usage.ReservedModelRequests-w.Usage.ModelRequests {
		return 0, rejection.New("invalid_task", "The task's final usage is inconsistent with its Work reservation.")
	}
	w.Usage.ReservedModelRequests -= unused
	return unused, nil
}

// External receipts can outlive the active task. A stopped or expired matter
// cannot authorize a new dispatch.
func (w *WorkItemState) ChargeAction(now time.Time) error {
	if w.Terminal() || w.Expired(now) || w.Usage.Actions >= w.Budget.MaxActions {
		return rejection.New("work_budget_exhausted", "The matter no longer permits this external action.")
	}
	w.Usage.Actions++
	return nil
}

// SessionInput holds the frozen inputs for one bounded sequence of Runs.
type SessionInput struct {
	MaxTurns            int
	SourceEventID       string
	Goal                string
	ParticipantAgentIDs []string
	FirstAgentID        string
	ThreadRootID        string
	References          []ReferenceInput
}

// Per-session limits are independent of the editable cumulative Work budget.
// TaskAllowance caps them against the balance when the grant is reserved.
func (p Policy) sessionLimits() WorkExecutionAllowance {
	if p.ID != "" {
		return WorkExecutionAllowance{MaxTurns: p.MaxTurns, MaxModelRequests: p.MaxModelRequests}
	}
	return WorkExecutionAllowance{MaxTurns: DefaultWorkTurns, MaxModelRequests: DefaultWorkRequests}
}

// PlanSession resolves personal defaults and the limits of a delegated policy.
// The transaction still reserves the available Work budget before dispatch.
func (w WorkItem) PlanSession(in SessionInput, p Policy) (SessionInput, WorkExecutionAllowance, error) {
	in.Goal = w.Goal
	if w.PolicyID == "" {
		p = Policy{}
	} else {
		if p.ID != w.PolicyID || p.OwnerUserID != w.OwnerUserID || p.RoomID != w.RoomID {
			return SessionInput{}, WorkExecutionAllowance{}, rejection.New("forbidden", "The saved policy delegation changed.")
		}
		if len(in.ParticipantAgentIDs) == 0 {
			in.ParticipantAgentIDs, in.FirstAgentID = p.ParticipantAgentIDs, p.FirstAgentID
		}
	}
	grant := p.sessionLimits()
	if in.MaxTurns > 0 {
		grant.MaxTurns = min(grant.MaxTurns, in.MaxTurns)
	}
	if len(in.ParticipantAgentIDs) == 1 && in.FirstAgentID == "" {
		in.FirstAgentID = in.ParticipantAgentIDs[0]
	}
	return in, grant, nil
}
