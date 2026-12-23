package orchestration

import (
	"slices"
	"strings"

	"github.com/cofy-x/camp/apps/server/internal/rejection"
)

// TaskRoundResult contains only the frozen Run facts used to settle a round.
// The storage adapter verifies current execution authority inside the transaction.
type TaskRoundResult struct {
	RunID, AgentID, Status, Error string
	InputAfter, InputThrough      int64
	ResultCommit                  string
	Writer                        bool
	Intent                        *CoordinationIntent
}

// Settle advances the observed input frontier for every settled attempt. Only
// successful, contiguous rounds can consume inputs or replace a checkpoint.
func (t TaskState) Settle(r TaskRoundResult, participants []string, questionID string) (TaskTransition, error) {
	if t.ActiveRunID != r.RunID || r.RunID == "" {
		return TaskTransition{}, rejection.New("stale_attempt", "This collaboration has a different active round.")
	}
	t.ActiveRunID, t.ActiveAttemptID = "", ""
	t.ProcessedInputRevision = max(t.ProcessedInputRevision, r.InputThrough)
	if t.Status == "cancelling" {
		if r.Status == "interrupted" {
			t.Status, t.Error = "interrupted", r.Error
			return TaskTransition{State: t}, nil
		}
		return t.Cancel(""), nil
	}
	if r.Status != "succeeded" {
		reason := r.Error
		if reason == "" {
			reason = "The last execution did not complete. Review its details before explicitly continuing."
		}
		return t.Pause(reason), nil
	}
	if err := t.validateIntent(r.Intent, r.Writer, participants); err != nil {
		return TaskTransition{}, err
	}
	if r.InputAfter != t.CoveredInputRevision || r.InputThrough < r.InputAfter || r.InputThrough > t.InputRevision {
		return TaskTransition{}, rejection.New("stale_attempt", "The successful input batch is not the next contiguous range.")
	}
	t.CoveredInputRevision = r.InputThrough
	if r.ResultCommit != "" {
		t.CheckpointCommit = r.ResultCommit
	}
	t.CheckpointRevision++
	intent := r.Intent
	switch intent.Kind {
	case "handoff":
		return TaskTransition{State: t, Round: &TaskRound{AgentID: intent.TargetAgentID, Instruction: intent.Instruction}}, nil
	case "ask_person":
		t.Status = "waiting_for_person"
		t.Question = &TaskQuestion{ID: questionID, Text: intent.Question, Options: append([]string{}, intent.Options...)}
		return TaskTransition{State: t}, nil
	case "finish":
		t.Summary = intent.Summary
		if t.InputRevision > r.InputThrough {
			return TaskTransition{State: t, Round: &TaskRound{AgentID: r.AgentID, Instruction: "New task inputs arrived during execution. Process all pending inputs before finishing."}}, nil
		}
		t.Status, t.PublicationRunID, t.WorkItemCompletion = "publishing", r.RunID, intent.WorkItemCompletion
		return TaskTransition{State: t}, nil
	}
	return TaskTransition{}, rejection.New("invalid_intent", "Unknown collaboration intent.")
}

func (t TaskState) validateIntent(i *CoordinationIntent, writer bool, participants []string) error {
	if i == nil || !taskText(i.CallID, 128) || len(i.ArtifactPaths) > 128 {
		return rejection.New("invalid_intent", "A successful collaboration round requires one durable coordination intent.")
	}
	if i.WorkItemCompletion != nil && (i.Kind != "finish" || !t.WorkItemCompletionAuthorized || !taskText(i.WorkItemCompletion.Reason, 8192)) {
		return rejection.New("invalid_intent", "A completion judgment requires its original Work authorization and a bounded reason.")
	}
	if i.Kind == "finish" && t.WorkItemCompletionAuthorized && i.WorkItemCompletion == nil {
		return rejection.New("invalid_intent", "State whether the authorized Work completion criteria were met and provide the evidence.")
	}
	for _, p := range i.ArtifactPaths {
		if !validTaskPath(p) {
			return rejection.New("invalid_intent", "Artifact paths must be relative workspace files.")
		}
	}
	switch i.Kind {
	case "handoff":
		if !slices.Contains(participants, i.TargetAgentID) || !taskText(i.Instruction, TaskTextLimit) {
			return rejection.New("invalid_intent", "Handoff requires an approved participant and an instruction.")
		}
	case "ask_person":
		if !taskText(i.Question, TaskTextLimit) || len(i.Options) > 8 {
			return rejection.New("invalid_intent", "A question must be nonempty with at most eight options.")
		}
		for _, option := range i.Options {
			if !taskText(option, 512) {
				return rejection.New("invalid_intent", "Question options must be short nonempty text.")
			}
		}
	case "finish":
		if !taskText(i.Summary, 32<<10) {
			return rejection.New("invalid_intent", "A finish intent requires a result summary.")
		}
		if !writer && t.CheckpointCommit != t.BaseSharedCommit {
			return rejection.New("invalid_intent", "A writer must run final checks before publishing this draft.")
		}
	default:
		return rejection.New("invalid_intent", "Unknown collaboration intent.")
	}
	return nil
}
func validTaskPath(p string) bool {
	return taskText(p, 4096) && p != "." && !strings.HasPrefix(p, "/") && !strings.ContainsAny(p, "\\\x00") && !slices.Contains(strings.Split(p, "/"), "..") && !strings.Contains(p, "//")
}
