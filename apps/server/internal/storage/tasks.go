package storage

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"strings"

	"github.com/cofy-x/camp/apps/server/internal/orchestration"
	"github.com/cofy-x/camp/apps/server/internal/rejection"
	"github.com/cofy-x/camp/apps/server/internal/runfiles"
	"github.com/cofy-x/camp/apps/server/internal/storage/internal/sqlgen"
)

func taskSnapshot(raw string) (CollaborationTask, error) {
	var t CollaborationTask
	err := json.Unmarshal([]byte(raw), &t)
	t.Inputs = nil
	return t, err
}

func getTask(ctx context.Context, q *sqlgen.Queries, id string) (CollaborationTask, error) {
	raw, err := q.GetTask(ctx, id)
	if err != nil {
		return CollaborationTask{}, missing(err, "The collaboration")
	}
	return taskSnapshot(raw)
}

// GetTask reads only bounded task metadata. Inputs belong to the log.
func (s *Store) GetTask(ctx context.Context, id string) (CollaborationTask, error) {
	return getTask(ctx, s.queries(), id)
}

func taskRows(rows []string, err error) ([]CollaborationTask, error) {
	out := make([]CollaborationTask, 0, len(rows))
	if err != nil {
		return out, err
	}
	for _, raw := range rows {
		t, e := taskSnapshot(raw)
		if e != nil {
			return nil, e
		}
		out = append(out, t)
	}
	return out, nil
}

func (s *Store) ListRoomTasks(ctx context.Context, room string) ([]CollaborationTask, error) {
	if _, err := s.GetRoom(ctx, room); err != nil {
		return nil, err
	}
	return taskRows(s.queries().ListRoomTasks(ctx, room))
}

func (s *Store) ListReconcileTaskIDs(ctx context.Context) ([]string, error) {
	return s.queries().ListReconcileTaskIDs(ctx)
}

func (s *Store) ListTaskRuns(ctx context.Context, id string) ([]Run, error) {
	if _, err := s.GetTask(ctx, id); err != nil {
		return nil, err
	}
	rows, err := s.queries().ListTaskRuns(ctx, id)
	if err != nil {
		return nil, err
	}
	return runsFromSnapshots(rows)
}

func saveTask(ctx context.Context, q *sqlgen.Queries, t *CollaborationTask) error {
	t.Revision++
	t.UpdatedAt = now()
	snapshot := *t
	snapshot.Inputs = nil
	raw, err := json.Marshal(snapshot)
	if err != nil {
		return err
	}
	if err = q.SaveTask(ctx, sqlgen.SaveTaskParams{ID: t.ID, Status: t.Status, Revision: t.Revision, Snapshot: string(raw), UpdatedAt: t.UpdatedAt}); err != nil {
		return err
	}
	return event(ctx, q, "task.updated", t.RoomID, t.ID)
}

func taskReceipt(ctx context.Context, q *sqlgen.Queries, scope, request string, in any) (CollaborationTask, bool, string, error) {
	if !validText(request, 128, false) {
		return CollaborationTask{}, false, "", problem("invalid_task", "A stable request ID is required.")
	}
	raw, _ := json.Marshal(in)
	hash := remoteHash(raw)
	old, err := q.GetTaskRequest(ctx, sqlgen.GetTaskRequestParams{UserID: actorID(ctx), Scope: scope, RequestID: request})
	if errors.Is(err, sql.ErrNoRows) {
		return CollaborationTask{}, false, hash, nil
	}
	if err != nil {
		return CollaborationTask{}, false, hash, err
	}
	if old.RequestHash != hash {
		return CollaborationTask{}, false, hash, problem("request_conflict", "This request ID belongs to different task content.")
	}
	t, err := taskSnapshot(old.Result)
	return t, true, hash, err
}

func saveTaskReceipt(ctx context.Context, q *sqlgen.Queries, scope, request, hash string, t CollaborationTask) error {
	t.Inputs = nil
	raw, err := json.Marshal(t)
	if err != nil {
		return err
	}
	return q.SaveTaskRequest(ctx, sqlgen.SaveTaskRequestParams{UserID: actorID(ctx), Scope: scope, RequestID: request, RequestHash: hash, Result: string(raw)})
}

func taskParticipants(ctx context.Context, q *sqlgen.Queries, room sqlgen.Room, ids []string) ([]TaskParticipant, error) {
	if err := orchestration.ValidateTaskParticipants(ids); err != nil {
		return nil, err
	}
	return resolveTaskParticipants(ctx, q, room, ids)
}

func resolveTaskParticipants(ctx context.Context, q *sqlgen.Queries, room sqlgen.Room, ids []string) ([]TaskParticipant, error) {
	out := make([]TaskParticipant, 0, len(ids))
	for _, id := range ids {
		a, err := q.GetAgent(ctx, id)
		if err != nil || !a.Enabled {
			return nil, problem("agent_unavailable", "A collaboration participant is unavailable.")
		}
		if _, err = q.GetMembership(ctx, sqlgen.GetMembershipParams{RoomID: room.ID, AgentID: id}); err != nil {
			return nil, problem("agent_unavailable", "Share each participating agent into this room first.")
		}
		agent := agentRow(a)
		runner, err := resolveAgentRunner(ctx, q, room, agent)
		if err != nil {
			return nil, taskRunnerError(agent.Name, err)
		}
		out = append(out, TaskParticipant{Agent: agent, RunnerID: runner.ID, RunnerName: runner.Name})
	}
	return out, nil
}

func taskRunnerError(agent string, err error) error {
	var denied *rejection.Error
	if errors.As(err, &denied) {
		return problem(denied.Code, agent+" — "+denied.Message)
	}
	return err
}

func taskParticipant(t CollaborationTask, id string) (TaskParticipant, bool) {
	for _, p := range t.Participants {
		if p.Agent.ID == id {
			return p, true
		}
	}
	return TaskParticipant{}, false
}

func (s *Store) CreateTask(ctx context.Context, roomID string, in CreateTaskInput, b orchestration.ExecutionBudget) (out CollaborationTask, err error) {
	in.Goal = strings.TrimSpace(in.Goal)
	if err := orchestration.ValidateTaskGoal(in.Goal, b); err != nil {
		return out, err
	}
	err = s.transaction(ctx, func(tx *sql.Tx) error {
		q := sqlgen.New(tx)
		if e := requireActor(ctx, q, false); e != nil {
			return e
		}
		scope := "create:" + roomID
		old, replay, hash, e := taskReceipt(ctx, q, scope, in.RequestID, in)
		if e != nil {
			return e
		}
		if replay {
			out = old
			return nil
		}
		var sourceEvent GitHubEvent
		if in.SourceEventID != "" {
			if e = githubActor(ctx, q, false); e != nil {
				return e
			}
			sourceEvent, e = pendingGitHubEvent(ctx, q, roomID, in.SourceEventID)
			if e != nil {
				return e
			}
		}
		user, _ := UserFromContext(ctx)
		out, e = createTaskTx(ctx, q, roomID, in, b, taskCreation{RequesterUserID: user.ID, OriginAuthorKind: "user", OriginAuthorUserID: user.ID, OriginAuthorName: user.Name, MaxTurns: orchestration.DefaultTaskTurns, MaxModelRequests: orchestration.DefaultTaskRequests})
		if e != nil {
			return e
		}
		if in.SourceEventID != "" {
			if e = acceptGitHubEvent(ctx, q, &out, sourceEvent); e != nil {
				return e
			}
			if e = markAutomationManualDecision(ctx, q, in.SourceEventID, out.ID); e != nil {
				return e
			}
		}
		if e = enqueueTaskRound(ctx, q, &out, in.FirstAgentID, in.Goal); e != nil {
			return e
		}
		if e = saveTask(ctx, q, &out); e != nil {
			return e
		}
		if e = recordTaskAdmission(ctx, q, out, orchestration.TaskStart, orchestration.RequestRef{Scope: scope, ID: in.RequestID, Hash: hash}, out.OriginMessageID); e != nil {
			return e
		}
		return saveTaskReceipt(ctx, q, scope, in.RequestID, hash, out)
	})
	return out, err
}

type taskCreation struct {
	RequesterUserID, OriginAuthorKind, OriginAuthorUserID, OriginAuthorName string
	MaxTurns, MaxModelRequests                                              int
}

// createTaskTx freezes the grant and creates its visible origin. Callers append
// initial evidence and enqueue the first round in this same transaction.
func createTaskTx(ctx context.Context, q *sqlgen.Queries, roomID string, in CreateTaskInput, b orchestration.ExecutionBudget, grant taskCreation) (out CollaborationTask, err error) {
	requester, e := q.GetUser(ctx, grant.RequesterUserID)
	if e != nil || !requester.Enabled {
		return out, problem("forbidden", "The collaboration requester is unavailable.")
	}
	if grant.OriginAuthorKind == "user" && grant.OriginAuthorUserID == requester.ID && grant.OriginAuthorName == "" {
		// Snapshot only a known new origin; never reinterpret historical names
		// or attribute automatic work to its policy owner.
		grant.OriginAuthorName = requester.Name
	}
	room, e := q.GetRoom(ctx, roomID)
	if e != nil {
		return out, missing(e, "The room")
	}
	resource, e := q.GetResource(ctx, room.ResourceID)
	if e != nil {
		return out, e
	}
	state, err := (orchestration.TaskGrant{
		Goal: in.Goal, FirstAgentID: in.FirstAgentID, ParticipantAgentIDs: in.ParticipantAgentIDs, Budget: b,
		MaxTurns: grant.MaxTurns, MaxModelRequests: grant.MaxModelRequests,
	}).Admit(resource.CurrentCommit)
	if err != nil {
		return out, err
	}
	participants, e := resolveTaskParticipants(ctx, q, room, in.ParticipantAgentIDs)
	if e != nil {
		return out, e
	}
	refs, e := snapshotReferences(ctx, q, roomID, in.References)
	if e != nil {
		return out, e
	}
	if in.ThreadRootID != "" {
		m, e := q.GetMessage(ctx, in.ThreadRootID)
		if e != nil || m.RoomID != roomID || m.ThreadRootID.Valid {
			return out, problem("invalid_task", "Choose a top-level message in this room.")
		}
	}
	stamp := now()
	out = CollaborationTask{
		TaskState: state, ID: newID(), RoomID: roomID, ThreadRootID: in.ThreadRootID, ResourceID: resource.ID,
		RequestedByUserID: grant.RequesterUserID, Goal: in.Goal, Participants: participants,
		Environment: json.RawMessage(resource.Environment), References: refs, CreatedAt: stamp, UpdatedAt: stamp,
	}
	seq, e := q.NextMessageSequence(ctx, roomID)
	if e != nil {
		return out, e
	}
	m := Message{ID: newID(), TaskID: out.ID, RoomID: roomID, ThreadRootID: in.ThreadRootID, Seq: seq, AuthorKind: grant.OriginAuthorKind, AuthorUserID: grant.OriginAuthorUserID, AuthorName: grant.OriginAuthorName, Content: in.Goal, References: refs, CreatedAt: stamp, UpdatedAt: stamp}
	out.OriginMessageID = m.ID
	out.SourceEventID = in.SourceEventID
	if out.ThreadRootID == "" {
		out.ThreadRootID = m.ID
	}
	if e = insertMessage(ctx, q, m, ""); e != nil {
		return out, e
	}
	raw, _ := json.Marshal(out)
	if e = q.CreateTask(ctx, sqlgen.CreateTaskParams{ID: out.ID, RoomID: roomID, RequestedByUserID: out.RequestedByUserID, Status: out.Status, Revision: out.Revision, Snapshot: string(raw), CreatedAt: stamp, UpdatedAt: stamp}); e != nil {
		return out, e
	}
	return out, nil
}

// Queue creation does not consume a round or hold a writer lease. The fixed
// participant and routing snapshot is reauthorized when execution begins.
func enqueueTaskRound(ctx context.Context, q *sqlgen.Queries, t *CollaborationTask, agentID, instruction string) error {
	round := orchestration.TaskRound{AgentID: agentID, Instruction: instruction}
	state, err := t.Queue(round, taskAgentIDs(*t), newID())
	if err != nil {
		return err
	}
	t.TaskState = state
	if state.ActiveRunID == "" {
		return nil
	}
	p, _ := taskParticipant(*t, agentID)
	origin := t.OriginMessageID
	if t.TurnsUsed > 0 {
		seq, e := q.NextMessageSequence(ctx, t.RoomID)
		if e != nil {
			return e
		}
		m := Message{ID: newID(), TaskID: t.ID, RoomID: t.RoomID, ThreadRootID: t.ThreadRootID, Seq: seq, AuthorKind: "system", Content: "Next: " + p.Agent.Name + ". " + instruction, CreatedAt: now(), UpdatedAt: now()}
		if e = insertMessage(ctx, q, m, ""); e != nil {
			return e
		}
		origin = m.ID
	}
	b := t.Budget
	r := Run{TaskID: t.ID, InputCommit: t.CheckpointCommit, TaskInputRevision: t.InputRevision, RequestedByUserID: t.RequestedByUserID, RunnerID: p.RunnerID, RunnerName: p.RunnerName, ID: state.ActiveRunID, RoomID: t.RoomID, ThreadRootID: t.ThreadRootID, OriginMessageID: origin, AgentID: agentID, AgentSnapshot: p.Agent, ResourceID: t.ResourceID, Environment: t.Environment, Prompt: truncateUTF8(instruction, MaxRunPromptSize), Status: "queued", CreatedAt: now(), UpdatedAt: now(), Model: b.Model, RuntimeKey: b.RuntimeKey, MaxTokens: b.MaxTokens, MaxSteps: b.MaxSteps, TimeoutSeconds: b.TimeoutSeconds, References: t.References, Files: []runfiles.File{}, Checks: json.RawMessage(`[]`)}
	if err := authorizeRunExecution(ctx, q, r); err != nil {
		return err
	}
	if err := createRun(ctx, q, r); err != nil {
		return err
	}
	return event(ctx, q, "run.queued", r.RoomID, r.ID)
}

func taskAgentIDs(t CollaborationTask) []string {
	ids := make([]string, len(t.Participants))
	for i, participant := range t.Participants {
		ids[i] = participant.Agent.ID
	}
	return ids
}

func taskActor(ctx context.Context, q *sqlgen.Queries) (orchestration.TaskActor, error) {
	u, err := q.GetUser(ctx, actorID(ctx))
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return orchestration.TaskActor{}, err
	}
	return orchestration.TaskActor{ID: u.ID, Role: u.Role, Enabled: u.Enabled}, nil
}

func taskManage(ctx context.Context, q *sqlgen.Queries, t CollaborationTask) error {
	actor, err := taskActor(ctx, q)
	if err != nil {
		return err
	}
	return actor.RequireManagement(t.RequestedByUserID)
}

func (s *Store) OperateTask(ctx context.Context, id, action string, in orchestration.TaskOperation) (out CollaborationTask, err error) {
	return s.operateTask(ctx, id, action, in, nil)
}

// OperateTaskWithModel applies trusted current settings only when the requester
// explicitly refreshes the model for future rounds. Earlier Runs stay immutable.
func (s *Store) OperateTaskWithModel(ctx context.Context, id, action string, in orchestration.TaskOperation, model orchestration.ExecutionBudget) (CollaborationTask, error) {
	return s.operateTask(ctx, id, action, in, &model)
}

func (s *Store) operateTask(ctx context.Context, id, action string, in orchestration.TaskOperation, model *orchestration.ExecutionBudget) (out CollaborationTask, err error) {
	err = s.transaction(ctx, func(tx *sql.Tx) error {
		q := sqlgen.New(tx)
		if e := requireActor(ctx, q, false); e != nil {
			return e
		}
		scope := action + ":" + id
		old, replay, hash, e := taskReceipt(ctx, q, scope, in.RequestID, in)
		if e != nil {
			return e
		}
		if replay {
			out = old
			return nil
		}
		out, e = getTask(ctx, q, id)
		if e != nil {
			return e
		}
		kind := orchestration.Kind("task." + action)
		command := orchestration.TaskCommand{
			Kind: kind, Operation: in, CurrentModel: model,
			Actor: orchestration.TaskActor{ID: actorID(ctx)}, RequesterID: out.RequestedByUserID,
		}
		if command.RequiresManagement() {
			command.Actor, e = taskActor(ctx, q)
			if e != nil {
				return e
			}
		}
		plan, e := out.PlanCommand(command)
		if e != nil {
			return e
		}
		messageID, e := applyTaskCommand(ctx, q, &out, plan)
		if e != nil {
			return e
		}
		if e = recordTaskAdmission(ctx, q, out, kind, orchestration.RequestRef{Scope: scope, ID: in.RequestID, Hash: hash}, messageID); e != nil {
			return e
		}
		return saveTaskReceipt(ctx, q, scope, in.RequestID, hash, out)
	})
	return out, err
}

// applyTaskCommand persists a validated command and all its effects in the
// caller's receipt transaction. Refresh participants before verifying a capture.
func applyTaskCommand(ctx context.Context, q *sqlgen.Queries, t *CollaborationTask, plan orchestration.TaskCommandPlan) (string, error) {
	t.TaskState = plan.State
	if cancel := plan.Cancellation; cancel != nil {
		return "", requestTaskCancellation(ctx, q, t, cancel.TaskReason, cancel.RunReason)
	}
	if continuation := plan.Continuation; continuation != nil {
		if err := prepareTaskContinuation(ctx, q, t, *continuation); err != nil {
			return "", err
		}
	}
	var messageID string
	if plan.Input != "" {
		var err error
		messageID, err = insertTaskInput(ctx, q, t, plan.Input)
		if err != nil {
			return "", err
		}
	}
	if round := plan.Round; round != nil {
		if err := enqueueTaskRound(ctx, q, t, round.AgentID, round.Instruction); err != nil {
			return "", err
		}
	}
	return messageID, saveTask(ctx, q, t)
}

func prepareTaskContinuation(ctx context.Context, q *sqlgen.Queries, t *CollaborationTask, c orchestration.TaskContinuation) error {
	if err := reserveWorkContinuation(ctx, q, *t, c.AdditionalRequests); err != nil {
		return err
	}
	if len(c.ParticipantAgentIDs) > 0 {
		room, err := q.GetRoom(ctx, t.RoomID)
		if err != nil {
			return err
		}
		t.Participants, err = taskParticipants(ctx, q, room, c.ParticipantAgentIDs)
		if err != nil {
			return err
		}
	}
	switch {
	case c.FromRunID != "":
		// Verify authority even if exhaustion will pause the next round.
		if err := authorizeTask(ctx, q, *t); err != nil {
			return err
		}
		run, err := recoverableTaskRun(ctx, q, *t, c.FromRunID)
		if err != nil {
			return err
		}
		t.TaskState = t.ResumeFrom(c, run.ResultCommit)
	case c.FromLatest:
		resource, err := q.GetResource(ctx, t.ResourceID)
		if err != nil {
			return err
		}
		t.TaskState = t.ResumeFrom(c, resource.CurrentCommit)
	}
	return nil
}

func addTaskInput(ctx context.Context, q *sqlgen.Queries, t *CollaborationTask, content string) (string, error) {
	content, err := orchestration.TaskInputContent(content)
	if err != nil {
		return "", err
	}
	return insertTaskInput(ctx, q, t, content)
}

func insertTaskInput(ctx context.Context, q *sqlgen.Queries, t *CollaborationTask, content string) (string, error) {
	u, e := q.GetUser(ctx, actorID(ctx))
	if e != nil {
		return "", e
	}
	input := TaskInput{Seq: t.InputRevision + 1, ID: newID(), MessageID: newID(), AuthorUserID: u.ID, AuthorName: u.Name, Content: content, CreatedAt: now()}
	seq, e := q.NextMessageSequence(ctx, t.RoomID)
	if e != nil {
		return "", e
	}
	m := Message{ID: input.MessageID, TaskID: t.ID, RoomID: t.RoomID, ThreadRootID: t.ThreadRootID, Seq: seq, AuthorKind: "user", AuthorUserID: u.ID, AuthorName: u.Name, Content: content, CreatedAt: input.CreatedAt, UpdatedAt: input.CreatedAt}
	if e = insertMessage(ctx, q, m, ""); e != nil {
		return "", e
	}
	data, e := json.Marshal(input)
	if e != nil {
		return "", e
	}
	if e = q.InsertTaskInput(ctx, sqlgen.InsertTaskInputParams{ID: input.ID, MessageID: input.MessageID, TaskID: t.ID, Seq: input.Seq, ContentBytes: int64(len(content)), Value: string(data)}); e != nil {
		return "", e
	}
	t.InputRevision = input.Seq
	t.InputBytes += int64(len(content))
	return input.MessageID, nil
}

// publishTaskNotice records the Room and Inbox messages and admits any authorized
// external deliveries for this transition in the same transaction.
func publishTaskNotice(ctx context.Context, q *sqlgen.Queries, t CollaborationTask, kind, text string) error {
	seq, e := q.NextMessageSequence(ctx, t.RoomID)
	if e != nil {
		return e
	}
	m := Message{ID: newID(), TaskID: t.ID, RoomID: t.RoomID, ThreadRootID: t.ThreadRootID, Seq: seq, AuthorKind: "system", Content: text, CreatedAt: now(), UpdatedAt: now()}
	if e = insertMessage(ctx, q, m, ""); e != nil {
		return e
	}
	if e = queueAutomationTaskNotice(ctx, q, t, kind, text); e != nil {
		return e
	}
	return q.CreateInboxItem(ctx, sqlgen.CreateInboxItemParams{ID: newID(), UserID: t.RequestedByUserID, Kind: kind, RoomID: t.RoomID, MessageID: m.ID, TaskID: t.ID, CreatedAt: now()})
}

func (s *Store) FindTaskCreation(ctx context.Context, room string, in CreateTaskInput) (CollaborationTask, bool, error) {
	in.Goal = strings.TrimSpace(in.Goal)
	t, found, _, err := taskReceipt(ctx, s.queries(), "create:"+room, in.RequestID, in)
	return t, found, err
}

func (s *Store) FirstRunnerSuccess(ctx context.Context, id string) (runID, stamp string, err error) {
	row, err := s.queries().FirstRunnerSuccess(ctx, id)
	if errors.Is(err, sql.ErrNoRows) {
		return "", "", nil
	}
	return row.ID, row.UpdatedAt, err
}
