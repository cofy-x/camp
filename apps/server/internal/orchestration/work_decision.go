package orchestration

import "time"

// Delivery recovery has its own revision and commands. It takes precedence
// over prompts to answer a Task or to change a Work allowance.
func (w WorkItem) deliveryNeedsAttention() bool {
	d := w.GitHubDelivery
	return d != nil && (d.Status == "blocked" || d.Status == "unknown" || d.Reconcile)
}

// Decision identifies the one question whose answer can still be submitted.
// A Task owns its question until execution ends, including during a handoff.
func (w WorkItem) Decision() *WorkCurrentDecision {
	if w.Terminal() || w.WorkRecovery != nil || w.deliveryNeedsAttention() {
		return nil
	}
	if w.ActiveTaskID != "" {
		task := w.Execution
		if task == nil || task.TaskID != w.ActiveTaskID || task.Status != "waiting_for_person" || task.ActiveRunID != "" {
			return nil
		}
		question := task.Question
		if question == nil || question.Text == "" || question.Answer != "" {
			return nil
		}
		return &WorkCurrentDecision{
			Kind: "task", Text: question.Text, ID: question.ID, Options: append([]string{}, question.Options...),
			TaskID: task.TaskID, TaskRevision: task.Revision,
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
