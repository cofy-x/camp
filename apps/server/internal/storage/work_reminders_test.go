package storage

import (
	"github.com/cofy-x/camp/apps/server/internal/orchestration"
	"path/filepath"
	"testing"
	"time"
)

func TestRecurringReminderSurvivesOfflineDeadlineWithoutOverlapOrExecution(t *testing.T) {
	path := filepath.Join(t.TempDir(), "camp.sqlite")
	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { s.Close() }()
	owner, _ := teamUsers(t, s)
	runner, _ := enrollTestRunner(t, s, owner, "case")
	room, _ := remoteTestRoom(t, s, owner, runner)
	w := createTestWork(t, s, owner, room)
	due := time.Now().UTC().Add(time.Hour)
	w = decideTestWork(t, s, owner, w, orchestration.WorkItemOperation{Kind: "wait", WaitCondition: "Check badge counts", ResumeAt: due.Format(time.RFC3339Nano), Repeat: "weekly", TimeZone: "Asia/Shanghai"})
	w = decideTestWork(t, s, owner, w, orchestration.WorkItemOperation{Kind: "pause_reminder"})
	if !w.Reminder.Paused {
		t.Fatal("failed to pause")
	}
	assertScalar(t, s, "SELECT count(*) FROM work_item_timers WHERE status='pending'", 0)
	w = decideTestWork(t, s, owner, w, orchestration.WorkItemOperation{Kind: "resume_reminder"})
	if w.Reminder.Paused || w.Timers[0].DueAt != due.Format(time.RFC3339Nano) {
		t.Fatal("resume did not restore pending date")
	}
	for _, kind := range []string{"execute", "delegate", "next_reminder"} {
		if _, err = s.OperateWorkItem(owner, w.ID, orchestration.WorkItemOperation{Kind: kind, RequestID: newID(), Revision: w.Revision}, roomBudget); err == nil {
			t.Fatal("accepted", kind)
		}
	}
	if _, err = s.db.Exec("UPDATE work_item_timers SET due_at=? WHERE status='pending'", time.Now().UTC().Add(-time.Hour).Format(time.RFC3339Nano)); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if err = s.Close(); err != nil {
			t.Fatal(err)
		}
		s, err = Open(path)
		if err != nil {
			t.Fatal(err)
		}
		if err = s.FireWorkItemTimers(ctx, orchestration.ExecutionBudget{}); err != nil {
			t.Fatal(err)
		}
	}
	w = assertCurrentWorkRecovery(t, s, owner, w.ID, orchestration.WorkRecoveryReminder)
	if attentionFor(t, s, owner).Total != 1 || w.Usage.FollowUps != 1 {
		t.Fatal("duplicate or missing reminder")
	}
	assertScalar(t, s, "SELECT count(*) FROM work_item_timers WHERE status='pending'", 0)
	op := orchestration.WorkItemOperation{Kind: "next_reminder", RequestID: newID(), Revision: w.Revision}
	for range 2 {
		w, err = s.OperateWorkItem(owner, w.ID, op, roomBudget)
		if err != nil {
			t.Fatal(err)
		}
	}
	if w.Status != "waiting" || w.Timers[0].DueAt != due.AddDate(0, 0, 7).Format(time.RFC3339Nano) || attentionFor(t, s, owner).Total != 0 {
		t.Fatal("next reminder was not scheduled")
	}
	assertScalar(t, s, "SELECT count(*) FROM work_item_timers WHERE status='pending'", 1)
	assertScalar(t, s, "SELECT count(*) FROM work_item_timers WHERE status='fired'", 1)
	assertScalar(t, s, "SELECT count(*) FROM collaboration_tasks", 0)
	assertScalar(t, s, "SELECT count(*) FROM automation_evaluations", 0)
	w = decideTestWork(t, s, owner, w, orchestration.WorkItemOperation{Kind: "complete"})
	if w.Reminder != nil || w.Status != "completed" {
		t.Fatal("series survived completion")
	}
	assertScalar(t, s, "SELECT count(*) FROM work_item_timers WHERE status='pending'", 0)
}
