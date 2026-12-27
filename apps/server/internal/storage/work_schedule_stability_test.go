package storage

import (
	"database/sql"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/cofy-x/camp/apps/server/internal/orchestration"
)

func TestWorkScheduleReceiptFailureIsolatedFromTimersAndDeadlines(t *testing.T) {
	f := newTestSchedule(t)
	f.authorize(t)
	room, err := f.s.GetRoom(f.owner, f.w.RoomID)
	if err != nil {
		t.Fatal(err)
	}
	// A manual reminder is due before the broken admission. An independent
	// scheduled reader is due after it. A fourth Work reaches its deadline.
	before := decideTestWork(t, f.s, f.owner, createTestWork(t, f.s, f.owner, room), orchestration.WorkItemOperation{
		Kind: "wait", ResumeAt: f.first.Add(-time.Second).Format(time.RFC3339Nano),
	})
	reader, err := f.s.CreateRoomAgent(f.owner, room.ID, Agent{Name: "Inventory reader", Handle: "inventory-reader", Access: "read", Enabled: true})
	if err != nil {
		t.Fatal(err)
	}
	after := *f
	after.w = createTestWork(t, f.s, f.owner, room)
	after.writer, after.req.AgentID = reader, reader.ID
	after.first = f.first.Add(time.Second)
	after.req.ResumeAt = after.first.Format(time.RFC3339Nano)
	after.w, err = f.s.OperateWorkItem(f.owner, after.w.ID, after.reviewed(t), f.b)
	if err != nil {
		t.Fatal(err)
	}
	expiring, err := f.s.CreateWorkItem(f.owner, room.ID, orchestration.WorkItemInput{
		RequestID: newID(), Goal: "Check the inventory before its deadline.", ExpiresAt: after.req.ResumeAt,
	}, f.b)
	if err != nil {
		t.Fatal(err)
	}
	decideTestWork(t, f.s, f.owner, expiring, orchestration.WorkItemOperation{Kind: "wait", ResumeAt: f.req.ResumeAt})

	// Fail late, after queue creation. The timer and all related effects must
	// roll back together while the other admissions can commit independently.
	if _, err = f.s.db.Exec(`CREATE TRIGGER fail_receipt BEFORE INSERT ON orchestration_records
		WHEN json_extract(NEW.value,'$.trigger.workItemId')='` + f.w.ID + `'
		BEGIN SELECT RAISE(ABORT,'injected receipt failure'); END`); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		err = f.s.fireWorkItemTimersAt(ctx, f.b, after.first)
		if err == nil || strings.Count(err.Error(), "injected receipt failure") != 1 {
			t.Fatal("expected one failed receipt per scan", err)
		}
	}
	f.refresh(t)
	after.refresh(t)
	if f.w.Schedule == nil || f.w.Schedule.Started != 0 || f.w.ActiveTaskID != "" || f.w.Usage != (orchestration.WorkUsage{}) ||
		len(f.w.Timers) != 1 || f.w.Timers[0].Status != "pending" {
		t.Fatal("partial queue or charge escaped rollback", f.w.Usage, f.w.Timers)
	}
	if after.w.Schedule == nil || after.w.Schedule.Started != 1 || after.w.ActiveTaskID == "" {
		t.Fatal("later schedule was starved", after.w.Status, after.w.Schedule)
	}
	for id, kind := range map[string]orchestration.WorkRecoveryKind{before.ID: orchestration.WorkRecoveryReminder, expiring.ID: orchestration.WorkRecoveryRenewAuthorization} {
		w, err := f.s.GetWorkItem(f.owner, id)
		if err != nil || w.WorkRecovery == nil || w.WorkRecovery.Kind != kind {
			t.Fatal("unrelated deadline or reminder lost", kind, w.WorkRecovery, err)
		}
	}
	assertScalar(t, f.s, "SELECT count(*) FROM collaboration_tasks", 1)
	assertScalar(t, f.s, "SELECT count(*) FROM work_item_evidence WHERE kind='workitem.deadline'", 1)
	assertScalar(t, f.s, "SELECT count(*) FROM work_item_evidence WHERE kind='timer.fired'", 2)
	assertScalar(t, f.s, "SELECT count(*) FROM work_item_timers WHERE status='pending'", 1)
	if _, err = f.s.db.Exec("DROP TRIGGER fail_receipt"); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		f.fire(t, after.first)
	}
	if f.w.Schedule == nil || f.w.Schedule.Started != 1 || f.w.Usage.Tasks != 1 || f.w.Usage.FollowUps != 1 {
		t.Fatal("repair failed to admit the rolled back timer exactly once", f.w.Schedule, f.w.Usage)
	}
	assertScalar(t, f.s, "SELECT count(*) FROM collaboration_tasks", 2)
	assertScalar(t, f.s, "SELECT count(*) FROM work_item_evidence WHERE kind='timer.fired'", 3)
}

func TestWorkScheduleFailedExpiryKeepsTimerAndIsolatesOtherDeadlines(t *testing.T) {
	f := newTestSchedule(t)
	f.authorize(t)
	expiry, err := time.Parse(time.RFC3339Nano, f.w.ExpiresAt)
	if err != nil {
		t.Fatal(err)
	}
	other, err := f.s.CreateWorkItem(f.owner, f.w.RoomID, orchestration.WorkItemInput{
		RequestID: newID(), Goal: "Review the inventory manually.", ExpiresAt: f.w.ExpiresAt,
	}, f.b)
	if err != nil {
		t.Fatal(err)
	}
	other = decideTestWork(t, f.s, f.owner, other, orchestration.WorkItemOperation{Kind: "wait", ResumeAt: f.req.ResumeAt})
	// Fail at the final write, after the deadline fact, timer cancellation
	// and notification. The due scan must not cancel this timer separately.
	if _, err = f.s.db.Exec(`CREATE TRIGGER fail_expiry BEFORE UPDATE ON work_items
		WHEN NEW.id='` + f.w.ID + `' AND json_extract(NEW.value,'$.observedAuthorizationExpiry') IS NOT NULL
		BEGIN SELECT RAISE(ABORT,'injected expiry failure'); END`); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		err = f.s.fireWorkItemTimersAt(ctx, f.b, expiry)
		if err == nil || strings.Count(err.Error(), "injected expiry failure") != 1 {
			t.Fatal("expected one failed expiry per scan", err)
		}
	}
	f.refresh(t)
	if f.w.Schedule == nil || f.w.Schedule.Started != 0 || len(f.w.Timers) != 1 || f.w.Timers[0].Status != "pending" {
		t.Fatal("failed expiry left partial state", f.w.Schedule, f.w.Timers)
	}
	other, err = f.s.GetWorkItem(f.owner, other.ID)
	if err != nil || other.WorkRecovery == nil || other.WorkRecovery.Kind != orchestration.WorkRecoveryRenewAuthorization {
		t.Fatal("other deadline was blocked", other.WorkRecovery, err)
	}
	assertScalar(t, f.s, "SELECT count(*) FROM work_item_evidence WHERE kind='workitem.deadline'", 1)
	assertScalar(t, f.s, "SELECT count(*) FROM work_item_timers WHERE status='pending'", 1)
	if _, err = f.s.db.Exec("DROP TRIGGER fail_expiry"); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		f.fire(t, expiry)
	}
	if f.w.Schedule != nil || f.w.Status != "needs_attention" || f.w.Usage != (orchestration.WorkUsage{}) {
		t.Fatal("repaired expiry spent allowance or retained the schedule", f.w.Status, f.w.Usage)
	}
	assertScalar(t, f.s, "SELECT count(*) FROM work_item_evidence WHERE kind='workitem.deadline'", 2)
	assertScalar(t, f.s, "SELECT count(*) FROM work_item_timers WHERE status='pending'", 0)
	assertScalar(t, f.s, "SELECT count(*) FROM collaboration_tasks", 0)
}

func TestWorkScheduleCandidateCannotConsumeReplacementAtSameInstant(t *testing.T) {
	f := newTestSchedule(t)
	f.authorize(t)
	old, err := f.s.queries().PendingWorkTimer(ctx, f.w.ID)
	if err != nil {
		t.Fatal(err)
	}
	f.decide(t, "pause_schedule")
	f.decide(t, "resume_schedule")
	current, err := f.s.queries().PendingWorkTimer(ctx, f.w.ID)
	if err != nil || current.ID == old.ID || current.DueAt != old.DueAt {
		t.Fatal("missing replacement timer", err)
	}
	changed := f.s.WorkspaceEventsChanged()
	err = f.s.transaction(ctx, func(tx *sql.Tx) error {
		return f.s.fireWorkItemTimer(ctx, tx, old, f.b, f.first)
	})
	if !errors.Is(err, errWorkTimerDeferred) {
		t.Fatal("stale candidate accepted", err)
	}
	select {
	case <-changed:
		t.Fatal("stale scan woke workspace readers")
	default:
	}
	assertScalar(t, f.s, "SELECT count(*) FROM collaboration_tasks", 0)
	f.fire(t, f.first)
	records := admissionRecords(t, f.s, f.w.RoomID)
	if len(records) != 1 || records[0].Trigger.SourceEventID != "timer:"+current.ID {
		t.Fatal("stale candidate consumed or cancelled the replacement")
	}
}

func TestWorkScheduleExpirySettlesUnclaimedOccurrence(t *testing.T) {
	for _, first := range []string{"deadline", "reconciliation"} {
		t.Run(first, func(t *testing.T) {
			f := newTestSchedule(t)
			f.authorize(t)
			f.fire(t, f.first)
			task := f.active(t)
			if _, err := f.s.db.Exec("UPDATE work_items SET value=json_set(value,'$.expiresAt','2020-01-01T00:00:00Z') WHERE id=?", f.w.ID); err != nil {
				t.Fatal(err)
			}
			reconcile := func() {
				if err := f.s.ReconcileTask(ctx, task.ID); err != nil {
					t.Fatal(err)
				}
			}
			if first == "deadline" {
				f.fire(t, time.Now())
			} else {
				reconcile()
			}
			f.refresh(t)
			if w := f.w; w.Schedule != nil || w.ActiveTaskID != "" || w.Usage.Tasks != 1 || w.Usage.FollowUps != 1 || w.Usage.ReservedModelRequests != 0 || w.Usage.ModelRequests != 0 || w.WorkRecovery == nil || w.WorkRecovery.Kind != orchestration.WorkRecoveryRenewAuthorization {
				t.Fatal("expired first turn did not settle", w.Status, w.Usage, w.WorkRecovery)
			}
			reconcile()
			f.fire(t, time.Now())
			after, err := f.s.GetTask(f.owner, task.ID)
			if err != nil || after.Status != "cancelled" || after.TurnsUsed != 0 {
				t.Fatal(after.Status, err)
			}
			assertScalar(t, f.s, "SELECT count(*) FROM run_attempts", 0)
			assertScalar(t, f.s, "SELECT count(*) FROM runs WHERE status='cancelled'", 1)
			assertScalar(t, f.s, "SELECT count(*) FROM work_item_tasks WHERE reservation_released=1", 1)
			assertScalar(t, f.s, "SELECT count(*) FROM work_item_evidence WHERE kind='workitem.deadline'", 1)
			assertScalar(t, f.s, "SELECT count(*) FROM work_item_evidence WHERE kind='task.result'", 1)
			assertScalar(t, f.s, "SELECT count(*) FROM inbox WHERE kind='work_item_attention'", 1)
		})
	}
}
