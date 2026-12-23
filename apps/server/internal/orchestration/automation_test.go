package orchestration

import (
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/cofy-x/camp/apps/server/internal/rejection"
)

func automationFixture() (Candidate, AssessmentFacts) {
	p := Policy{ID: "policy", RoomID: "room-1", SourceID: "github", OwnerUserID: "owner", Revision: 3, Enabled: true, Mode: "auto", AllowedActorIDs: []string{"allowed"}, AllowAnswers: true, DailyTasks: 1, StartAfter: 2}
	e := SourceEvent{ID: "original", ActorKind: "user", ActorID: "allowed", RoomID: p.RoomID, SourceID: p.SourceID, Seq: 3, Kind: "issue_comment.created", ExternalEventID: "observation"}
	c := Candidate{ID: "evaluation", Policy: p, Events: []SourceEvent{e}, TaskFrontier: "frozen", WorkItems: []WorkItemSummary{{ID: "matter"}}}
	f := AssessmentFacts{Policy: p, TaskFrontier: c.TaskFrontier, Authorized: true, Events: map[string]EventClaim{
		e.ID: {EvaluationID: c.ID, Status: "evaluating", ExternalStatus: "pending"},
	}}
	return c, f
}

func TestAutomationPolicyUpdatesOnlyEditableFields(t *testing.T) {
	c, _ := automationFixture()
	p := c.Policy
	p.CredentialRef = "private-file-id"
	input := PolicyInput{Revision: p.Revision, Mode: "auto", Enabled: true, AllowedActorIDs: []string{"sender"}, ParticipantAgentIDs: []string{"agent"}, FirstAgentID: "agent", Rules: "  Prepare a document. ", DailyTasks: 1, DailyEvaluations: 1}
	normalized := input.Normalized()
	updated, err := normalized.Update(p, "admin")
	if err != nil {
		t.Fatal(err)
	}
	input.ParticipantAgentIDs[0] = "changed"
	if updated.ID != p.ID || updated.CredentialRef != p.CredentialRef || updated.Revision != 4 || updated.OwnerUserID != "admin" || updated.Rules != "Prepare a document." || updated.MaxTurns != 6 || updated.MaxModelRequests != 24 || !updated.HasValidParticipants() {
		t.Fatal(updated)
	}
	if _, err = normalized.Update(updated, "admin"); err == nil {
		t.Fatal("A stale edit overwrote a newer rule")
	}
}

func TestAutomationIntakeTreatsAnswerAsCommandOrOriginal(t *testing.T) {
	c, _ := automationFixture()
	e, p := c.Events[0], c.Policy
	e.Content = "/camp answer q1 Yes."
	if plan := PlanAutomationIntake(e, true, p); plan.Route != AnswerTaskQuestion {
		t.Fatal(plan)
	}
	for _, mutate := range []func(*SourceEvent, *Policy){
		func(e *SourceEvent, _ *Policy) { e.ActorKind = "bot" },
		func(e *SourceEvent, _ *Policy) { e.Content = "/camp answer q1" },
		func(e *SourceEvent, _ *Policy) { e.Content = "/camp answer q1 " + strings.Repeat("x", TaskTextLimit+1) },
		func(e *SourceEvent, _ *Policy) { e.ActorID = "someone-else" },
		func(e *SourceEvent, _ *Policy) { e.Kind = "issue_comment.edited" },
		func(e *SourceEvent, p *Policy) { e.Seq = p.StartAfter },
		func(_ *SourceEvent, p *Policy) { p.Mode = "observe" },
		func(_ *SourceEvent, p *Policy) { p.AllowAnswers = false },
	} {
		event, policy := e, p
		mutate(&event, &policy)
		if plan := PlanAutomationIntake(event, true, policy); plan.Route != RetainOriginal || plan.Reason != "answer_unavailable" {
			t.Fatal("An unavailable command became general context", plan)
		}
	}
	e.Content = "Discussion"
	if plan := PlanAutomationIntake(e, true, p); plan.Route != DeliverContext || plan.Status != "pending" {
		t.Fatal(plan)
	}
	e.ActorID = "someone-else"
	if plan := PlanAutomationIntake(e, true, p); plan.Route != DeliverContext || plan.Status != "context" {
		t.Fatal(plan)
	}
	e.SourceID, e.Reason = "room", "explicit_run"
	if plan := PlanAutomationIntake(e, true, p); plan.Route != DeliverContext || plan.Status != "accepted" {
		t.Fatal(plan)
	}
	e.Reason = "post_only"
	if plan := PlanAutomationIntake(e, false, p); plan.Route != RetainOriginal || plan.Status != "ignored" {
		t.Fatal(plan)
	}
}

func TestAutomationAssessmentFencesAndRoutes(t *testing.T) {
	a := Assessment{Outcome: "execute", Goal: "Prepare the document", CompletionCriteria: "A report is published", Reason: "A permitted request"}
	for _, test := range []struct {
		name           string
		change         func(*Candidate, *AssessmentFacts, *Assessment)
		status, reason string
	}{
		{"withdrawn authority", func(_ *Candidate, f *AssessmentFacts, _ *Assessment) { f.Authorized = false }, "needs_attention", "stale_assessment"},
		{"policy revision", func(_ *Candidate, f *AssessmentFacts, _ *Assessment) { f.Policy.Revision++ }, "needs_attention", "stale_assessment"},
		{"routing frontier", func(_ *Candidate, f *AssessmentFacts, _ *Assessment) { f.TaskFrontier = "changed" }, "needs_attention", "stale_assessment"},
		{"work frontier", func(_ *Candidate, f *AssessmentFacts, _ *Assessment) { f.WorkChanged = true }, "needs_attention", "stale_assessment"},
		{"manual external decision", func(c *Candidate, f *AssessmentFacts, _ *Assessment) {
			f.Events["original"] = EventClaim{EvaluationID: c.ID, Status: "evaluating", ExternalStatus: "accepted"}
		}, "needs_attention", "stale_assessment"},
		{"superseded timer", func(c *Candidate, f *AssessmentFacts, _ *Assessment) {
			f.WorkChanged = true
			f.Events["original"] = EventClaim{EvaluationID: c.ID, Status: "context", Reason: "follow_up_replaced"}
		}, "superseded", a.Reason},
		{"observation", func(c *Candidate, f *AssessmentFacts, _ *Assessment) {
			c.Policy.Mode = "observe"
			f.Policy.Mode = "observe"
		}, "observed", a.Reason},
		{"daily limit", func(_ *Candidate, f *AssessmentFacts, _ *Assessment) { f.TasksToday = 1 }, "needs_attention", "daily_task_limit"},
		{"foreign target", func(_ *Candidate, _ *AssessmentFacts, a *Assessment) { a.WorkItemID = "other" }, "needs_attention", "invalid_work_item"},
		{"unsupported intent", func(_ *Candidate, _ *AssessmentFacts, a *Assessment) { a.Outcome = "dispatch" }, "needs_attention", "invalid_assessment"},
		{"ignore without target", func(_ *Candidate, _ *AssessmentFacts, a *Assessment) {
			*a = Assessment{Outcome: "ignore", Reason: "Context only"}
		}, "ignored", "Context only"},
	} {
		t.Run(test.name, func(t *testing.T) {
			c, f := automationFixture()
			proposal := a
			test.change(&c, &f, &proposal)
			if p := PlanAssessment(c, proposal, f); p.Action != "" || p.Status != test.status || p.Reason != test.reason {
				t.Fatal(p)
			}
		})
	}
	c, f := automationFixture()
	plan := PlanAssessment(c, a, f)
	if plan.Action != ExecuteWork || plan.Status != "accepted" || plan.NewWorkInput(c).CompletionMode != "human" {
		t.Fatal("A proposal must never grant automatic completion", plan)
	}
}

func TestAutomationTargetedWorkAccountingAndJudgment(t *testing.T) {
	c, f := automationFixture()
	now := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	w := WorkItem{WorkItemState: WorkItemState{ID: "matter", RoomID: c.Policy.RoomID, OwnerUserID: c.Policy.OwnerUserID, PolicyID: c.Policy.ID, Status: "open", Goal: "Original goal", Budget: WorkBudget{}.WithDefaults(), ExpiresAt: now.Add(time.Hour).Format(time.RFC3339)}}
	a := Assessment{Outcome: "wait", WorkItemID: w.ID, Reason: "Await release notes", WaitCondition: "Release notes arrive", ResumeAt: now.Add(time.Minute).Format(time.RFC3339)}
	plan := PlanAssessment(c, a, f)
	work, err := plan.PlanWork(c, w, now)
	if err != nil || work.Item.Status != "waiting" || work.Item.Usage.Evaluations != 1 || w.Status != "open" || w.Usage.Evaluations != 0 || work.DueAt != a.ResumeAt || !slices.Equal(work.Decision.EvidenceIDs, []string{"original"}) {
		t.Fatal(work, err)
	}
	c.Events[0].WorkItemID = w.ID
	c.WorkItems = append(c.WorkItems, WorkItemSummary{ID: "other"})
	a.WorkItemID = "other"
	if p := PlanAssessment(c, a, f); p.Action != "" || p.Reason != "invalid_work_item" {
		t.Fatal("A targeted fact was redirected", p)
	}
	w.Usage.Evaluations = w.Budget.MaxEvaluations
	plan = PlanAssessment(c, Assessment{Outcome: "ignore", Reason: "No new work"}, f)
	work, err = plan.PlanWork(c, w, now)
	if err != nil || plan.TargetID != w.ID || work.Item.Usage != w.Usage || work.Item.Status != w.Status || work.Proposal.WorkItemID != w.ID {
		t.Fatal("A targeted event charged twice or closed the matter", work, err)
	}
	w.RequestJudgment("Choose the audience.")
	_, err = plan.PlanWork(c, w, now)
	var rejected *rejection.Error
	if !errors.As(err, &rejected) || rejected.Code != "invalid_work_item" || w.Question != "Choose the audience." {
		t.Fatal("A pending human judgment lost authority", w, err)
	}
}

func TestAutomationAssessmentEnvelopePreservesOriginals(t *testing.T) {
	c, _ := automationFixture()
	c.Events[0].Content = strings.Repeat("<", AssessmentContextBytes)
	c.WorkItems[0].Goal = "Original"
	envelope, err := FreezeAssessment(c, false)
	var saved Candidate
	if err != nil || envelope.BlockedReason != "assessment_context_limit" || json.Unmarshal(envelope.JSON, &saved) != nil || !saved.ContextLimited || saved.Events[0].Content != "" || len(c.Events[0].Content) != AssessmentContextBytes || c.WorkItems[0].Goal != "Original" {
		t.Fatal(envelope.BlockedReason, err)
	}
	c.Policy.Rules = c.Events[0].Content
	envelope, err = FreezeAssessment(c, false)
	if err != nil || envelope.BlockedReason != "assessment_reference_limit" || len(envelope.JSON) != 0 {
		t.Fatal("Oversized reference metadata produced an assessment", err)
	}
}
