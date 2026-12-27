package orchestration

import (
	"time"

	"github.com/cofy-x/camp/apps/server/internal/rejection"
)

// A series owns at most one timer. Firing leaves one manual decision and no
// pending timer until a person acknowledges it. No period queues model work.
type ReminderSeries struct {
	Repeat    string `json:"repeat"`
	TimeZone  string `json:"timeZone"`
	DueAt     string `json:"dueAt"`
	Condition string `json:"condition"`
	Paused    bool   `json:"paused,omitempty"`
}

// ReminderPreview is also the scheduler. All local times derive from the
// original wall clock so a missing hour skips one date without shifting later
// dates. An ambiguous hour produces one occurrence.
func (w WorkItemState) ReminderPreview(in WorkItemOperation, now time.Time) ([]string, error) {
	if w.Schedule != nil || w.PolicyID != "" || w.Usage.Tasks != 0 || w.ActiveTaskID != "" || w.PendingCompletion != nil || w.Terminal() || w.Question != "" ||
		(w.Status != "open" && w.Status != "waiting" && (w.WorkRecovery == nil || w.WorkRecovery.Kind != WorkRecoveryReminder)) {
		return nil, rejection.New("invalid_work_item", "Only manually tracked Work can repeat.")
	}
	existing := in.Repeat == ""
	if existing {
		if w.Reminder == nil {
			return nil, rejection.New("invalid_work_item", "There is no recurring reminder.")
		}
		in.Repeat, in.TimeZone, in.ResumeAt = w.Reminder.Repeat, w.Reminder.TimeZone, w.Reminder.DueAt
	}
	if in.Repeat != "daily" && in.Repeat != "weekly" {
		return nil, rejection.New("invalid_work_item", "Choose daily or weekly.")
	}
	c, err := (ScheduleSpec{TimeZone: in.TimeZone, Repeat: in.Repeat, ResumeAt: in.ResumeAt}).clock()
	if err != nil {
		return nil, err
	}
	if !existing && !c.first.After(now) {
		return nil, rejection.New("invalid_work_item", "Choose a future reminder time.")
	}
	if existing && w.WorkRecovery != nil && now.Before(c.first) {
		// A backward clock adjustment cannot repeat an acknowledged reminder.
		now = c.first
	}
	expiry, err := workTime(w.ExpiresAt)
	if err != nil {
		return nil, err
	}
	return c.next(now, expiry, min(3, w.Budget.MaxFollowUps-w.Usage.FollowUps)), nil
}

func (w *WorkItemState) adjustReminder(kind string, now time.Time) (string, error) {
	if w.Reminder == nil || w.Expired(now) || w.PolicyID != "" || w.ActiveTaskID != "" {
		return "", rejection.New("invalid_work_item", "Review the active reminder and its expiry.")
	}
	series := *w.Reminder
	due := w.Status == "needs_attention" && w.WorkRecovery != nil && w.WorkRecovery.Kind == WorkRecoveryReminder
	switch {
	case kind == "end_reminder":
		w.Reminder = nil
		w.enter("open")
		return "", nil
	case kind == "pause_reminder" && !series.Paused && w.Status == "waiting":
		series.Paused = true
		w.Reminder = &series
		return "", nil
	case kind == "resume_reminder" && series.Paused && w.Status == "waiting", kind == "next_reminder" && due:
		dates, err := w.ReminderPreview(WorkItemOperation{}, now)
		if err != nil {
			return "", err
		}
		if len(dates) == 0 {
			return "", rejection.New("invalid_work_item", "No reminders remain before the limit or expiry. End the series or review the allowance.")
		}
		series.Paused, series.DueAt = false, dates[0]
		w.Wait(series.Condition)
		w.Reminder = &series
		return series.DueAt, nil
	default:
		return "", rejection.New("revision_conflict", "Review the current reminder before deciding.")
	}
}
