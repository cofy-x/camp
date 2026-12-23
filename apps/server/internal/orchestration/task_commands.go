package orchestration

import (
	"strings"

	"github.com/cofy-x/camp/apps/server/internal/rejection"
)

// TaskCommand carries authenticated actor facts and, only on an explicit
// refresh, the trusted model configuration for future rounds.
type TaskCommand struct {
	Kind         Kind
	Operation    TaskOperation
	Actor        TaskActor
	RequesterID  string
	CurrentModel *ExecutionBudget
}

type TaskCommandPlan struct {
	State        TaskState
	Input        string
	Round        *TaskRound
	Continuation *TaskContinuation
	Cancellation *TaskCancellation
}

type TaskContinuation struct {
	AdditionalRequests  int
	ParticipantAgentIDs []string
	FromRunID           string
	FromLatest          bool
}

type TaskCancellation struct{ TaskReason, RunReason string }

type TaskActor struct {
	ID, Role string
	Enabled  bool
}

func (a TaskActor) RequireManagement(requesterID string) error {
	if !a.Enabled || (a.ID != requesterID && a.Role != "admin") {
		return rejection.New("forbidden", "Only the collaboration requester or an administrator can manage this task.")
	}
	return nil
}

func (c TaskCommand) RequiresManagement() bool {
	return c.Kind == TaskContinue || c.Kind == TaskCancel
}

func TaskInputContent(content string) (string, error) {
	content = strings.TrimSpace(content)
	if !taskText(content, TaskTextLimit) {
		return "", rejection.New("invalid_task", "Provide a task input of at most 8192 bytes.")
	}
	return content, nil
}

func (t TaskState) PlanCommand(c TaskCommand) (TaskCommandPlan, error) {
	in := c.Operation
	if in.RefreshModelSettings && c.Kind != TaskContinue {
		return TaskCommandPlan{}, rejection.New("invalid_task", "Current model settings can only be selected when continuing a collaboration.")
	}
	if in.FromRunID != "" && (c.Kind != TaskContinue || in.FromLatest) {
		return TaskCommandPlan{}, rejection.New("invalid_task_recovery", "Choose either captured task files or the latest Room files when continuing.")
	}
	if t.Finished() {
		return TaskCommandPlan{}, rejection.New("task_finished", "This collaboration is already finished. Start a new collaboration to continue.")
	}
	if c.Kind != TaskInput && in.Revision != t.Revision {
		return TaskCommandPlan{}, rejection.New("revision_conflict", "This collaboration changed. Refresh before continuing.")
	}
	if c.RequiresManagement() {
		if err := c.Actor.RequireManagement(c.RequesterID); err != nil {
			return TaskCommandPlan{}, err
		}
	}

	switch c.Kind {
	case TaskInput:
		content, err := TaskInputContent(in.Content)
		if err != nil {
			return TaskCommandPlan{}, err
		}
		return TaskCommandPlan{State: t, Input: content}, nil
	case TaskAnswer:
		return t.PlanAnswer(TaskReply{Source: TaskMemberReply, QuestionID: in.QuestionID, Content: in.Content, UserID: c.Actor.ID})
	case TaskContinue:
		return t.planContinuation(in, c.CurrentModel)
	case TaskCancel:
		return TaskCommandPlan{State: t, Cancellation: &TaskCancellation{
			TaskReason: "Cancellation requested.",
			RunReason:  "Collaboration cancelled by its requester or an administrator.",
		}}, nil
	default:
		return TaskCommandPlan{}, rejection.New("invalid_task", "Unknown collaboration operation.")
	}
}

func (t TaskState) planContinuation(in TaskOperation, model *ExecutionBudget) (TaskCommandPlan, error) {
	if t.ActiveRunID != "" || t.Status == "publishing" {
		return TaskCommandPlan{}, rejection.New("task_busy", "Wait for the current execution to stop before continuing.")
	}
	if in.RefreshModelSettings {
		if model == nil || model.RuntimeKey == "" || model.Model == "" || !validTaskBudget(*model) {
			return TaskCommandPlan{}, rejection.New("invalid_task", "Current model settings are unavailable. Refresh before continuing.")
		}
		t.Budget = *model
	}
	if in.AddTurns < 0 || in.AddTurns > 24 || in.AddModelRequests < 0 || in.AddModelRequests > 96 {
		return TaskCommandPlan{}, rejection.New("invalid_task", "Add at most 24 turns and 96 model requests per explicit authorization.")
	}
	t.MaxTurns += in.AddTurns
	t.MaxModelRequests += in.AddModelRequests
	target := in.AgentID
	if target == "" {
		target = t.CurrentAgentID
	}
	instruction := "Continue the original goal using the latest task inputs."
	if target == t.CurrentAgentID && t.Handoff != "" {
		instruction = t.Handoff
	}
	content := strings.TrimSpace(in.Content)
	if content != "" {
		if _, err := TaskInputContent(content); err != nil {
			return TaskCommandPlan{}, err
		}
	}
	return TaskCommandPlan{
		State: t, Input: content, Round: &TaskRound{AgentID: target, Instruction: instruction},
		Continuation: &TaskContinuation{
			AdditionalRequests: in.AddModelRequests, ParticipantAgentIDs: in.ParticipantAgentIDs,
			FromRunID: in.FromRunID, FromLatest: in.FromLatest,
		},
	}, nil
}

// ResumeFrom applies the verified immutable commit selected by this command.
// Only an explicit switch to Room files advances the publication baseline.
func (t TaskState) ResumeFrom(choice TaskContinuation, commit string) TaskState {
	if choice.FromLatest {
		t.PreviousDraftCommit, t.BaseSharedCommit = t.CheckpointCommit, commit
	} else if choice.FromRunID == "" {
		return t
	}
	t.CheckpointCommit, t.PublicationRunID = commit, ""
	t.CheckpointRevision++
	return t
}

type TaskReplySource uint8

const (
	TaskMemberReply TaskReplySource = iota + 1
	WorkMemberReply
	ExternalReply
)

type TaskReply struct {
	Source                                 TaskReplySource
	QuestionID, Content                    string
	UserID, SourceEventID, ExternalActorID string
}

func (t TaskState) AwaitingAnswer(id string) bool {
	return t.Status == "waiting_for_person" && t.Question != nil && t.Question.ID == id && t.Question.Answer == ""
}

// PlanAnswer binds a reply to the still-open question. External replies
// retain the original source event as evidence instead of a member Message.
func (t TaskState) PlanAnswer(reply TaskReply) (TaskCommandPlan, error) {
	if !t.AwaitingAnswer(reply.QuestionID) {
		return TaskCommandPlan{}, rejection.New("question_answered", "This question is no longer waiting for an answer.")
	}
	answer, err := TaskInputContent(reply.Content)
	if err != nil {
		return TaskCommandPlan{}, err
	}
	question := *t.Question
	t.Question = &question
	question.Answer = answer
	round := &TaskRound{AgentID: t.CurrentAgentID}
	plan := TaskCommandPlan{State: t, Round: round}
	switch reply.Source {
	case TaskMemberReply, WorkMemberReply:
		plan.Input, question.AnsweredByUserID = answer, reply.UserID
		round.Instruction = "A team member answered the question. Process their answer and continue the original goal."
		if reply.Source == WorkMemberReply {
			round.Instruction = "A team member answered the current question. Continue the authorized goal within its remaining allowance."
		}
	case ExternalReply:
		question.AnswerSourceEventID, question.AnsweredByExternalActorID = reply.SourceEventID, reply.ExternalActorID
		round.Instruction = "An authorized external participant answered the question. Process their answer and continue the original goal."
	default:
		return TaskCommandPlan{}, rejection.New("invalid_task", "Unknown collaboration reply source.")
	}
	return plan, nil
}
