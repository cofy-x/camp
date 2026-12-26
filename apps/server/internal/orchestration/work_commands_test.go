package orchestration

import (
	"errors"
	"testing"
	"time"

	"github.com/cofy-x/camp/apps/server/internal/rejection"
)

func commandFixture(t *testing.T) (WorkItem, time.Time) {
	t.Helper()
	now := time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)
	w, err := NewWorkItem("work", "room", "owner", WorkItemInput{
		Goal: "Publish the release notes", CompletionCriteria: "The reviewer accepted the notes.", DueAt: "2025-12-31",
	}, now)
	if err != nil {
		t.Fatal(err)
	}
	return w, now
}

func TestWorkDelegationDoesNotInferCompletion(t *testing.T) {
	w, now := commandFixture(t)
	if w.CompletionMode != "human" || w.Expired(now) || !w.Expired(now.Add(30*24*time.Hour)) {
		t.Fatal(w.WorkItemState)
	}
	p := Policy{ID: "rule", Revision: 4, OwnerUserID: w.OwnerUserID, RoomID: w.RoomID, Mode: "auto", Enabled: true}
	for _, tc := range []struct {
		actor, mode string
		revision    int64
		enabled     bool
	}{
		{"owner", "observe", 4, true}, {"owner", "auto", 3, true}, {"owner", "auto", 0, true}, {"other", "auto", 4, true}, {"owner", "auto", 4, false},
	} {
		proposed := p
		proposed.Mode, proposed.Enabled = tc.mode, tc.enabled
		if err := w.BindDelegation(tc.actor, proposed, tc.revision, 9); err == nil || w.PolicyID != "" || w.DelegationStartAfter != 0 {
			t.Fatal("invalid delegation changed the work", tc, w.WorkItemState, err)
		}
	}
	if err := w.BindDelegation("owner", p, 4, 9); err != nil || w.PolicyID != p.ID || w.DelegationStartAfter != 9 || w.CompletionMode != "human" {
		t.Fatal("the delegation changed completion authority", w, err)
	}
}

func TestSessionProposalSeparatesRuleLimitsFromRemainingWork(t *testing.T) {
	w, now := commandFixture(t)
	p := Policy{
		ID: "rule", OwnerUserID: w.OwnerUserID, RoomID: w.RoomID,
		ParticipantAgentIDs: []string{"writer", "reviewer"}, FirstAgentID: "reviewer",
		MaxTurns: 4, MaxModelRequests: 12, ItemBudget: WorkBudget{}.WithDefaults(),
	}
	p.ItemBudget.MaxModelRequests = 8
	project := &ProjectSettings{Enabled: true, FirstAgentID: "personal", ParticipantAgentIDs: []string{"personal"}}
	proposal := ProposedWork(now, project, p, "default")
	w.PolicyID, w.Budget = p.ID, proposal.Budget
	session, limits, err := w.PlanSession(SessionInput{}, p)
	if err != nil || proposal.FirstAgentID != "reviewer" || proposal.FirstAgentID != session.FirstAgentID || proposal.Execution != limits || limits.MaxModelRequests != 12 {
		t.Fatal(proposal, session, limits, err)
	}
	w.Usage.ReservedModelRequests = 3
	grant, err := w.TaskAllowance(limits.MaxTurns, limits.MaxModelRequests, now)
	if err != nil || grant.MaxModelRequests != 5 || grant.MaxTurns != 4 {
		t.Fatal("per-session limits bypassed the Work balance", grant, err)
	}
}

func TestWorkGrantsAreBoundedAcrossTasksAndStop(t *testing.T) {
	w, now := commandFixture(t)
	w.Budget.MaxModelRequests = 7
	if err := w.ReserveTask("task", 3, 8, now); err == nil || w.ActiveTaskID != "" || w.Usage != (WorkUsage{}) {
		t.Fatal("accepted a task larger than the reservation", w, err)
	}
	if err := w.ReserveTask("task", 3, 4, now); err != nil {
		t.Fatal(err)
	}
	if w.ExtendTask("task", -1, now) == nil || w.ExtendTask("other", 1, now) == nil || w.ChargeTaskRequest("other", now) == nil {
		t.Fatal("invalid reservation change")
	}
	if err := w.ExtendTask("task", 1, now); err != nil {
		t.Fatal(err)
	}
	if err := w.ChargeTaskRequest("task", now); err != nil {
		t.Fatal(err)
	}
	less := w.Budget
	less.MaxModelRequests = 4
	if _, err := w.PlanOperation("owner", WorkItemOperation{Revision: w.Revision, Kind: "authorize", Budget: &less}, now); err == nil {
		t.Fatal("a smaller authorization discarded outstanding reservations")
	}
	change, err := w.PlanOperation("owner", WorkItemOperation{Revision: w.Revision, Kind: "stop"}, now)
	if err != nil || change.Item.Status != "stopping" || !change.Item.Terminal() || w.Terminal() {
		t.Fatal(change, err)
	}
	stopped := change.Item
	if stopped.ChargeTaskRequest("task", now) == nil || stopped.ChargeAction(now) == nil || stopped.ChargeAssessment(now) == nil {
		t.Fatal("revocation must precede task cleanup")
	}
	if unused, err := stopped.ReleaseTask(5, 1); err != nil || unused != 4 || stopped.Usage.ReservedModelRequests != 1 {
		t.Fatal("cleanup lost charged usage", unused, err)
	}
	if _, err := stopped.ReleaseTask(5, 1); err == nil || stopped.Usage.ReservedModelRequests != 1 {
		t.Fatal("released capacity twice")
	}
	if _, err := w.ReleaseTask(5, 1); err != nil {
		t.Fatal(err)
	}
	w.SettleTask("task", "", TaskState{Status: "completed"}, now)
	grant, err := w.TaskAllowance(12, 96, now)
	if err != nil || grant.MaxModelRequests != 6 || w.Usage.Tasks != 1 {
		t.Fatal(w, grant, err)
	}
}

func TestWorkAnswerSelectsExactlyOneExecutionPath(t *testing.T) {
	w, now := commandFixture(t)
	w.RequestJudgment("Continue?")
	answer := WorkItemOperation{Kind: "answer_continue", Revision: w.Revision, Content: "Yes"}
	change, err := w.PlanOperation("owner", answer, now)
	if err != nil || change.Decision.TaskID != "" || change.Item.Status != "open" || !answer.RequiresNewTask() {
		t.Fatal(change, err)
	}
	withoutPrompt := w
	withoutPrompt.Question = ""
	if _, err := withoutPrompt.PlanOperation("owner", answer, now); err == nil {
		t.Fatal("an absent question started a new session")
	}
	answer.QuestionID = "question.7"
	var r *rejection.Error
	if _, err := w.PlanOperation("owner", answer, now); !errors.As(err, &r) || r.Code != "question_answered" {
		t.Fatal("stale task answer became a work decision", err)
	}
	w.ActiveTaskID, w.Status = "task", "running"
	if _, err := w.PlanOperation("owner", answer, now); err == nil {
		t.Fatal("answer-and-start reused an active grant")
	}
	answer.Kind = "answer"
	change, err = w.PlanOperation("owner", answer, now)
	if err != nil || change.Decision.TaskID != w.ActiveTaskID || change.Item.Status != "running" || answer.RequiresNewTask() {
		t.Fatal("answering an active task requested a new grant", change, err)
	}
	w.GitHubDelivery = &GitHubDelivery{Reconcile: true}
	if _, err := w.PlanOperation("owner", answer, now); err == nil {
		t.Fatal("delivery reconciliation must take precedence over replies")
	}
}

func TestWorkWaitUsesExclusiveAuthorizationExpiry(t *testing.T) {
	w, now := commandFixture(t)
	for _, resume := range []string{now.Format(time.RFC3339Nano), w.ExpiresAt, "invalid"} {
		if _, err := w.PlanWait("check", resume, now); err == nil {
			t.Fatal(resume)
		}
	}
	change, err := w.PlanOperation("owner", WorkItemOperation{Kind: "wait", Revision: w.Revision, ResumeAt: "2026-01-02T00:00:00+08:00"}, now)
	if err != nil || change.TimerDue != "2026-01-01T16:00:00Z" || change.Item.Status != "waiting" || change.Item.Usage.FollowUps != 0 {
		t.Fatal(change, err)
	}
}
