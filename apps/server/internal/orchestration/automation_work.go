package orchestration

import (
	"time"

	"github.com/cofy-x/camp/apps/server/internal/rejection"
)

// AssessmentWork is the proposed state before task admission or completion.
// Each of those operations still has its own transactional authority checks.
type AssessmentWork struct {
	Item     WorkItem
	Proposal Assessment
	Decision WorkDecision
	DueAt    string
}

// PlanWork applies the live delegation and cumulative charges to a copy.
// A targeted follow-up spent its assessment slot when the batch was claimed.
// A new or model-selected matter spends that slot only if the decision commits.
func (p AssessmentPlan) PlanWork(c Candidate, current WorkItem, now time.Time) (AssessmentWork, error) {
	w := current
	if w.Terminal() || w.Expired(now) || w.RoomID != c.Policy.RoomID || w.PolicyID != c.Policy.ID || w.OwnerUserID != c.Policy.OwnerUserID {
		return AssessmentWork{}, rejection.New("work_item_finished", "The matter no longer accepts this delegation.")
	}
	if w.Status == "needs_attention" || w.Status == "waiting_for_person" {
		return AssessmentWork{}, rejection.New("invalid_work_item", "This matter requires an explicit human judgment before autonomous work.")
	}
	if p.TargetID != "" {
		if w.ID != p.TargetID {
			return AssessmentWork{}, rejection.New("invalid_work_item", "The matter no longer matches this assessment.")
		}
		for _, e := range c.Events {
			if w.DelegationStartAfter > 0 && e.Seq <= w.DelegationStartAfter {
				return AssessmentWork{}, rejection.New("invalid_work_item", "This evidence predates the matter's current automatic delegation.")
			}
		}
	}
	if !c.TargetsWork(w.ID) {
		if err := w.ChargeAssessment(now); err != nil {
			return AssessmentWork{}, err
		}
	}
	if w.ActiveTaskID != "" && p.Action != IgnoreWork {
		return AssessmentWork{}, rejection.New("task_busy", "The current collaboration still owns execution.")
	}
	a := p.Proposal
	a.WorkItemID = w.ID
	var due string
	switch p.Action {
	case ExecuteWork:
		if a.Goal == "" {
			a.Goal = w.Goal
		}
	case WaitForWork:
		var err error
		due, err = w.PlanWait(a.WaitCondition, a.ResumeAt, now)
		if err != nil {
			return AssessmentWork{}, err
		}
		w.Wait(a.WaitCondition)
	case AskForJudgment:
		w.RequestJudgment(a.Question)
	case CompleteWork, IgnoreWork:
		// Completion depends on current receipts. Ignoring context keeps the matter open.
	default:
		return AssessmentWork{}, rejection.New("invalid_work_item", "Unsupported advisory decision.")
	}
	d := c.AssessmentDecision(string(p.Action), a.Reason)
	return AssessmentWork{Item: w, Proposal: a, Decision: d, DueAt: due}, nil
}

func (c Candidate) AssessmentDecision(kind, reason string) WorkDecision {
	return WorkDecision{Kind: kind, Reason: reason, ActorKind: "system", ActorID: "assessment", EvaluationID: c.ID, PolicyRevision: c.Policy.Revision, EvidenceIDs: c.EvidenceIDs()}
}

// The assessment proposes criteria but cannot grant automatic completion.
// An explicitly authorized project rule may supply its own delivery grant.
func (p AssessmentPlan) NewWorkInput(c Candidate) WorkItemInput {
	return WorkItemInput{
		Goal: p.Proposal.Goal, CompletionCriteria: p.Proposal.CompletionCriteria, CompletionMode: "human",
		PolicyID: c.Policy.ID, PolicyRevision: c.Policy.Revision, EvidenceIDs: c.EvidenceIDs(), Budget: c.Policy.ItemBudget,
	}
}
