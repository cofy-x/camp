package storage

import (
	"context"
	"fmt"
	"time"

	"github.com/cofy-x/camp/apps/server/internal/orchestration"
	"github.com/cofy-x/camp/apps/server/internal/storage/internal/sqlgen"
)

// Every Work-backed task passes through the same grant, attachment and first
// round. The caller binds its origin and records the matching admission.
func createWorkTask(ctx context.Context, q *sqlgen.Queries, w *orchestration.WorkItem, in orchestration.SessionInput, b orchestration.ExecutionBudget, origin taskCreation) (CollaborationTask, error) {
	grant, err := w.TaskAllowance(origin.MaxTurns, origin.MaxModelRequests, time.Now())
	if err != nil {
		return CollaborationTask{}, err
	}
	origin.MaxTurns, origin.MaxModelRequests = grant.MaxTurns, grant.MaxModelRequests
	return createTaskTx(ctx, q, *w, in, b, origin)
}

func queueWorkTask(ctx context.Context, q *sqlgen.Queries, w *orchestration.WorkItem, t *CollaborationTask, first, instruction string) error {
	if err := attachWorkTask(ctx, q, w, t); err != nil {
		return err
	}
	if err := enqueueTaskRound(ctx, q, t, first, instruction); err != nil {
		return err
	}
	return saveTask(ctx, q, t)
}

func attachWorkTask(ctx context.Context, q *sqlgen.Queries, w *orchestration.WorkItem, t *CollaborationTask) error {
	if w.RoomID != t.RoomID || w.ID == "" || t.WorkItemID != w.ID {
		return problem("invalid_task", "Execution must belong to this Work.")
	}
	if err := w.ReserveTask(t.ID, t.MaxTurns, t.MaxModelRequests, time.Now()); err != nil {
		return err
	}
	if e := q.InsertWorkTask(ctx, sqlgen.InsertWorkTaskParams{WorkItemID: w.ID, TaskID: t.ID, ReservedRequests: int64(t.MaxModelRequests), CreatedAt: now()}); e != nil {
		return e
	}
	if w.Schedule != nil {
		// Each occurrence starts from the current Room snapshot with its own thread.
		if t.Schedule == nil || t.Schedule.Grant != w.Schedule.Grant || t.Schedule.DueAt != w.Schedule.LastDueAt {
			return problem("invalid_task", "Only the approved occurrence may start a scheduled session.")
		}
		t.WorkItemCompletionCriteria = w.ScheduledCriteria()
		t.WorkItemCompletionAuthorized = true
		return q.CancelWorkTimers(ctx, w.ID)
	}
	t.WorkItemCompletionCriteria = w.CompletionCriteria
	t.WorkItemCompletionAuthorized = w.CompletionMode == "automatic"
	evs, e := q.WorkExecutionEvidence(ctx, w.ID)
	if e != nil {
		return e
	}
	if len(evs) > 1000 {
		return problem("invalid_work_item", "The work item evidence exceeds this execution's bounded input. Review it before authorizing another collaboration.")
	}
	bytes := 0
	for _, ref := range evs {
		r, e := q.GetAutomationEvent(ctx, ref.EventID)
		if e != nil {
			return e
		}
		ev, e := workEvidenceEvent(ctx, q, r)
		if e != nil {
			return e
		}
		bytes += len(ev.Content)
		if bytes > 8<<20 {
			return problem("invalid_work_item", "The work item's evidence exceeds the 8 MiB execution intake bound. Originals remain available in history.")
		}
		// Manual acceptance already froze the complete GitHub body in chunked inputs.
		if t.SourceEventID != "" && t.AutomationPolicyID == "" && ref.EventID == "github:"+t.SourceEventID {
			continue
		}
		if _, e = appendAutomationTaskEvent(ctx, q, t, ev); e != nil {
			return e
		}
	}
	if e := inheritWorkWatches(ctx, q, *w, *t); e != nil {
		return e
	}
	return q.CancelWorkTimers(ctx, w.ID)
}

func authorizeWorkTask(ctx context.Context, q *sqlgen.Queries, t CollaborationTask) error {
	w, e := getWorkItem(ctx, q, t.WorkItemID)
	if e != nil {
		return e
	}
	return w.AuthorizeTask(t.ID, time.Now())
}

func chargeWorkTaskModel(ctx context.Context, q *sqlgen.Queries, t CollaborationTask) error {
	w, e := getWorkItem(ctx, q, t.WorkItemID)
	if e != nil {
		return e
	}
	if err := w.ChargeTaskRequest(t.ID, time.Now()); err != nil {
		return err
	}
	return saveWorkItem(ctx, q, &w)
}

func chargeWorkAction(ctx context.Context, q *sqlgen.Queries, t CollaborationTask) error {
	w, e := getWorkItem(ctx, q, t.WorkItemID)
	if e != nil {
		return e
	}
	if err := w.ChargeAction(time.Now()); err != nil {
		return err
	}
	return saveWorkItem(ctx, q, &w)
}

func reserveWorkContinuation(ctx context.Context, q *sqlgen.Queries, t CollaborationTask, extra int) error {
	if extra == 0 {
		return nil
	}
	w, e := getWorkItem(ctx, q, t.WorkItemID)
	if e != nil {
		return e
	}
	if err := w.ExtendTask(t.ID, extra, time.Now()); err != nil {
		return err
	}
	return saveWorkItem(ctx, q, &w)
}

// A task result is new evidence. Only an explicitly authorized completion
// judgment can close its parent after publication; it never restores a grant.
func recordWorkTaskResult(ctx context.Context, q *sqlgen.Queries, t CollaborationTask) error {
	if !t.Finished() {
		return nil
	}
	link, e := q.WorkItemForTask(ctx, t.ID)
	if e != nil {
		return e
	}
	if link.WorkItemID != t.WorkItemID {
		return problem("invalid_task", "The task and its reservation belong to different work items.")
	}
	if link.ResultEventID != "" {
		return nil
	}
	w, e := getWorkItem(ctx, q, link.WorkItemID)
	if e != nil {
		return e
	}
	if link.ReservationReleased == 0 {
		if e = releaseWorkTaskReservation(ctx, q, &w, t); e != nil {
			return e
		}
	}
	at := time.Now().UTC()
	scheduled := w.Schedule != nil && w.ActiveTaskID == t.ID && !w.StopRequested
	settlement := w.SettleTask(t.ID, t.WorkItemCompletionCriteria, t.TaskState, at)
	id := "task-result:" + t.ID
	content := fmt.Sprintf("Collaboration %s ended with status %s.\n%s\n%s\nPublished version: %s", t.ID, t.Status, t.Summary, t.Error, t.PublishedCommit)
	ev := orchestration.SourceEvent{ID: id, RoomID: w.RoomID, SourceID: "task", ThreadKey: "workitem:" + w.ID, WorkItemID: w.ID, CausationID: t.ID, Kind: "task.result", ActorKind: "system", ActorID: "task", Content: content, OccurredAt: now(), Status: settlement.EventStatus}
	if e = insertWorkFact(ctx, q, &w, ev); e != nil {
		return e
	}
	if e = q.WorkTaskResult(ctx, sqlgen.WorkTaskResultParams{TaskID: t.ID, ResultEventID: id}); e != nil {
		return e
	}
	if e = appendWorkDecision(ctx, q, w, orchestration.WorkDecision{Kind: "result", Reason: content, ActorKind: "system", ActorID: "task", TaskID: t.ID, EvidenceIDs: []string{id}}); e != nil {
		return e
	}
	if scheduled {
		return settleScheduledWork(ctx, q, &w, t, at)
	}
	if settlement.CancelTimers {
		if e = q.CancelWorkTimers(ctx, w.ID); e != nil {
			return e
		}
	}
	if settlement.Judgment != nil {
		if e = applyTaskWorkCompletion(ctx, q, &w, t, id, settlement.Judgment.Reason); e != nil {
			return e
		}
	}
	if e = settleGitHubRepair(ctx, q, &w, t); e != nil {
		return e
	}
	if n := settlement.Notice; n.Kind != "" {
		if e = workNotice(ctx, q, &w, n.Kind, n.Text); e != nil {
			return e
		}
	}
	return saveWorkItem(ctx, q, &w)
}

// Final tasks cannot spend their unused grant. Keep the original task and its
// admission receipts intact while releasing only that unspent reservation.
func workCount(n int, label string) string {
	if n != 1 {
		label += "s"
	}
	return fmt.Sprintf("%d %s", n, label)
}

func releaseWorkTaskReservation(ctx context.Context, q *sqlgen.Queries, w *orchestration.WorkItem, t CollaborationTask) error {
	n, err := q.ReleaseWorkTaskReservation(ctx, t.ID)
	if err != nil || n == 0 {
		return err
	}
	unused, err := w.ReleaseTask(t.MaxModelRequests, t.ModelRequestsUsed)
	if err != nil {
		return err
	}
	return appendWorkDecision(ctx, q, *w, orchestration.WorkDecision{Kind: "allowance_released", Reason: fmt.Sprintf("Execution ended. Released %s. Charged %s to this session.", workCount(unused, "unused model request"), workCount(t.ModelRequestsUsed, "model request")), ActorKind: "system", ActorID: "task", TaskID: t.ID})
}

func startWorkExecution(ctx context.Context, q *sqlgen.Queries, w *orchestration.WorkItem, in orchestration.SessionInput, comment, requestID, hash string, b orchestration.ExecutionBudget) (string, error) {
	if b.MaxTokens < 1 || b.MaxSteps < 1 || b.TimeoutSeconds < 1 {
		return "", problem("execution_unavailable", "Configure a model and Runner before starting work.")
	}
	var source GitHubEvent
	if in.SourceEventID != "" {
		if _, err := requireSignedInActor(ctx, q, false); err != nil {
			return "", err
		}
		var err error
		source, err = pendingGitHubEvent(ctx, q, w.RoomID, in.SourceEventID)
		if err != nil {
			return "", err
		}
	}
	var policy orchestration.Policy
	if w.PolicyID != "" {
		var err error
		policy, err = workPolicyForItem(ctx, q, *w)
		if err != nil {
			return "", err
		}
	}
	in, limits, err := w.PlanSession(in, policy)
	if err != nil {
		return "", err
	}
	if comment != "" {
		if _, e := recordWorkHumanFact(ctx, q, w, "instruction", comment); e != nil {
			return "", e
		}
	}
	t, e := createWorkTask(ctx, q, w, in, b, taskCreation{RequesterUserID: actorID(ctx), OriginAuthorKind: "user", OriginAuthorUserID: actorID(ctx), MaxTurns: limits.MaxTurns, MaxModelRequests: limits.MaxModelRequests})
	if e != nil {
		return "", e
	}
	if in.SourceEventID != "" {
		if e = acceptGitHubEvent(ctx, q, &t, source); e != nil {
			return "", e
		}
		if e = markAutomationManualDecision(ctx, q, source.ID, t.ID); e != nil {
			return "", e
		}
	}
	if e = queueWorkTask(ctx, q, w, &t, in.FirstAgentID, t.Goal); e != nil {
		return "", e
	}
	if e = recordTaskAdmission(ctx, q, t, orchestration.TaskStart, orchestration.RequestRef{Scope: "work-item:" + w.ID, ID: requestID, Hash: hash}, t.OriginMessageID); e != nil {
		return "", e
	}
	return t.ID, nil
}

func addWorkExecutionInput(ctx context.Context, q *sqlgen.Queries, w *orchestration.WorkItem, in orchestration.WorkItemOperation, hash string) error {
	t, e := getTask(ctx, q, w.ActiveTaskID)
	if e != nil {
		return e
	}
	if t.WorkItemID != w.ID || t.RoomID != w.RoomID {
		return problem("forbidden", "The session does not belong to this work item.")
	}
	kind := orchestration.TaskAnswer
	var plan orchestration.TaskCommandPlan
	if in.Kind == "input" {
		kind = orchestration.TaskInput
		plan, e = t.PlanCommand(orchestration.TaskCommand{Kind: kind, Operation: orchestration.TaskOperation{Content: in.Content}})
	} else {
		plan, e = t.PlanWorkAnswer(in, actorID(ctx))
	}
	if e != nil {
		return e
	}
	if e = authorizeTask(ctx, q, t); e != nil {
		return e
	}
	messageID, e := applyTaskCommand(ctx, q, &t, plan)
	if e != nil {
		return e
	}
	if e = recordTaskAdmission(ctx, q, t, kind, orchestration.RequestRef{Scope: "work-item:" + w.ID, ID: in.RequestID, Hash: hash}, messageID); e != nil {
		return e
	}
	return nil
}
