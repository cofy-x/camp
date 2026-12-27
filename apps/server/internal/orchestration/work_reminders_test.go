package orchestration

import (
	"testing"
	"time"
)

func TestReminderCalendarBoundsAndMissedDates(t *testing.T) {
	now := time.Date(2027, 3, 12, 0, 0, 0, 0, time.UTC)
	w := WorkItemState{ExpiresAt: "2027-03-20T00:00:00Z", Budget: WorkBudget{MaxFollowUps: 4}, Status: "open"}
	op := WorkItemOperation{Repeat: "daily", TimeZone: "America/New_York", ResumeAt: "2027-03-13T07:30:00Z"}
	items, err := w.ReminderPreview(op, now)
	if err != nil || len(items) != 3 || items[1] != "2027-03-15T06:30:00Z" || items[2] != "2027-03-16T06:30:00Z" {
		t.Fatal("expected wall time after DST gap", items, err)
	}
	w.Reminder = &ReminderSeries{Repeat: op.Repeat, TimeZone: op.TimeZone, DueAt: op.ResumeAt, Condition: "Check counts"}
	w.Usage.FollowUps = 3
	w.MarkRecovery(WorkRecovery{Kind: WorkRecoveryReminder}, "")
	items, err = w.ReminderPreview(WorkItemOperation{}, now.AddDate(0, 0, 6))
	if err != nil || len(items) != 1 || items[0] != "2027-03-18T06:30:00Z" {
		t.Fatal("missed dates or budget", items, err)
	}
	w.ExpiresAt = items[0]
	items, err = w.ReminderPreview(WorkItemOperation{}, now.AddDate(0, 0, 6))
	if err != nil || len(items) != 0 {
		t.Fatal("deadline not exclusive", items, err)
	}
	w.PolicyID = "rule"
	if _, err = w.ReminderPreview(op, now); err == nil {
		t.Fatal("delegated recurrence allowed")
	}
	w.PolicyID = ""
	op.TimeZone = "Nonesuch/NotReal"
	if _, err = w.ReminderPreview(op, now); err == nil {
		t.Fatal("invented timezone")
	}
}
