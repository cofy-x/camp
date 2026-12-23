package orchestration

import (
	"slices"

	"github.com/cofy-x/camp/apps/server/internal/rejection"
)

// TaskState is the finite collaboration state. The transaction supplies its
// version, participant snapshots, immutable references and authorized identities.
type TaskState struct {
	WorkItemCompletionAuthorized bool                `json:"workItemCompletionAuthorized,omitempty"`
	WorkItemCompletion           *WorkItemCompletion `json:"workItemCompletion,omitempty"`
	Status                       string              `json:"status"`
	Revision                     int64               `json:"revision"`
	CurrentAgentID               string              `json:"currentAgentId"`
	ActiveRunID                  string              `json:"activeRunId"`
	ActiveAttemptID              string              `json:"activeAttemptId"`
	DraftFence                   int64               `json:"draftFence"`
	BaseSharedCommit             string              `json:"baseSharedCommit"`
	CheckpointCommit             string              `json:"checkpointCommit"`
	CheckpointRevision           int64               `json:"checkpointRevision"`
	PreviousDraftCommit          string              `json:"previousDraftCommit,omitempty"`
	PublishedCommit              string              `json:"publishedCommit"`
	PublicationRunID             string              `json:"publicationRunId,omitempty"`
	Error                        string              `json:"error"`
	Summary                      string              `json:"summary"`
	TurnsUsed                    int                 `json:"turnsUsed"`
	MaxTurns                     int                 `json:"maxTurns"`
	ModelRequestsUsed            int                 `json:"modelRequestsUsed"`
	MaxModelRequests             int                 `json:"maxModelRequests"`
	InputRevision                int64               `json:"inputRevision"`
	InputBytes                   int64               `json:"inputBytes"`
	CoveredInputRevision         int64               `json:"coveredInputRevision"`
	ProcessedInputRevision       int64               `json:"processedInputRevision"`
	Question                     *TaskQuestion       `json:"question,omitempty"`
	Handoff                      string              `json:"handoff"`
	Budget                       ExecutionBudget     `json:"budget"`
}

type TaskQuestion struct {
	ID                        string   `json:"id"`
	Text                      string   `json:"text"`
	Options                   []string `json:"options"`
	Answer                    string   `json:"answer"`
	AnsweredByUserID          string   `json:"answeredByUserId"`
	AnswerSourceEventID       string   `json:"answerSourceEventId,omitempty"`
	AnsweredByExternalActorID string   `json:"answeredByExternalActorId,omitempty"`
}

type WorkItemCompletion struct {
	CriteriaMet bool   `json:"criteriaMet"`
	Reason      string `json:"reason"`
}

type CoordinationIntent struct {
	CallID             string              `json:"callId"`
	Kind               string              `json:"kind"`
	TargetAgentID      string              `json:"targetAgentId,omitempty"`
	Instruction        string              `json:"instruction,omitempty"`
	Question           string              `json:"question,omitempty"`
	Options            []string            `json:"options,omitempty"`
	Summary            string              `json:"summary,omitempty"`
	ArtifactPaths      []string            `json:"artifactPaths"`
	WorkItemCompletion *WorkItemCompletion `json:"workItemCompletion,omitempty"`
}

type TaskOperation struct {
	RequestID            string   `json:"requestId"`
	Revision             int64    `json:"revision"`
	Content              string   `json:"content"`
	QuestionID           string   `json:"questionId"`
	AgentID              string   `json:"agentId"`
	AddTurns             int      `json:"addTurns"`
	AddModelRequests     int      `json:"addModelRequests"`
	FromLatest           bool     `json:"fromLatest"`
	FromRunID            string   `json:"fromRunId,omitempty"`
	RefreshModelSettings bool     `json:"refreshModelSettings,omitempty"`
	ParticipantAgentIDs  []string `json:"participantAgentIds,omitempty"`
}

func (t TaskState) Finished() bool {
	switch t.Status {
	case "completed", "cancelled", "interrupted":
		return true
	}
	return false
}

// Cancelling stops new work immediately. Final accounting waits for the Run.
func (t TaskState) StoppingOrFinished() bool {
	return t.Status == "cancelling" || t.Finished()
}

func (t TaskState) exhausted() bool {
	return t.TurnsUsed >= t.MaxTurns || t.ModelRequestsUsed >= t.MaxModelRequests
}

const (
	TaskTextLimit       = 8192
	DefaultTaskTurns    = 6
	DefaultTaskRequests = 24
)

func taskText(s string, limit int) bool {
	return validText(s, limit, false)
}

func validTaskBudget(b ExecutionBudget) bool {
	return b.MaxTokens > 0 && b.MaxSteps > 0 && b.TimeoutSeconds > 0
}

func ValidateTaskGoal(goal string, b ExecutionBudget) error {
	if !taskText(goal, TaskTextLimit) {
		return rejection.New("invalid_task", "Provide a collaboration goal of at most 8192 bytes.")
	}
	if !validTaskBudget(b) {
		return rejection.New("invalid_task", "Configure a valid execution budget.")
	}
	return nil
}

func ValidateTaskParticipants(ids []string) error {
	if len(ids) < 1 || len(ids) > 8 {
		return rejection.New("invalid_task", "Choose between one and eight room agents.")
	}
	for i, id := range ids {
		if slices.Contains(ids[:i], id) {
			return rejection.New("invalid_task", "Each participant must be unique.")
		}
	}
	return nil
}

type TaskGrant struct {
	Goal, FirstAgentID         string
	ParticipantAgentIDs        []string
	Budget                     ExecutionBudget
	MaxTurns, MaxModelRequests int
}

// Admit creates a finite grant. Resolution of the current participant routes
// and the shared baseline must succeed inside the admission transaction.
func (g TaskGrant) Admit(base string) (TaskState, error) {
	if err := ValidateTaskGoal(g.Goal, g.Budget); err != nil {
		return TaskState{}, err
	}
	if g.MaxTurns < 1 || g.MaxModelRequests < 1 {
		return TaskState{}, rejection.New("invalid_task", "Provide a goal and finite execution allowance.")
	}
	if err := ValidateTaskParticipants(g.ParticipantAgentIDs); err != nil {
		return TaskState{}, err
	}
	if !slices.Contains(g.ParticipantAgentIDs, g.FirstAgentID) {
		return TaskState{}, rejection.New("invalid_task", "Choose the first agent from the approved participants.")
	}
	return TaskState{
		Status: "queued", Revision: 1, CurrentAgentID: g.FirstAgentID,
		BaseSharedCommit: base, CheckpointCommit: base, Budget: g.Budget,
		MaxTurns: g.MaxTurns, MaxModelRequests: g.MaxModelRequests,
	}, nil
}

type TaskRound struct{ AgentID, Instruction string }

// Queue freezes the next step, including the intended recipient and handoff
// when the allowance runs out. Waiting never spends a turn.
func (t TaskState) Queue(round TaskRound, participants []string, runID string) (TaskState, error) {
	if !slices.Contains(participants, round.AgentID) {
		return t, rejection.New("invalid_task", "The next agent is not an approved participant.")
	}
	t.CurrentAgentID, t.Handoff = round.AgentID, round.Instruction
	if t.exhausted() {
		t.Status, t.Error, t.ActiveRunID = "needs_attention", "The approved collaboration budget is exhausted. Add a finite allowance to continue.", ""
		return t, nil
	}
	t.Status, t.ActiveRunID, t.ActiveAttemptID, t.Error = "queued", runID, "", ""
	return t, nil
}

func (t TaskState) ReserveAttempt(runID, attemptID string) (TaskState, error) {
	if t.Status != "queued" || t.ActiveRunID != runID || t.ActiveAttemptID != "" {
		return t, rejection.New("stale_attempt", "The collaboration is not waiting for this round.")
	}
	if t.exhausted() {
		return t, rejection.New("task_budget_exhausted", "The collaboration requires additional authorization.")
	}
	t.TurnsUsed++
	t.DraftFence++
	t.ActiveAttemptID, t.Status = attemptID, "running"
	return t, nil
}

type TaskAttempt struct {
	RunID, AttemptID            string
	WriterFence                 int64
	InputCommit, BaselineCommit string
}

func (t TaskState) ValidateAttempt(a TaskAttempt, allowCancelled bool) error {
	if t.ActiveRunID != a.RunID || t.ActiveAttemptID != a.AttemptID || t.DraftFence != a.WriterFence {
		return rejection.New("stale_attempt", "The collaboration execution fence is no longer current.")
	}
	if t.CheckpointCommit != a.InputCommit || a.BaselineCommit != a.InputCommit {
		return rejection.New("stale_attempt", "The collaboration draft changed before this result.")
	}
	if !allowCancelled && t.Status != "running" {
		return rejection.New("run_cancelled", "This collaboration no longer authorizes execution.")
	}
	return nil
}

func (t TaskState) ChargeModelRequest() (TaskState, error) {
	if t.ModelRequestsUsed >= t.MaxModelRequests {
		return t, rejection.New("task_budget_exhausted", "The collaboration model request allowance is exhausted.")
	}
	t.ModelRequestsUsed++
	return t, nil
}

// TaskTransition specifies the writes that accompany a new state. A terminal
// result is recorded on the parent Work only after the notice is persisted.
type TaskTransition struct {
	State TaskState
	Round *TaskRound
}

type TaskNotice struct{ Kind, Text string }

func (t TaskState) Pause(reason string) TaskTransition {
	t.Status, t.Error, t.ActiveRunID = "needs_attention", reason, ""
	return TaskTransition{State: t}
}

func (t TaskState) Cancel(reason string) TaskTransition {
	t.Error = reason
	if t.ActiveRunID != "" {
		t.Status = "cancelling"
	} else {
		t.Status = "cancelled"
	}
	return TaskTransition{State: t}
}

func (t TaskState) Complete() TaskTransition {
	t.Status, t.PublishedCommit, t.Error = "completed", t.CheckpointCommit, ""
	return TaskTransition{State: t}
}

// Notice describes the observable effect of settling or pausing a round.
// Ordinary input appends and queued transitions do not emit notices.
func (t TaskState) Notice() *TaskNotice {
	switch t.Status {
	case "completed":
		return &TaskNotice{Kind: "task_finished", Text: "Collaboration completed. " + t.Summary}
	case "interrupted", "needs_attention":
		return &TaskNotice{Kind: "task_attention", Text: t.Error}
	case "waiting_for_person":
		if t.Question != nil {
			return &TaskNotice{Kind: "task_question", Text: t.Question.Text}
		}
	}
	return nil
}
