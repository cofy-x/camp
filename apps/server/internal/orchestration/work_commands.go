package orchestration

import (
	"reflect"
	"strings"
	"time"

	"github.com/cofy-x/camp/apps/server/internal/rejection"
)

// Only an explicit start, repair or answer-and-start can request a fresh grant.
// An answer to a running session always uses its remaining allowance.
func (in WorkItemOperation) RequiresNewTask() bool {
	return in.Kind == "execute" || in.Kind == "repair_delivery" || in.Kind == "answer_continue"
}

func (in WorkItemOperation) IsAnswer() bool {
	return in.Kind == "answer" || in.Kind == "answer_continue"
}

// WorkChange describes an accepted human decision and its required effects.
// The caller commits these with the revision and the actor's request receipt.
type WorkChange struct {
	Item     WorkItem
	Decision WorkDecision
	TimerDue string
}

func (w *WorkItemState) enter(status string) {
	w.Status, w.Question, w.QuestionKind, w.WaitCondition = status, "", "", ""
	w.WorkRecovery, w.RecoveryLimit, w.PendingCompletion = nil, "", nil
}

func (w *WorkItemState) Wait(condition string) {
	w.enter("waiting")
	w.WaitCondition = condition
}

func (w *WorkItemState) RequestJudgment(question string) {
	w.enter("waiting_for_person")
	w.Question, w.QuestionKind = question, WorkQuestionJudgment
}

func (w WorkItemState) CheckChange(revision int64) error {
	if w.Revision != revision {
		return rejection.New("revision_conflict", "The work item changed. Reload it before deciding.")
	}
	if w.Terminal() {
		return rejection.New("work_item_finished", "This work item is finished. Create a new matter to authorize further work.")
	}
	return nil
}

func (w WorkItem) PlanOperation(actor string, in WorkItemOperation, now time.Time) (WorkChange, error) {
	// Filing a closed item never reopens it or creates authority to execute.
	if in.Kind == "archive" || in.Kind == "unarchive" {
		if actor != w.OwnerUserID {
			return WorkChange{}, rejection.New("forbidden", "Only the owner can archive or restore Work.")
		}
		if in.Revision != w.Revision || (in.Kind == "archive") != (w.ArchivedAt == "") {
			return WorkChange{}, rejection.New("revision_conflict", "The archive state changed. Refresh Work.")
		}
		if d := w.GitHubDelivery; in.Kind == "archive" && d != nil && (d.Reconcile || d.Status == "unknown" || d.Status == "working" || d.Status == "queued") {
			return WorkChange{}, rejection.New("invalid_work_item", "Check the outstanding delivery before archiving Work.")
		}
		if (w.Status != "completed" && w.Status != "cancelled") || w.ActiveTaskID != "" || w.Schedule != nil || w.PendingCompletion != nil ||
			!reflect.DeepEqual(in, WorkItemOperation{Kind: in.Kind, RequestID: in.RequestID, Revision: in.Revision}) {
			return WorkChange{}, rejection.New("invalid_work_item", "Archive or restore finished Work separately from other changes.")
		}
		reason := "Returned to Completed. Execution remains closed."
		w.ArchivedAt = ""
		if in.Kind == "archive" {
			reason = "Moved to Archived. Files and activity remain available."
			w.ArchivedAt = now.UTC().Format(time.RFC3339Nano)
		}
		return WorkChange{Item: w, Decision: WorkDecision{Kind: in.Kind, Reason: reason, ReasonSource: "system", ActorKind: "user", ActorID: actor}}, nil
	}
	if err := w.CheckChange(in.Revision); err != nil {
		return WorkChange{}, err
	}
	if err := in.checkScheduleChange(w.WorkItemState, actor); err != nil {
		return WorkChange{}, err
	}
	if (in.InputFiles != nil || in.BaselineCommit != "") && in.Kind != "execute" && in.Kind != "answer_continue" {
		return WorkChange{}, rejection.New("invalid_work_item", "Choose input files when starting a new session.")
	}
	if (in.Repeat != "" || in.TimeZone != "") && (in.Kind != "wait" || in.Repeat == "" || in.TimeZone == "") {
		return WorkChange{}, rejection.New("invalid_work_item", "Choose a repeat interval and time zone when scheduling a reminder.")
	}
	if w.Reminder != nil && (in.RequiresNewTask() || in.Kind == "delegate" || in.Kind == "request_judgment") {
		return WorkChange{}, rejection.New("invalid_work_item", "End recurring reminders before delegating or requesting a decision.")
	}
	reason, source, err := in.auditReason()
	if err != nil {
		return WorkChange{}, err
	}
	change := WorkChange{Decision: WorkDecision{Kind: in.Kind, Reason: reason, ReasonSource: source, ActorKind: "user", ActorID: actor, EvidenceIDs: in.EvidenceIDs}}
	d := &change.Decision
	switch in.Kind {
	case "schedule", "pause_schedule", "resume_schedule", "end_schedule":
	case "completion":
		if w.ActiveTaskID != "" {
			return WorkChange{}, rejection.New("task_busy", "Finish or stop the active work before changing its completion authorization.")
		}
		if err = w.setCompletion(in.CompletionMode, in.CompletionCriteria); err != nil {
			return WorkChange{}, err
		}
	case "authorize":
		if err = w.renew(in, d, now); err != nil {
			return WorkChange{}, err
		}
	case "evidence":
		if len(in.EvidenceIDs) == 0 {
			return WorkChange{}, rejection.New("invalid_work_item", "Choose at least one evidence event.")
		}
	case "follow", "unfollow":
		if in.Kind == "unfollow" && (in.SourceEventID != "" || in.MessageID != "") {
			return WorkChange{}, rejection.New("invalid_work_item", "Choose the followed conversation to stop following.")
		}
	case "delegate":
		if r := w.CurrentRecovery(now); r != nil && r.Kind == WorkRecoveryReviewRule {
			w.enter("open")
		}
	case "pause", "resume", "input":
		if w.ActiveTaskID == "" {
			return WorkChange{}, rejection.New("revision_conflict", "This Work has no active session.")
		}
		d.TaskID = w.ActiveTaskID
		switch in.Kind {
		case "input":
			content, err := TaskInputContent(in.Content)
			if err != nil {
				return WorkChange{}, err
			}
			d.Reason, d.ReasonSource = content, "user"
		case "pause", "resume":
			if w.DispatchPaused == (in.Kind == "pause") {
				return WorkChange{}, rejection.New("revision_conflict", "Review the current pause state before deciding.")
			}
			if in.Kind == "resume" && w.Expired(now) {
				return WorkChange{}, rejection.New("work_budget_exhausted", "Renew authorization before resuming work.")
			}
			w.DispatchPaused = in.Kind == "pause"
		}
	case "pause_reminder", "resume_reminder", "next_reminder", "end_reminder":
		change.TimerDue, err = w.adjustReminder(in.Kind, now)
		if err != nil {
			return WorkChange{}, err
		}
	case "stop":
		w.Schedule = nil
		w.Reminder = nil
		w.DispatchPaused = false
		w.StopRequested = true
		if w.ActiveTaskID == "" {
			w.enter("cancelled")
		} else {
			w.enter("stopping")
		}
	case "wait":
		condition := in.WaitCondition
		if in.Repeat != "" && condition == "" {
			condition = "Review this Work."
		}
		if condition == "" && in.ResumeAt != "" {
			condition = "Check this matter again."
		}
		change.TimerDue, err = w.PlanWait(condition, in.ResumeAt, now)
		if err != nil {
			return WorkChange{}, err
		}
		w.Reminder = nil
		if in.Repeat != "" {
			if _, err = w.ReminderPreview(in, now); err != nil {
				return WorkChange{}, err
			}
			w.Reminder = &ReminderSeries{Repeat: in.Repeat, TimeZone: in.TimeZone, DueAt: change.TimerDue, Condition: condition}
			if d.ReasonSource == "system" {
				d.Reason = "Scheduled a " + in.Repeat + " reminder in " + in.TimeZone + "."
			}
		}
		w.Wait(condition)
	case "request_judgment":
		if w.ActiveTaskID != "" {
			return WorkChange{}, rejection.New("task_busy", "Finish or cancel the active collaboration first.")
		}
		if !validText(in.Question, 8192, false) {
			return WorkChange{}, rejection.New("invalid_work_item", "Provide the question for a person.")
		}
		w.RequestJudgment(in.Question)
	case "answer", "answer_continue":
		if w.Expired(now) {
			return WorkChange{}, rejection.New("work_budget_exhausted", "Renew the finite authorization before resuming an expired matter.")
		}
		if w.ActiveTaskID != "" {
			if in.Kind != "answer" || in.QuestionID == "" {
				return WorkChange{}, rejection.New("revision_conflict", "Review the current question before answering.")
			}
			if !w.canDecide() {
				return WorkChange{}, rejection.New("question_answered", "Review the current Work before answering.")
			}
			d.TaskID = w.ActiveTaskID
			w.enter("running")
		} else {
			if in.QuestionID != "" || w.Decision() == nil {
				return WorkChange{}, rejection.New("question_answered", "This question is no longer active.")
			}
			w.enter("open")
		}
	case "complete":
		w.Reminder = nil
		if w.ActiveTaskID != "" {
			return WorkChange{}, rejection.New("task_busy", "Finish or cancel the active collaboration first.")
		}
	case "execute", "retry_delivery", "repair_delivery", "ignore":
	default:
		return WorkChange{}, rejection.New("invalid_work_item", "Choose a supported work item decision.")
	}
	change.Item = w
	return change, nil
}

func (w *WorkItemState) renew(in WorkItemOperation, d *WorkDecision, now time.Time) error {
	if w.Expired(now) && in.ExpiresAt == "" {
		return rejection.New("invalid_work_item", "Provide a future expiry to authorize an expired matter.")
	}
	if in.Budget == nil {
		return rejection.New("invalid_work_item", "Provide the new cumulative allowance.")
	}
	if err := in.Budget.Validate(); err != nil {
		return err
	}
	if !in.Budget.covers(w.Usage) {
		return rejection.New("invalid_work_item", "The new allowance must cover all work already reserved or consumed.")
	}
	if in.ExpiresAt != "" {
		expires, err := authorizationExpiry(in.ExpiresAt, now)
		if err != nil {
			return err
		}
		w.ExpiresAt, d.ExpiresAt = expires, expires
	}
	previous := w.Budget
	w.Budget = *in.Budget
	d.Budget = &w.Budget
	w.RecoverAllowance(previous, in.ExpiresAt != "", now)
	return nil
}

func (in WorkItemOperation) auditReason() (string, string, error) {
	if !validText(in.Comment, 8192, true) {
		return "", "", rejection.New("invalid_work_item", "Use a comment of at most 8192 UTF-8 bytes.")
	}
	if in.IsAnswer() {
		if !validText(in.Content, 8192, false) {
			return "", "", rejection.New("invalid_work_item", "Provide your answer.")
		}
		if strings.TrimSpace(in.Comment) == "" {
			return in.Content, "user", nil
		}
	}
	if strings.TrimSpace(in.Comment) != "" {
		return in.Comment, "user", nil
	}
	return workActionDescriptions[in.Kind], "system", nil
}

var workActionDescriptions = map[string]string{
	"end_schedule":     "Ended the schedule. Any current run keeps its existing allowance.",
	"pause_schedule":   "Paused future starts. Any current run continues.",
	"resume_schedule":  "Resumed future starts without catching up.",
	"pause_reminder":   "Paused recurring reminders.",
	"resume_reminder":  "Resumed recurring reminders and skipped missed dates.",
	"next_reminder":    "Acknowledged this reminder and scheduled the next one.",
	"end_reminder":     "Ended recurring reminders.",
	"pause":            "Paused new turns and publication after the current turn.",
	"resume":           "Resumed within the existing authorization.",
	"repair_delivery":  "Authorized one finite repair of the recorded delivery failure.",
	"retry_delivery":   "Resumed the originally authorized GitHub delivery after repair.",
	"execute":          "Started a finite collaboration.",
	"wait":             "Scheduled a follow-up.",
	"complete":         "Confirmed the matter is complete.",
	"stop":             "Stopped this matter.",
	"delegate":         "Changed automatic follow-up delegation.",
	"evidence":         "Associated immutable source evidence.",
	"follow":           "Followed a source conversation.",
	"unfollow":         "Stopped following a source conversation.",
	"completion":       "Changed the completion authorization for future work.",
	"authorize":        "Changed the finite authorization.",
	"request_judgment": "Requested a human judgment.",
	"ignore":           "Recorded no action for this evidence.",
}
