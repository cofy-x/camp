package orchestration

import (
	"slices"
	"time"
)

const AssessmentContextBytes = 128 << 10

func (c Candidate) EvidenceIDs() []string {
	ids := make([]string, len(c.Events))
	for i, e := range c.Events {
		ids[i] = e.ID
	}
	return ids
}

func (c Candidate) TargetsWork(id string) bool {
	return id != "" && slices.ContainsFunc(c.Events, func(e SourceEvent) bool { return e.WorkItemID == id })
}

// EventClaim captures the live ownership of one frozen input, including the
// independent GitHub decision made by a human, if applicable.
type EventClaim struct {
	Status, Reason, EvaluationID, ExternalStatus string
}

type AssessmentFacts struct {
	Policy       Policy
	TaskFrontier string
	WorkChanged  bool
	Authorized   bool
	Events       map[string]EventClaim
	TasksToday   int64
}

type AssessmentAction string

const (
	ExecuteWork    AssessmentAction = "execute"
	WaitForWork    AssessmentAction = "wait"
	AskForJudgment AssessmentAction = "request_judgment"
	CompleteWork   AssessmentAction = "complete"
	IgnoreWork     AssessmentAction = "ignore"
)

// AssessmentPlan preserves the actual proposal separately from the target
// inferred from trusted evidence. Only a successful write may bind a new ID.
type AssessmentPlan struct {
	Proposal       Assessment
	Action         AssessmentAction
	TargetID       string
	Status, Reason string
	CheckFollowUp  bool
}

func (p AssessmentPlan) Rejected(reason string) AssessmentPlan {
	return AssessmentPlan{Proposal: p.Proposal, Status: "needs_attention", Reason: reason}
}

func (f AssessmentFacts) CurrentPolicy(c Candidate) bool {
	p := f.Policy
	return f.Authorized && p.Enabled && p.ID == c.Policy.ID && p.Revision == c.Policy.Revision &&
		p.RoomID == c.Policy.RoomID && p.SourceID == c.Policy.SourceID && p.OwnerUserID == c.Policy.OwnerUserID && p.Mode == c.Policy.Mode
}

func PlanAssessment(c Candidate, a Assessment, f AssessmentFacts) AssessmentPlan {
	if !ValidAssessment(a) {
		a = Assessment{Outcome: "unavailable", Reason: "invalid_assessment"}
	}
	plan := AssessmentPlan{Proposal: a, Reason: a.Reason}
	current := f.CurrentPolicy(c) && len(c.Events) > 0
	replaced := len(c.Events) > 0
	for _, e := range c.Events {
		live := f.Events[e.ID]
		owned := live.EvaluationID == c.ID
		replaced = replaced && owned && live.Status == "context" && live.Reason == "follow_up_replaced"
		if !owned || live.Status != "evaluating" || (e.ExternalEventID != "" && live.ExternalStatus != "pending") {
			current = false
		}
	}
	switch {
	case replaced:
		plan.Status = "superseded"
		return plan
	case !current || f.TaskFrontier != c.TaskFrontier || f.WorkChanged:
		rejected := plan.Rejected("stale_assessment")
		// Only new evidence under the same authority can supersede the
		// proposal. Manual decisions and revoked authority need attention.
		rejected.CheckFollowUp = current && f.Policy.Mode == "auto" && c.EventFrontier > 0
		return rejected
	case a.Outcome == "unavailable":
		return plan.Rejected(a.Reason)
	case f.Policy.Mode == "observe":
		plan.Status = "observed"
		return plan
	case f.Policy.Mode != "auto":
		return plan.Rejected("authorization_unavailable")
	case a.Outcome == "execute" && f.TasksToday >= int64(f.Policy.DailyTasks):
		return plan.Rejected("daily_task_limit")
	}

	// Timers, task results and watched evidence have a durable target. A
	// proposal cannot redirect one to another matter with a fresh allowance.
	target := a.WorkItemID
	for _, e := range c.Events {
		if e.WorkItemID == "" {
			continue
		}
		if target != "" && target != e.WorkItemID {
			return plan.Rejected("invalid_work_item")
		}
		target = e.WorkItemID
	}
	if target != "" && !slices.ContainsFunc(c.WorkItems, func(w WorkItemSummary) bool { return w.ID == target }) {
		return plan.Rejected("invalid_work_item")
	}
	if target == "" && a.Outcome == "ignore" {
		plan.Status = "ignored"
		return plan
	}
	plan.Action, plan.TargetID = AssessmentAction(a.Outcome), target
	plan.Status = a.Outcome
	if plan.Action == ExecuteWork {
		plan.Status = "accepted"
	}
	return plan
}

// FollowUpFrontier identifies the last immutable decision in the frozen
// matter. Zero means a newer assessment cannot safely replace this one.
func (p AssessmentPlan) FollowUpFrontier(c Candidate, w WorkItem, summary WorkItemSummary, now time.Time) int64 {
	if !p.CheckFollowUp || w.ID != summary.ID || w.PolicyID != c.Policy.ID || w.OwnerUserID != c.Policy.OwnerUserID ||
		!w.CanAssess(now) || (w.Status != "open" && w.Status != "waiting") {
		return 0
	}
	var through int64
	for _, d := range summary.RecentDecisions {
		through = max(through, d.Seq)
	}
	return through
}
