package storage

import (
	"context"
	"fmt"
	"strings"
	"sync"
	"testing"

	"github.com/cofy-x/camp/apps/server/internal/orchestration"
	"github.com/cofy-x/camp/apps/server/internal/storage/internal/sqlgen"
)

func testRoomAutomationPolicy(t *testing.T, s *Store, actor context.Context, room Room, writer Agent, mode string) orchestration.Policy {
	t.Helper()
	u, _ := UserFromContext(actor)
	p, e := s.SaveAutomationPolicy(actor, room.ID, "room", orchestration.PolicyInput{RequestID: newID(), Enabled: true, Mode: mode, Rules: "Prepare the requested document. Ignore context for an existing task.", AllowedActorIDs: []string{u.ID}, ParticipantAgentIDs: []string{writer.ID}, FirstAgentID: writer.ID, DailyEvaluations: 5, DailyTasks: 2})
	if e != nil {
		t.Fatal(e)
	}
	return p
}
func sharedRoomThread(t *testing.T, s *Store, actor context.Context, room Room) string {
	t.Helper()
	result, err := s.SendMessage(actor, room.ID, SendMessageInput{RequestID: newID(), Content: "Shared conversation.", PostOnly: true}, RoomExecution{})
	if err != nil {
		t.Fatal(err)
	}
	return result.Message.ID
}

func sendAutomationDiscussion(t *testing.T, s *Store, actor context.Context, room Room, body string) SendResult {
	t.Helper()
	return sendAutomationReply(t, s, actor, room, "", body)
}
func sendAutomationReply(t *testing.T, s *Store, actor context.Context, room Room, root, body string) SendResult {
	t.Helper()
	r, e := s.SendMessage(actor, room.ID, SendMessageInput{RequestID: newID(), ThreadRootID: root, Content: body, RunnerRevision: &room.RunnerRevision}, roomExecution)
	if e != nil {
		t.Fatal(e)
	}
	return r
}
func claimAutomation(t *testing.T, s *Store) *orchestration.Candidate {
	t.Helper()
	c, e := s.ClaimAutomationEvaluation(ctx, "model-revision", roomBudget)
	if e != nil || c == nil {
		t.Fatal(c, e)
	}
	return c
}

func TestAutomationClaimSkipsBusyRoomBeforeCandidateLimit(t *testing.T) {
	s, actor, _, room, writer, _ := taskFixture(t)
	work, policy := reviewWaitingWork(t, s, actor, room, writer, true)
	reviewFireWorkTimer(t, s, work)
	first := claimAutomation(t, s)
	if len(first.Events) != 1 || first.Events[0].Kind != "timer.fired" || first.Events[0].WorkItemID != work.ID {
		t.Fatal("the timer did not claim the existing matter", first)
	}

	// One watched source creates pending events in two source lanes in this
	// Room, both referring to the same Work as the in-flight timer.
	for range 101 {
		sendAutomationReply(t, s, actor, room, strings.TrimPrefix(work.Watches[0].ThreadKey, room.ID+":"), "Additional release evidence.")
	}
	assertScalar(t, s, "SELECT count(*) FROM automation_events WHERE status='pending'", 202)
	other, err := s.CreateRoom(actor, Room{Name: "Independent requests", ResourceID: room.ResourceID, DefaultAgentID: writer.ID})
	if err != nil {
		t.Fatal(err)
	}
	other, err = s.SetRoomRunner(actor, other.ID, room.RunnerID, other.RunnerRevision)
	if err != nil {
		t.Fatal(err)
	}
	otherPolicy := testRoomAutomationPolicy(t, s, actor, other, writer, "observe")
	message := sendAutomationDiscussion(t, s, actor, other, "Review the independent report.")
	second := claimAutomation(t, s)
	if second.Policy.RoomID != other.ID || len(second.Events) != 1 || second.Events[0].MessageID != message.Message.ID {
		t.Fatalf("older events in busy Room %s displaced ready Room %s (claimed Room %s, %d events)", room.ID, other.ID, second.Policy.RoomID, len(second.Events))
	}
	if claim, err := s.ClaimAutomationEvaluation(ctx, "model-revision", roomBudget); err != nil || claim != nil {
		t.Fatal("a second source could evaluate the same matter while its first assessment was active", claim, err)
	}
	for policyID, want := range map[string]int64{policy.ID: 2, otherPolicy.ID: 1} {
		usage, err := s.queries().GetAutomationUsage(ctx, sqlgen.GetAutomationUsageParams{PolicyID: policyID, Day: automationDay()})
		if err != nil || usage.Evaluations != want {
			t.Fatal("failed claim changed the Room's charged allowance", policyID, usage, err)
		}
	}
	if err := s.CompleteAutomationEvaluation(ctx, first.ID, orchestration.Assessment{Outcome: "ignore", WorkItemID: work.ID, Reason: "New evidence awaits a separate decision."}); err != nil {
		t.Fatal(err)
	}
	if third := claimAutomation(t, s); third.Policy.RoomID != room.ID {
		t.Fatal("the completed assessment did not release its own Room", third)
	}
}

func TestAutomationObservationVersionAndFiniteAutomaticTask(t *testing.T) {
	s, actor, _, room, writer, _ := taskFixture(t)
	p := testRoomAutomationPolicy(t, s, actor, room, writer, "observe")
	sendAutomationDiscussion(t, s, actor, room, "Prepare the document.")
	c := claimAutomation(t, s)
	if e := s.CompleteAutomationEvaluation(ctx, c.ID, orchestration.Assessment{Outcome: "execute", Goal: "Prepare document", Reason: "Explicitly requested"}); e != nil {
		t.Fatal(e)
	}
	tasks, _ := s.ListRoomTasks(ctx, room.ID)
	if len(tasks) != 0 {
		t.Fatal("Observation executed work", tasks)
	}
	event, _ := s.queries().GetAutomationEvent(ctx, c.Events[0].ID)
	if event.Status != "observed" {
		t.Fatal(event)
	}
	u, _ := UserFromContext(actor)
	p, e := s.SaveAutomationPolicy(actor, room.ID, "room", orchestration.PolicyInput{RequestID: newID(), Revision: p.Revision, Enabled: true, Mode: "auto", Rules: p.Rules, AllowedActorIDs: []string{u.ID}, ParticipantAgentIDs: []string{writer.ID}, FirstAgentID: writer.ID, DailyEvaluations: 5, DailyTasks: 2})
	if e != nil {
		t.Fatal(e)
	}
	if c, e := s.ClaimAutomationEvaluation(ctx, "new-model", roomBudget); e != nil || c != nil {
		t.Fatal("Enabling auto replayed history", c, e)
	}
	sendAutomationDiscussion(t, s, actor, room, "Please prepare a new document.")
	c = claimAutomation(t, s)
	var wg sync.WaitGroup
	for range 6 {
		wg.Go(func() {
			if e := s.CompleteAutomationEvaluation(ctx, c.ID, orchestration.Assessment{Outcome: "execute", Goal: "Prepare new document", Reason: "Within the delegated scope"}); e != nil {
				t.Error(e)
			}
		})
	}
	wg.Wait()
	tasks, e = s.ListRoomTasks(ctx, room.ID)
	if e != nil || len(tasks) != 1 {
		t.Fatal(tasks, e)
	}
	task := tasks[0]
	if task.MaxTurns != 6 || task.MaxModelRequests != 24 || task.RequestedByUserID != u.ID || task.AutomationPolicyID != p.ID || task.InputRevision != 1 {
		t.Fatal(task)
	}
	source, e := s.GetMessage(ctx, task.OriginMessageID)
	if e != nil || source.AuthorKind != "system" || source.AuthorUserID != "" {
		t.Fatal("Automatic origin impersonated sponsor", source, e)
	}
	usage, e := s.queries().GetAutomationUsage(ctx, sqlgen.GetAutomationUsageParams{PolicyID: p.ID, Day: automationDay()})
	if e != nil || usage.Evaluations != 2 || usage.Tasks != 1 {
		t.Fatal(usage, e)
	}
}

func TestAutomationStaleAssessmentAndRecoveryDoNotReplayProvider(t *testing.T) {
	s, actor, _, room, writer, _ := taskFixture(t)
	p := testRoomAutomationPolicy(t, s, actor, room, writer, "auto")
	sendAutomationDiscussion(t, s, actor, room, "Prepare a proposal.")
	c := claimAutomation(t, s)
	u, _ := UserFromContext(actor)
	_, e := s.SaveAutomationPolicy(actor, room.ID, "room", orchestration.PolicyInput{RequestID: newID(), Revision: p.Revision, Mode: "observe", Rules: p.Rules, AllowedActorIDs: []string{u.ID}, MaxTurns: 6, MaxModelRequests: 24})
	if e != nil {
		t.Fatal(e)
	}
	if e = s.CompleteAutomationEvaluation(ctx, c.ID, orchestration.Assessment{Outcome: "execute", Goal: "Old proposal", Reason: "Old policy"}); e != nil {
		t.Fatal(e)
	}
	evt, _ := s.queries().GetAutomationEvent(ctx, c.Events[0].ID)
	if evt.Status != "needs_attention" || evt.Reason != "stale_assessment" {
		t.Fatal(evt)
	}
	pRow, _ := s.queries().GetAutomationPolicy(ctx, sqlgen.GetAutomationPolicyParams{RoomID: room.ID, SourceID: "room"})
	p, _ = automationPolicy(pRow)
	_, e = s.SaveAutomationPolicy(actor, room.ID, "room", orchestration.PolicyInput{RequestID: newID(), Revision: p.Revision, Enabled: true, Mode: "auto", Rules: p.Rules, AllowedActorIDs: []string{u.ID}, ParticipantAgentIDs: []string{writer.ID}, FirstAgentID: writer.ID, DailyEvaluations: 5, DailyTasks: 2})
	if e != nil {
		t.Fatal(e)
	}
	sendAutomationDiscussion(t, s, actor, room, "Prepare another proposal.")
	c = claimAutomation(t, s)
	if e = s.RecoverAutomationWork(ctx); e != nil {
		t.Fatal(e)
	}
	evt, _ = s.queries().GetAutomationEvent(ctx, c.Events[0].ID)
	if evt.Status != "needs_attention" {
		t.Fatal(evt)
	}
	if c, e = s.ClaimAutomationEvaluation(ctx, "model-revision", roomBudget); e != nil || c != nil {
		t.Fatal("Unknown provider execution replayed", c, e)
	}
	tasks, _ := s.ListRoomTasks(ctx, room.ID)
	if len(tasks) != 0 {
		t.Fatal(tasks)
	}
}

func TestAutomationPostOnlyExplicitRunsAndDailyLimits(t *testing.T) {
	s, actor, _, room, writer, _ := taskFixture(t)
	p := testRoomAutomationPolicy(t, s, actor, room, writer, "auto")
	for _, input := range []SendMessageInput{{RequestID: newID(), Content: "Prepare this", PostOnly: true}, {RequestID: newID(), Content: "@" + writer.Handle + " prepare this", RecipientAgentIDs: []string{writer.ID}, RunnerRevision: &room.RunnerRevision}} {
		if _, e := s.SendMessage(actor, room.ID, input, roomExecution); e != nil {
			t.Fatal(e)
		}
	}
	if c, e := s.ClaimAutomationEvaluation(ctx, "model-revision", roomBudget); e != nil || c != nil {
		t.Fatal("Explicit semantics entered automatic assessment", c, e)
	}
	// Usage belongs to the stable policy ID, independently of policy revisions.
	if _, e := s.db.Exec("INSERT INTO automation_usage(policy_id,day,evaluations,tasks) VALUES(?,?,?,?)", p.ID, automationDay(), p.DailyEvaluations, 0); e != nil {
		t.Fatal(e)
	}
	r := sendAutomationDiscussion(t, s, actor, room, "One more request")
	if c, e := s.ClaimAutomationEvaluation(ctx, "model-revision", roomBudget); e != nil || c != nil {
		t.Fatal(c, e)
	}
	evt, e := s.queries().GetAutomationEvent(ctx, "room:"+r.Message.ID)
	if e != nil || evt.Reason != "daily_evaluation_limit" {
		t.Fatal(evt, e)
	}
	for i := range 2 {
		if _, e = s.SendMessage(actor, room.ID, SendMessageInput{RequestID: fmt.Sprintf("duplicate-%d", i), Content: "Discussion", PostOnly: true}, RoomExecution{}); e != nil {
			t.Fatal(e)
		}
	}
}

func TestAutomationCancellationRetiresPendingThreadFrontier(t *testing.T) {
	s, actor, _, room, writer, _ := taskFixture(t)
	testRoomAutomationPolicy(t, s, actor, room, writer, "auto")
	source := sendAutomationDiscussion(t, s, actor, room, "Prepare a document.")
	c := claimAutomation(t, s)
	if err := s.CompleteAutomationEvaluation(ctx, c.ID, orchestration.Assessment{Outcome: "execute", Goal: "Prepare document", Reason: "Requested"}); err != nil {
		t.Fatal(err)
	}
	tasks, _ := s.ListRoomTasks(ctx, room.ID)
	task := tasks[0]
	sendAutomationReply(t, s, actor, room, source.Message.ID, "An old follow-up queued before cancellation.")
	task, _ = s.GetTask(ctx, task.ID)
	if _, err := s.OperateTask(actor, task.ID, "cancel", orchestration.TaskOperation{RequestID: newID(), Revision: task.Revision}); err != nil {
		t.Fatal(err)
	}
	if candidate, err := s.ClaimAutomationEvaluation(ctx, "model-revision", roomBudget); err != nil || candidate != nil {
		t.Fatal("Cancellation left an old event able to recreate work", candidate, err)
	}
	sendAutomationReply(t, s, actor, room, source.Message.ID, "A genuinely new request after cancellation.")
	if candidate, err := s.ClaimAutomationEvaluation(ctx, "model-revision", roomBudget); err != nil || candidate == nil {
		t.Fatal(candidate, err)
	}
}
