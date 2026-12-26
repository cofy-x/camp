package orchestration

import (
	"strings"
	"time"

	"github.com/cofy-x/camp/apps/server/internal/rejection"
)

// Expired fails closed if the grant has no usable expiry.
func (w WorkItemState) Expired(now time.Time) bool {
	expires, err := time.Parse(time.RFC3339Nano, w.ExpiresAt)
	return err != nil || !now.Before(expires)
}

// Terminal includes a requested stop. Cleanup may still be draining.
func (w WorkItemState) Terminal() bool {
	return w.StopRequested || w.Status == "stopping" || w.Status == "completed" || w.Status == "cancelled"
}

const (
	DefaultWorkTurns          = 12
	DefaultWorkRequests       = 96
	workAuthorizationLifetime = 30 * 24 * time.Hour
)

func (b WorkBudget) WithDefaults() WorkBudget {
	if b == (WorkBudget{}) {
		return WorkBudget{MaxEvaluations: 12, MaxTasks: 4, MaxModelRequests: DefaultWorkRequests, MaxActions: 16, MaxFollowUps: 8}
	}
	return b
}

func (b WorkBudget) Validate() error {
	if b.MaxEvaluations < 1 || b.MaxEvaluations > 1000 || b.MaxTasks < 1 || b.MaxTasks > 100 || b.MaxModelRequests < 1 || b.MaxModelRequests > 9600 || b.MaxActions < 1 || b.MaxActions > 1000 || b.MaxFollowUps < 0 || b.MaxFollowUps > 100 {
		return rejection.New("invalid_work_item", "Use finite positive work item allowances.")
	}
	return nil
}

func (b WorkBudget) covers(u WorkUsage) bool {
	return b.MaxEvaluations >= u.Evaluations && b.MaxTasks >= u.Tasks && b.MaxModelRequests >= max(u.ModelRequests, u.ReservedModelRequests) && b.MaxActions >= u.Actions && b.MaxFollowUps >= u.FollowUps
}

func defaultWorkExpiry(now time.Time) string {
	return now.Add(workAuthorizationLifetime).UTC().Format(time.RFC3339Nano)
}

// A saved rule or project names its participants explicitly. Only suggest a
// single available Agent when there is no such selection to review.
func ProposedWork(now time.Time, project *ProjectSettings, rule Policy, agentID string) WorkItemDefaults {
	out := WorkItemDefaults{
		Project: project, Budget: WorkBudget{}.WithDefaults(), ExpiresAt: defaultWorkExpiry(now),
		Execution: rule.sessionLimits(), ParticipantAgentIDs: []string{},
	}
	switch {
	case rule.ID != "":
		out.Budget = rule.ItemBudget.WithDefaults()
		out.ParticipantAgentIDs = append(out.ParticipantAgentIDs, rule.ParticipantAgentIDs...)
		out.FirstAgentID = rule.FirstAgentID
	case project != nil && project.Enabled:
		out.Budget = project.Budget
		out.ParticipantAgentIDs = append(out.ParticipantAgentIDs, project.ParticipantAgentIDs...)
		out.FirstAgentID = project.FirstAgentID
	case agentID != "":
		out.ParticipantAgentIDs = []string{agentID}
		out.FirstAgentID = agentID
	}
	return out
}

func workTime(value string) (time.Time, error) {
	t, err := time.Parse(time.RFC3339Nano, value)
	if err != nil {
		return time.Time{}, rejection.New("invalid_work_item", "Use an RFC3339 date with a timezone.")
	}
	return t.UTC(), nil
}

func authorizationExpiry(value string, now time.Time) (string, error) {
	t, err := workTime(value)
	if err != nil {
		return "", err
	}
	if !t.After(now) || t.After(now.Add(366*24*time.Hour)) {
		return "", rejection.New("invalid_work_item", "Choose a future authorization expiry within one year.")
	}
	return t.Format(time.RFC3339Nano), nil
}

func (w *WorkItemState) setCompletion(mode, criteria string) error {
	if mode != "automatic" && mode != "human" {
		return rejection.New("invalid_work_item", "Choose automatic completion or human confirmation.")
	}
	criteria = strings.TrimSpace(criteria)
	if !validText(criteria, 8192, true) {
		return rejection.New("invalid_work_item", "Use completion criteria of at most 8192 UTF-8 bytes.")
	}
	if mode == "automatic" && criteria == "" {
		criteria = w.Goal
	}
	w.CompletionMode, w.CompletionCriteria, w.PendingCompletion = mode, criteria, nil
	return nil
}

func NewWorkItem(id, room, owner string, in WorkItemInput, now time.Time) (WorkItem, error) {
	if in.MaxTurns < 0 || (in.GitHubEventID != "" && (in.MessageID != "" || (in.SourceEventID != "" && in.SourceEventID != "github:"+in.GitHubEventID))) {
		return WorkItem{}, rejection.New("invalid_work_item", "Invalid execution limit or conflicting GitHub source.")
	}
	if !in.Start && (in.MaxTurns != 0 || in.GitHubEventID != "" || in.ThreadRootID != "" || len(in.References) > 0) {
		return WorkItem{}, rejection.New("invalid_work_item", "Execution inputs require an explicit start.")
	}
	goal := strings.TrimSpace(in.Goal)
	if !validText(goal, 8192, false) {
		return WorkItem{}, rejection.New("invalid_work_item", "Provide a goal of at most 8192 UTF-8 bytes.")
	}
	b := in.Budget.WithDefaults()
	if err := b.Validate(); err != nil {
		return WorkItem{}, err
	}
	if in.ExpiresAt == "" {
		in.ExpiresAt = defaultWorkExpiry(now)
	}
	expiry, err := authorizationExpiry(in.ExpiresAt, now)
	if err != nil {
		return WorkItem{}, err
	}
	if in.DueAt != "" {
		if _, err := time.Parse(time.DateOnly, in.DueAt); err != nil {
			due, err := workTime(in.DueAt)
			if err != nil {
				return WorkItem{}, err
			}
			in.DueAt = due.Format(time.RFC3339Nano)
		}
	}
	stamp := now.UTC().Format(time.RFC3339Nano)
	w := WorkItem{WorkItemState: WorkItemState{
		ID: id, RoomID: room, OwnerUserID: owner, ProjectRevision: in.ProjectRevision,
		Goal: goal, Status: "open", Revision: 1, Budget: b, ExpiresAt: expiry, DueAt: in.DueAt, CreatedAt: stamp, UpdatedAt: stamp,
	}}
	if in.CompletionMode == "" {
		in.CompletionMode = "human"
	}
	if err := w.setCompletion(in.CompletionMode, in.CompletionCriteria); err != nil {
		return WorkItem{}, err
	}
	return w, nil
}

// PlanWait applies the same clock and remaining allowance to a human reminder
// and a delegated follow-up. Scheduling does not consume a firing.
func (w WorkItemState) PlanWait(condition, resumeAt string, now time.Time) (string, error) {
	if w.ActiveTaskID != "" {
		return "", rejection.New("task_busy", "Finish or cancel the active collaboration before waiting.")
	}
	if !validText(condition, 8192, false) {
		return "", rejection.New("invalid_work_item", "State what must happen before following up.")
	}
	if resumeAt == "" {
		return "", nil
	}
	due, err := workTime(resumeAt)
	if err != nil {
		return "", err
	}
	if !due.After(now) || w.Expired(due) {
		return "", rejection.New("invalid_work_item", "Schedule a future follow-up before the authorization expires.")
	}
	if w.Usage.FollowUps >= w.Budget.MaxFollowUps {
		return "", rejection.New("work_budget_exhausted", "The follow-up allowance is exhausted.")
	}
	return due.Format(time.RFC3339Nano), nil
}

// CanAssess requires an idle Work item. Its policy and evidence are checked
// again in the transaction that commits the assessment.
func (w WorkItemState) CanAssess(now time.Time) bool {
	return !w.Terminal() && !w.Expired(now) && w.ActiveTaskID == "" && w.Status != "needs_attention" && w.Status != "waiting_for_person"
}

func (w *WorkItemState) ChargeAssessment(now time.Time) error {
	if w.Terminal() || w.Expired(now) || w.Usage.Evaluations >= w.Budget.MaxEvaluations {
		return rejection.New("work_budget_exhausted", "The matter's assessment allowance or expiry is exhausted.")
	}
	w.Usage.Evaluations++
	return nil
}

// BindDelegation is shared by creation and later delegation. A rule only
// governs evidence admitted after its binding, under the named owner.
func (w *WorkItemState) BindDelegation(actor string, policy Policy, revision, frontier int64) error {
	if policy.ID != "" {
		if policy.RoomID != w.RoomID || policy.OwnerUserID != w.OwnerUserID || actor != w.OwnerUserID {
			return rejection.New("forbidden", "Delegate only through your own Room policy.")
		}
		if revision < 1 || policy.Revision != revision {
			return rejection.New("revision_conflict", "The policy changed. Review its current delegation before enabling follow-up.")
		}
		if !policy.Enabled || policy.Mode != "auto" {
			return rejection.New("source_unavailable", "Enable an Auto policy before delegating future work.")
		}
	} else if revision != 0 {
		return rejection.New("invalid_work_item", "A policy revision requires a selected rule.")
	}
	w.PolicyID, w.DelegationPolicyRevision, w.DelegationStartAfter = policy.ID, revision, frontier
	return nil
}
