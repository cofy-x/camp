package storage

import (
	"testing"

	"github.com/cofy-x/camp/apps/server/internal/orchestration"
)

func TestWorkRequestIdentityIncludesAction(t *testing.T) {
	s, actor, _, room, _, _ := taskFixture(t)
	w := createTestWork(t, s, actor, room)
	command := orchestration.WorkItemOperation{RequestID: newID(), Kind: "complete", Revision: w.Revision}
	accepted, err := s.OperateWorkItem(actor, w.ID, command, roomBudget)
	if err != nil || accepted.Status != "completed" {
		t.Fatal(accepted, err)
	}
	command.Kind = "stop"
	_, _, err = s.FindWorkItemOperation(actor, w.ID, command)
	requireCode(t, err, "request_conflict")
	_, err = s.OperateWorkItem(actor, w.ID, command, roomBudget)
	requireCode(t, err, "request_conflict")
}

func TestDelegatedAnswerAndStartDoesNotAlsoScheduleAnAssessment(t *testing.T) {
	s, actor, _, room, writer, _ := taskFixture(t)
	p := testRoomAutomationPolicy(t, s, actor, room, writer, "auto")
	w, err := s.CreateWorkItem(actor, room.ID, orchestration.WorkItemInput{RequestID: newID(), Goal: "Write the announcement", PolicyID: p.ID, PolicyRevision: p.Revision}, orchestration.ExecutionBudget{})
	if err != nil {
		t.Fatal(err)
	}
	w = decideTestWork(t, s, actor, w, orchestration.WorkItemOperation{Kind: "request_judgment", Question: "Which audience?"})
	w = decideTestWork(t, s, actor, w, orchestration.WorkItemOperation{Kind: "answer_continue", Content: "Our customers"})
	if w.ActiveTaskID == "" || w.Usage.Tasks != 1 {
		t.Fatal(w)
	}
	assertScalar(t, s, "SELECT count(*) FROM automation_events WHERE kind='workitem.answer' AND status='context'", 1)
	assertScalar(t, s, "SELECT count(*) FROM automation_events WHERE kind='workitem.answer' AND status='pending'", 0)
	assertScalar(t, s, "SELECT count(*) FROM task_inputs WHERE source_event_id IN (SELECT id FROM automation_events WHERE kind='workitem.answer')", 1)
}

func TestWorkExpiryMigrationPreservesHumanAuthorityAndOriginalReceipts(t *testing.T) {
	s := unmigratedStore(t)
	if err := s.applyMigrations(ctx, migrationSourcesThrough(t, 48)); err != nil {
		t.Fatal(err)
	}
	actor, _ := teamUsers(t, s)
	runner, _ := enrollTestRunner(t, s, actor, "runner")
	room, _ := remoteTestRoom(t, s, actor, runner)
	// Seed the version 48 record directly. Today's creation projection also
	// reads attachment tables that do not exist at this migration boundary.
	id := newID()
	const criteria = "The reviewed release document is ready."
	if _, err := s.db.Exec(`INSERT INTO work_items(id,room_id,owner_user_id,status,revision,value,created_at,updated_at)
		VALUES (?,?,?,'open',1,json_object('goal','Prepare the release','completionCriteria',?, 'deadline','2021-02-03T04:05:06Z','completionMode','criteria'),?,?)`,
		id, room.ID, actorID(actor), criteria, now(), now()); err != nil {
		t.Fatal(err)
	}
	if _, err := s.db.Exec(`INSERT INTO work_item_requests(user_id,request_id,request_hash,result)
		SELECT owner_user_id,?, 'fixture', json_set(value,'$.id',id,'$.revision',revision) FROM work_items WHERE id=?`, newID(), id); err != nil {
		t.Fatal(err)
	}
	var before, after string
	if err := s.db.QueryRow("SELECT result FROM work_item_requests").Scan(&before); err != nil {
		t.Fatal(err)
	}
	if err := s.migrate(ctx); err != nil {
		t.Fatal(err)
	}
	if err := s.db.QueryRow("SELECT result FROM work_item_requests").Scan(&after); err != nil {
		t.Fatal(err)
	}
	current, err := s.GetWorkItem(actor, id)
	if err != nil || current.ExpiresAt != "2021-02-03T04:05:06Z" || current.CompletionMode != "human" || current.CompletionCriteria != criteria || before != after {
		t.Fatal("migration changed an original or enlarged a grant", current, err)
	}
	if err = s.FireWorkItemTimers(ctx, orchestration.ExecutionBudget{}); err != nil {
		t.Fatal(err)
	}
	assertScalar(t, s, "SELECT count(*) FROM automation_events WHERE kind='workitem.deadline'", 1)
}
