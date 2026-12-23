package orchestration

import (
	"errors"
	"testing"

	"github.com/cofy-x/camp/apps/server/internal/rejection"
)

func expectTaskRejection(t *testing.T, err error, code string) {
	t.Helper()
	var denied *rejection.Error
	if !errors.As(err, &denied) || denied.Code != code {
		t.Fatalf("want %s, got %v", code, err)
	}
}

func TestTaskFiniteGrantAndExecutionFence(t *testing.T) {
	grant := TaskGrant{Goal: "Review", FirstAgentID: "writer", ParticipantAgentIDs: []string{"writer", "reviewer"},
		Budget: ExecutionBudget{MaxTokens: 100, MaxSteps: 4, TimeoutSeconds: 30}, MaxTurns: 1, MaxModelRequests: 1}
	initial, err := grant.Admit("base")
	if err != nil {
		t.Fatal(err)
	}
	grant.ParticipantAgentIDs = []string{"writer", "writer"}
	_, err = grant.Admit("base")
	expectTaskRejection(t, err, "invalid_task")
	agents := []string{"writer", "reviewer"}
	queued, err := initial.Queue(TaskRound{AgentID: "writer", Instruction: "Prepare"}, agents, "run")
	if err != nil || queued.TurnsUsed != 0 || queued.DraftFence != 0 {
		t.Fatal(queued, err)
	}
	running, err := queued.ReserveAttempt("run", "attempt")
	if err != nil || running.TurnsUsed != 1 || running.DraftFence != 1 {
		t.Fatal(running, err)
	}
	_, err = running.ReserveAttempt("run", "attempt")
	expectTaskRejection(t, err, "stale_attempt")
	attempt := TaskAttempt{RunID: "run", AttemptID: "attempt", WriterFence: 1, InputCommit: "base", BaselineCommit: "base"}
	if err := running.ValidateAttempt(attempt, false); err != nil {
		t.Fatal(err)
	}
	cancelling := running.Cancel("stop").State
	expectTaskRejection(t, cancelling.ValidateAttempt(attempt, false), "run_cancelled")
	if err := cancelling.ValidateAttempt(attempt, true); err != nil {
		t.Fatal(err)
	}
	attempt.InputCommit = "replaced"
	expectTaskRejection(t, cancelling.ValidateAttempt(attempt, true), "stale_attempt")
	charged, err := running.ChargeModelRequest()
	if err != nil || charged.ModelRequestsUsed != 1 {
		t.Fatal(charged, err)
	}
	_, err = charged.ChargeModelRequest()
	expectTaskRejection(t, err, "task_budget_exhausted")
}

func TestTaskAnswerAttributionAndFirstSubmission(t *testing.T) {
	waiting := TaskState{Status: "waiting_for_person", CurrentAgentID: "writer", Question: &TaskQuestion{ID: "question", Text: "Who?"}}
	for _, source := range []TaskReplySource{TaskMemberReply, WorkMemberReply, ExternalReply} {
		reply := TaskReply{Source: source, QuestionID: "question", Content: "  Pat  ", UserID: "member", SourceEventID: "event", ExternalActorID: "external"}
		plan, err := waiting.PlanAnswer(reply)
		if err != nil || plan.Round == nil || plan.Round.AgentID != "writer" || plan.State.Question.Answer != "Pat" || waiting.Question.Answer != "" {
			t.Fatal(source, plan, err)
		}
		q := plan.State.Question
		if source == ExternalReply {
			if plan.Input != "" || q.AnsweredByUserID != "" || q.AnswerSourceEventID != "event" || q.AnsweredByExternalActorID != "external" {
				t.Fatal(plan)
			}
		} else if plan.Input != "Pat" || q.AnsweredByUserID != "member" || q.AnswerSourceEventID != "" || q.AnsweredByExternalActorID != "" {
			t.Fatal(plan)
		}
		_, err = plan.State.PlanAnswer(reply)
		expectTaskRejection(t, err, "question_answered")
	}
}

func TestTaskHandoffPausesAndExplicitContinuationRestoresOnlyApprovedCapacity(t *testing.T) {
	running := TaskState{Status: "running", ActiveRunID: "run", ActiveAttemptID: "attempt", CurrentAgentID: "writer", TurnsUsed: 2, MaxTurns: 2, ModelRequestsUsed: 4, MaxModelRequests: 4, Revision: 7, BaseSharedCommit: "base", CheckpointCommit: "draft"}
	agents := []string{"writer", "reviewer"}
	result := TaskRoundResult{RunID: "run", Status: "succeeded", Intent: &CoordinationIntent{CallID: "step", Kind: "handoff", TargetAgentID: "reviewer", Instruction: "Verify the report."}}
	settled, err := running.Settle(result, agents, "")
	if err != nil || settled.Round == nil {
		t.Fatal(settled, err)
	}
	paused, err := settled.State.Queue(*settled.Round, agents, "unused")
	if err != nil || paused.ActiveRunID != "" || paused.CurrentAgentID != "reviewer" || paused.Notice().Kind != "task_attention" {
		t.Fatal(paused, err)
	}
	model := ExecutionBudget{Model: "current", RuntimeKey: "configured", MaxTokens: 100, MaxSteps: 5, TimeoutSeconds: 60}
	command := TaskCommand{Kind: TaskContinue, Operation: TaskOperation{Revision: 7, AddTurns: 1, AddModelRequests: 2, RefreshModelSettings: true, FromRunID: "capture"}, CurrentModel: &model}
	_, err = paused.PlanCommand(command)
	expectTaskRejection(t, err, "forbidden")
	command.Actor = TaskActor{ID: "member", Enabled: true}
	command.RequesterID = "another"
	_, err = paused.PlanCommand(command)
	expectTaskRejection(t, err, "forbidden")
	command.Actor.Role = "admin"
	plan, err := paused.PlanCommand(command)
	if err != nil || *plan.Round != *settled.Round || plan.State.Budget != model || plan.Continuation.AdditionalRequests != 2 {
		t.Fatal(plan, err)
	}
	if plan.State.MaxTurns != 3 || plan.State.MaxModelRequests != 6 || plan.State.TurnsUsed != 2 || plan.State.ModelRequestsUsed != 4 || paused.MaxTurns != 2 {
		t.Fatal(plan.State)
	}
	capture := plan.State.ResumeFrom(*plan.Continuation, "partial")
	if capture.BaseSharedCommit != "base" || capture.CheckpointCommit != "partial" || capture.PreviousDraftCommit != "" {
		t.Fatal(capture)
	}
	command.Operation.FromLatest = true
	_, err = paused.PlanCommand(command)
	expectTaskRejection(t, err, "invalid_task_recovery")
	command.Operation.FromRunID = ""
	plan, err = paused.PlanCommand(command)
	if err != nil {
		t.Fatal(err)
	}
	latest := plan.State.ResumeFrom(*plan.Continuation, "head")
	if latest.BaseSharedCommit != "head" || latest.CheckpointCommit != "head" || latest.PreviousDraftCommit != "draft" {
		t.Fatal(latest)
	}
}

func TestTaskSettlementRequiresContiguousCoverageAndExplicitCompletionAuthority(t *testing.T) {
	running := TaskState{Status: "running", ActiveRunID: "run", DraftFence: 3, InputRevision: 5, CoveredInputRevision: 2, CheckpointCommit: "draft", BaseSharedCommit: "base", WorkItemCompletionAuthorized: true}
	result := TaskRoundResult{RunID: "run", AgentID: "writer", Status: "succeeded", InputAfter: 2, InputThrough: 4, ResultCommit: "updated", Writer: true, Intent: &CoordinationIntent{CallID: "decision", Kind: "finish", Summary: "Checked the report.", WorkItemCompletion: &WorkItemCompletion{CriteriaMet: true, Reason: "All sections are present."}}}
	next, err := running.Settle(result, nil, "")
	if err != nil || next.Round == nil || next.State.CoveredInputRevision != 4 || next.State.CheckpointCommit != "updated" || next.State.WorkItemCompletion != nil || next.State.PublicationRunID != "" {
		t.Fatal(next, err)
	}
	result.InputThrough = 5
	publish, err := running.Settle(result, nil, "")
	if err != nil || publish.Round != nil || publish.State.WorkItemCompletion == nil || publish.State.Reconcile(true) != TaskPublish {
		t.Fatal(publish, err)
	}
	publication, err := publish.State.PlanPublication(result.RunID, result.Status, result.Intent)
	if err != nil || publication == nil || publication.BaseCommit != "base" || publication.Commit != "updated" {
		t.Fatal(publication, err)
	}
	_, err = publish.State.PlanPublication("different", result.Status, result.Intent)
	expectTaskRejection(t, err, "invalid_task")
	late := publish.State
	late.InputRevision++
	if late.Reconcile(true) != TaskProcessInputs || late.Reconcile(false) != TaskPause {
		t.Fatal(late)
	}
	conflict := publish.State.PublicationConflict().State
	if conflict.Reconcile(true) != TaskStable || conflict.Reconcile(false) != TaskStable || conflict.PublishedCommit != "" || conflict.CheckpointCommit != "updated" {
		t.Fatal(conflict)
	}
	for _, tc := range []struct {
		name, code string
		change     func(*TaskState, *TaskRoundResult)
	}{
		{"stale Run", "stale_attempt", func(s *TaskState, r *TaskRoundResult) { r.RunID = "another" }},
		{"gap", "stale_attempt", func(s *TaskState, r *TaskRoundResult) { r.InputAfter++ }},
		{"future", "stale_attempt", func(s *TaskState, r *TaskRoundResult) { r.InputThrough++ }},
		{"reader", "invalid_intent", func(s *TaskState, r *TaskRoundResult) { r.Writer = false }},
		{"missing judgment", "invalid_intent", func(s *TaskState, r *TaskRoundResult) { r.Intent.WorkItemCompletion = nil }},
		{"unapproved judgment", "invalid_intent", func(s *TaskState, r *TaskRoundResult) { s.WorkItemCompletionAuthorized = false }},
		{"invalid path", "invalid_intent", func(s *TaskState, r *TaskRoundResult) { r.Intent.ArtifactPaths = []string{"../report"} }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s, r, intent := running, result, *result.Intent
			r.Intent = &intent
			tc.change(&s, &r)
			_, err := s.Settle(r, nil, "")
			expectTaskRejection(t, err, tc.code)
		})
	}
}

func TestTaskCancellationSettlesWithoutConsumingInputsOrPublishing(t *testing.T) {
	running := TaskState{Status: "running", ActiveRunID: "run", ActiveAttemptID: "attempt", InputRevision: 4, CoveredInputRevision: 1, CheckpointCommit: "draft"}
	stopping := running.Cancel("requested").State
	if stopping.Finished() || stopping.Reconcile(true) != TaskStable {
		t.Fatal(stopping)
	}
	for _, status := range []string{"interrupted", "failed", "succeeded"} {
		result := TaskRoundResult{RunID: "run", Status: status, InputAfter: 1, InputThrough: 4, ResultCommit: "unaccepted", Error: "cleanup uncertain"}
		step, err := stopping.Settle(result, nil, "")
		final := step.State
		if err != nil || !final.Finished() || final.CoveredInputRevision != 1 || final.ProcessedInputRevision != 4 || final.CheckpointCommit != "draft" || final.ActiveRunID != "" || final.ActiveAttemptID != "" || step.Round != nil {
			t.Fatal(final, err)
		}
		if status == "interrupted" {
			if final.Status != "interrupted" || final.Notice().Text != result.Error {
				t.Fatal(final)
			}
		} else if final.Status != "cancelled" || final.Notice() != nil || final.Error != "" {
			t.Fatal(final)
		}
	}
}
