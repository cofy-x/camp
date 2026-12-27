package storage

import (
	"path/filepath"
	"strings"
	"testing"

	"github.com/cofy-x/camp/apps/server/internal/orchestration"
)

func TestBlockedRoomPostHasOneDecisionWhileAnotherTaskRuns(t *testing.T) {
	t.Run("independent", func(t *testing.T) { blockedRoomPost(t, false) })
	t.Run("same thread", func(t *testing.T) { blockedRoomPost(t, true) })
}

func blockedRoomPost(t *testing.T, reply bool) {
	path := filepath.Join(t.TempDir(), "desktop.sqlite")
	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { s.Close() }()
	owner, member := teamUsers(t, s)
	runner, _ := enrollTestRunner(t, s, owner, "bench")
	room, writer := remoteTestRoom(t, s, owner, runner)
	policy := reviewPolicyInput(testRoomAutomationPolicy(t, s, owner, room, writer, "auto"))
	policy.DailyTasks = 1
	if _, err = s.SaveAutomationPolicy(owner, room.ID, "room", policy); err != nil {
		t.Fatal(err)
	}

	origin := sendAutomationDiscussion(t, s, owner, room, "STOCK: badges, need 36, have 13.")
	first := claimAutomation(t, s)
	if err = s.CompleteAutomationEvaluation(ctx, first.ID, orchestration.Assessment{Outcome: "execute", Goal: "Prepare the badge stock note.", Reason: "Stock was requested."}); err != nil {
		t.Fatal(err)
	}
	items, err := s.ListWorkItems(owner, WorkListOptions{RoomID: room.ID, View: "all"})
	if err != nil || len(items.Items) != 1 {
		t.Fatal(items, err)
	}
	parent, err := s.GetWorkItem(owner, items.Items[0].ID)
	if err != nil || parent.ActiveTaskID == "" {
		t.Fatal(parent, err)
	}
	root := ""
	if reply {
		root = origin.Message.ID
	}
	post := sendAutomationReply(t, s, owner, room, root, "STOCK: zip bags, need 12, have 5.")
	second := claimAutomation(t, s)
	task, err := s.GetTask(ctx, parent.ActiveTaskID)
	if err != nil || len(second.Events) != 1 || second.Events[0].ID != "room:"+post.Message.ID {
		t.Fatal(second, err)
	}
	before, err := s.GetWorkItem(owner, parent.ID)
	if err != nil {
		t.Fatal(err)
	}
	if reply {
		if task.InputRevision != 2 || len(second.WorkItems) != 1 || second.WorkItems[0].ID != parent.ID {
			t.Fatal("explicit reply did not reach the followed thread", task.InputRevision, len(second.WorkItems))
		}
	} else if task.InputRevision != 1 || len(second.WorkItems) != 0 || len(second.Tasks) != 0 || parent.Revision != before.Revision {
		t.Fatal("unrelated top-level post entered the live collaboration", task.InputRevision, len(second.WorkItems), len(second.Tasks))
	}
	for range 2 {
		if err = s.CompleteAutomationEvaluation(ctx, second.ID, orchestration.Assessment{Outcome: "execute", Goal: "Prepare the zip bag stock note.", Reason: "New request."}); err != nil {
			t.Fatal(err)
		}
	}
	event, err := s.GetAutomationEvent(owner, second.Events[0].ID)
	if err != nil || event.Reason != "daily_task_limit" || event.Status != "needs_attention" {
		t.Fatal(event, err)
	}
	page := attentionFor(t, s, owner)
	if page.Total != 1 || len(page.Items) != 1 || page.Items[0].Target.WorkItemID == before.ID {
		t.Fatal("blocked post needs exactly one independent decision", page)
	}
	decision := assertCurrentWorkRecovery(t, s, owner, page.Items[0].Target.WorkItemID, orchestration.WorkRecoveryDailyLimit)
	if decision.PolicyID != "" || decision.WorkRecovery.SourceID != "room" || len(decision.Watches) != 0 ||
		len(decision.Evidence) != 1 || decision.Evidence[0].EventID != event.ID ||
		len(decision.Decisions) != 1 || decision.Decisions[0].EvaluationID != second.ID || len(decision.Actions) != 1 {
		t.Fatal("lost the source, granted execution or duplicated the decision", decision)
	}
	if attentionFor(t, s, member).Total != 0 {
		t.Fatal("the blocked rule was assigned to someone else")
	}
	after, err := s.GetWorkItem(owner, before.ID)
	if err != nil || after.ActiveTaskID != before.ActiveTaskID || before.Revision != after.Revision || before.Usage != after.Usage {
		t.Fatal("review of the blocked post changed the active Work", after, err)
	}
	closed := decideTestWork(t, s, owner, decision, orchestration.WorkItemOperation{Kind: "complete"})
	if closed.Status != "completed" {
		t.Fatal(closed)
	}
	if err = s.Close(); err != nil {
		t.Fatal(err)
	}
	reopened, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	s = reopened
	if err = s.RecoverAutomationWork(ctx); err != nil {
		t.Fatal(err)
	}
	if page = attentionFor(t, s, owner); page.Total != 0 {
		t.Fatal("restart lost the acknowledgment", page)
	}
	assertScalar(t, s, "SELECT count(*) FROM work_items", 2)
	assertScalar(t, s, "SELECT sum(tasks) FROM automation_usage", 1)
	assertScalar(t, s, "SELECT count(*) FROM collaboration_tasks", 1)
	assertScalar(t, s, "SELECT count(*) FROM automation_deliveries", 0)
}

func TestBlockedRoomPostReusesOneIdleDecisionOrCreatesOne(t *testing.T) {
	for _, kind := range []string{"none", "idle", "intake"} {
		t.Run(kind, func(t *testing.T) {
			s, owner, _, room, writer, _ := taskFixture(t)
			var policy orchestration.Policy
			var idle orchestration.WorkItem
			if kind == "idle" {
				idle, policy = reviewWaitingWork(t, s, owner, room, writer, false)
			} else {
				policy = testRoomAutomationPolicy(t, s, owner, room, writer, "auto")
			}
			evaluations := 1
			if kind == "intake" {
				evaluations = policy.DailyEvaluations
			}
			if _, err := s.db.Exec("INSERT OR REPLACE INTO automation_usage(policy_id,day,evaluations,tasks) VALUES(?,?,?,?)", policy.ID, automationDay(), evaluations, policy.DailyTasks); err != nil {
				t.Fatal(err)
			}
			root := ""
			if idle.ID != "" {
				root = strings.TrimPrefix(idle.Evidence[0].EventID, "room:")
			}
			sendAutomationReply(t, s, owner, room, root, "Prepare the updated stock note.")
			if kind == "intake" {
				if c, err := s.ClaimAutomationEvaluation(ctx, "model", roomBudget); err != nil || c != nil {
					t.Fatal(c, err)
				}
			} else {
				c := claimAutomation(t, s)
				if err := s.CompleteAutomationEvaluation(ctx, c.ID, orchestration.Assessment{Outcome: "execute", Goal: "Update the stock note.", Reason: "Requested."}); err != nil {
					t.Fatal(err)
				}
			}
			page := attentionFor(t, s, owner)
			if page.Total != 1 || len(page.Items) != 1 || (idle.ID != "" && page.Items[0].Target.WorkItemID != idle.ID) {
				t.Fatal(page)
			}
			w := assertCurrentWorkRecovery(t, s, owner, page.Items[0].Target.WorkItemID, orchestration.WorkRecoveryDailyLimit)
			if w.WorkRecovery.SourceID != "room" {
				t.Fatal("missing rule link", w.WorkRecovery)
			}
			assertScalar(t, s, "SELECT count(*) FROM work_items", 1)
			assertScalar(t, s, "SELECT count(*) FROM collaboration_tasks", 0)
		})
	}
}

func TestRoomStockRuleAdmitsOnlyMatchingStartsAndRetainsLastOutcome(t *testing.T) {
	s, actor, _, room, writer, _ := taskFixture(t)
	input := reviewPolicyInput(testRoomAutomationPolicy(t, s, actor, room, writer, "auto"))
	input.RoomPostPrefix = " STOCK: "
	policy, err := s.SaveAutomationPolicy(actor, room.ID, "room", input)
	if err != nil || policy.RoomPostPrefix != "STOCK:" {
		t.Fatal(policy.RoomPostPrefix, err)
	}
	seed := sendAutomationDiscussion(t, s, actor, room, "Please review STOCK: badges")
	sendAutomationReply(t, s, actor, room, seed.Message.ID, "STOCK: only a reply")
	sendAutomationDiscussion(t, s, actor, room, "stock: wrong case")
	if c, e := s.ClaimAutomationEvaluation(ctx, "model-revision", roomBudget); e != nil || c != nil {
		t.Fatal("an unrelated post spent a request", e)
	}
	request := sendAutomationDiscussion(t, s, actor, room, "STOCK: badges, 36 needed, 13 available")
	c := claimAutomation(t, s)
	if len(c.Events) != 1 || c.Events[0].ID != "room:"+request.Message.ID {
		t.Fatal(c.Events)
	}
	if err = s.CompleteAutomationEvaluation(ctx, c.ID, orchestration.Assessment{Outcome: "execute", Goal: "Update restock.md.", Reason: "A valid count."}); err != nil {
		t.Fatal(err)
	}
	for range 21 {
		sendAutomationDiscussion(t, s, actor, room, "Just discussing next week.")
	}
	outcome, err := s.AutomationActivity(actor, room.ID, AutomationEventQuery{Direction: "desc", SourceID: "room", Limit: 1, DecisionsOnly: true})
	if err != nil || len(outcome.Items) != 1 || outcome.Items[0].ID != c.Events[0].ID || outcome.Items[0].Status != "accepted" {
		t.Fatal(outcome, err)
	}
	assertScalar(t, s, "SELECT sum(evaluations) FROM automation_usage", 1)
	if _, err = s.SaveAutomationPolicy(actor, room.ID, "room", orchestration.PolicyInput{RequestID: newID(), Revision: policy.Revision, Mode: "auto"}); err != nil {
		t.Fatal(err)
	}
	sendAutomationDiscussion(t, s, actor, room, "STOCK: zip bags, 12 needed, 5 available")
	if c, e := s.ClaimAutomationEvaluation(ctx, "model-revision", roomBudget); e != nil || c != nil {
		t.Fatal("disabled policy spent a request", e)
	}
}
