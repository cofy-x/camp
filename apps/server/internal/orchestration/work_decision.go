package orchestration

import (
	"strconv"
	"time"

	"github.com/cofy-x/camp/apps/server/internal/rejection"
)

// Every question gets a fresh ID at settlement. Adding input may advance the
// session without changing the Work revision or the question text. Compare
// the complete reference on the server, never parse an ID supplied by a client.
func workQuestionID(id string, revision int64) string {
	return id + "." + strconv.FormatInt(revision, 10)
}

func (t TaskState) PlanWorkAnswer(in WorkItemOperation, actor string) (TaskCommandPlan, error) {
	if t.Question == nil || t.Question.ID == "" || t.ActiveRunID != "" || workQuestionID(t.Question.ID, t.Revision) != in.QuestionID {
		return TaskCommandPlan{}, rejection.New("revision_conflict", "The question changed. Review the current work before answering.")
	}
	return t.PlanAnswer(TaskReply{Source: WorkMemberReply, QuestionID: t.Question.ID, Content: in.Content, UserID: actor})
}

// Delivery recovery has its own revision and commands. It takes precedence
// over prompts to answer a Task or to change a Work allowance.
func (w WorkItem) deliveryNeedsAttention() bool {
	d := w.GitHubDelivery
	return d != nil && (d.Status == "blocked" || d.Status == "unknown" || d.Reconcile)
}

func (w WorkItem) canDecide() bool {
	return !w.Terminal() && w.WorkRecovery == nil && !w.deliveryNeedsAttention()
}

// Decision identifies the one question whose answer can still be submitted.
// A Task owns its question until execution ends, including during a handoff.
func (w WorkItem) Decision() *WorkCurrentDecision {
	if !w.canDecide() {
		return nil
	}
	if w.ActiveTaskID != "" {
		task := w.Execution
		if task == nil || task.TaskID != w.ActiveTaskID || task.Status != "waiting_for_person" || task.ActiveRunID != "" {
			return nil
		}
		question := task.Question
		if question == nil || question.ID == "" || question.Text == "" || question.Answer != "" {
			return nil
		}
		return &WorkCurrentDecision{
			Kind: "question", Text: question.Text, ID: workQuestionID(question.ID, task.Revision), Options: append([]string{}, question.Options...),
		}
	}
	if w.Status != "waiting_for_person" || w.Question == "" {
		return nil
	}
	switch w.QuestionKind {
	case WorkQuestionCompletion, WorkQuestionJudgment:
		return &WorkCurrentDecision{Kind: string(w.QuestionKind), Text: w.Question, Options: []string{}}
	default:
		return nil
	}
}

// ProjectDecision operates on a reader's copy. A temporarily expired grant
// must not erase the original reason a matter needed attention.
func (w *WorkItem) ProjectDecision(now time.Time, awaitingReceipt bool) {
	w.CompletionWait = ""
	if awaitingReceipt {
		w.CompletionWait = WorkWaitForDelivery
		if w.GitHubDelivery != nil && w.GitHubDelivery.Status == "waiting_result" {
			w.CompletionWait = WorkWaitForResult
		}
	}
	w.WorkRecovery = w.CurrentRecovery(now)
	if w.WorkRecovery != nil {
		w.Question, w.QuestionKind = "", ""
	}
	w.CurrentDecision = w.Decision()
}
