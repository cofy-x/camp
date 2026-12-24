package orchestration

import (
	"strings"
	"time"

	"github.com/cofy-x/camp/apps/server/internal/rejection"
)

// A task answer resumes an existing grant. A Work answer can explicitly
// request a new one. The transaction must still match all three identities.
func (in WorkItemOperation) RequiresNewTask() bool {
	return in.Kind == "execute" || in.Kind == "repair_delivery" || (in.Kind == "answer_continue" && in.TaskID == "")
}

// WorkChange describes an accepted human decision and its required effects.
// The caller commits these with the revision and the actor's request receipt.
type WorkChange struct {
	Item       WorkItem
	Decision   WorkDecision
	TimerDue   string
	StartTask  bool
	AnswerTask bool
	AnswerWork bool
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
	if err := w.CheckChange(in.Revision); err != nil {
		return WorkChange{}, err
	}
	reason, source, err := in.auditReason()
	if err != nil {
		return WorkChange{}, err
	}
	change := WorkChange{Decision: WorkDecision{Kind: in.Kind, Reason: reason, ReasonSource: source, ActorKind: "user", ActorID: actor, EvidenceIDs: in.EvidenceIDs}}
	d := &change.Decision
	switch in.Kind {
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
	case "stop":
		w.StopRequested = true
		if w.ActiveTaskID == "" {
			w.enter("cancelled")
		} else {
			w.enter("stopping")
		}
	case "execute":
		change.StartTask = true
	case "wait":
		condition := in.WaitCondition
		if condition == "" && in.ResumeAt != "" {
			condition = "Check this matter again at " + in.ResumeAt
		}
		change.TimerDue, err = w.PlanWait(condition, in.ResumeAt, now)
		if err != nil {
			return WorkChange{}, err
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
			if in.TaskID != w.ActiveTaskID {
				return WorkChange{}, rejection.New("revision_conflict", "The visible collaboration is no longer this matter's active work.")
			}
			change.AnswerTask = true
			w.enter("running")
		} else {
			if in.TaskID != "" || in.QuestionID != "" || in.TaskRevision != 0 {
				return WorkChange{}, rejection.New("question_answered", "The visible collaboration question no longer belongs to active work.")
			}
			if w.CurrentRecovery(now) != nil {
				return WorkChange{}, rejection.New("question_answered", "This Work needs a recovery action. Review its current state.")
			}
			if w.Status != "waiting_for_person" && w.Status != "needs_attention" {
				return WorkChange{}, rejection.New("invalid_work_item", "This matter is not waiting for a judgment.")
			}
			change.AnswerWork = true
			change.StartTask = in.RequiresNewTask()
			w.enter("open")
		}
	case "complete":
		if w.ActiveTaskID != "" {
			return WorkChange{}, rejection.New("task_busy", "Finish or cancel the active collaboration first.")
		}
	case "retry_delivery", "repair_delivery", "ignore":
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
	if in.Kind == "answer" || in.Kind == "answer_continue" {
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
