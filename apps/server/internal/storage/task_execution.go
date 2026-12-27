package storage

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"time"

	"github.com/cofy-x/camp/apps/server/internal/orchestration"
	"github.com/cofy-x/camp/apps/server/internal/rejection"
	"github.com/cofy-x/camp/apps/server/internal/storage/internal/sqlgen"
)

func beginSessionRun(ctx context.Context, q *sqlgen.Queries, r Run) (int64, error) {
	t, e := getTask(ctx, q, r.TaskID)
	if e != nil {
		return 0, e
	}
	// A pause holds the next claim, without revoking a turn already in flight.
	w, err := getWorkItem(ctx, q, t.WorkItemID)
	if err != nil {
		return 0, err
	}
	if w.DispatchPaused {
		return 0, problem("run_busy", "Paused by the owner.")
	}
	next, err := t.BeginRun(r.ID)
	if err != nil {
		return 0, err
	}
	if e = authorizeTask(ctx, q, t); e != nil {
		return 0, e
	}
	t.TaskState = next
	return t.DraftFence, saveTask(ctx, q, &t)
}

func authorizeTask(ctx context.Context, q *sqlgen.Queries, t CollaborationTask) error {
	if e := authorizeWorkTask(ctx, q, t); e != nil {
		return e
	}
	return authorizeTaskEffects(ctx, q, t)
}

func authorizeTaskEffects(ctx context.Context, q *sqlgen.Queries, t CollaborationTask) error {
	for _, p := range t.Participants {
		r := Run{RequestedByUserID: t.RequestedByUserID, AgentID: p.Agent.ID, AgentSnapshot: p.Agent, RoomID: t.RoomID, RunnerID: p.RunnerID}
		if e := authorizeRunExecution(ctx, q, r); e != nil {
			return e
		}
	}
	return nil
}

func validateTaskAttempt(ctx context.Context, q *sqlgen.Queries, r Run, a Attempt, allowCancelled bool) error {
	var t CollaborationTask
	var e error
	if allowCancelled {
		var raw string
		raw, e = q.GetSessionRunState(ctx, r.TaskID)
		if e == nil {
			e = json.Unmarshal([]byte(raw), &t)
		}
	} else {
		t, e = getTask(ctx, q, r.TaskID)
	}
	if e != nil {
		return missing(e, "The collaboration")
	}
	attempt := orchestration.SessionRun{RunID: r.ID, WriterFence: a.WriterFence, InputCommit: r.InputCommit, BaselineCommit: r.BaselineCommit}
	if err := t.ValidateRun(attempt, allowCancelled); err != nil {
		return err
	}
	if !allowCancelled {
		if e = authorizeTask(ctx, q, t); e != nil {
			return problem("run_cancelled", e.Error())
		}
	}
	return nil
}

func chargeTaskModel(ctx context.Context, q *sqlgen.Queries, runID string) error {
	r, e := getRun(ctx, q, runID)
	if e != nil || r.TaskID == "" {
		return e
	}
	t, e := getTask(ctx, q, r.TaskID)
	if e != nil {
		return e
	}
	next, err := t.ChargeModelRequest()
	if err != nil {
		return err
	}
	if e = chargeWorkTaskModel(ctx, q, t); e != nil {
		return e
	}
	t.TaskState = next
	return saveTask(ctx, q, &t)
}

func finishTaskRound(ctx context.Context, q *sqlgen.Queries, r Run) error {
	if r.TaskID == "" {
		return nil
	}
	t, e := getTask(ctx, q, r.TaskID)
	if e != nil {
		return e
	}
	result := orchestration.TaskRoundResult{
		RunID: r.ID, AgentID: r.AgentID, Status: r.Status, Error: r.Error,
		InputAfter: r.TaskInputAfter, InputThrough: r.TaskInputRevision,
		ResultCommit: r.ResultCommit, Writer: r.AgentSnapshot.Access == "write", Intent: r.Intent,
	}
	step, err := t.Settle(result, taskAgentIDs(t), newID())
	if err != nil {
		return err
	}
	// Record the Agent's decision at settlement, while names and the
	// original question are frozen. Retries of an accepted attempt skip Settle.
	if r.Status == "succeeded" && r.Intent != nil && (r.Intent.Kind == "ask_person" || r.Intent.Kind == "handoff") && step.State.Status != "cancelled" {
		reason := r.Intent.Question
		if r.Intent.Kind == "handoff" {
			recipient, _ := taskParticipant(t, r.Intent.TargetAgentID)
			reason = r.AgentSnapshot.Name + " → " + recipient.Agent.Name + "\n\n" + r.Intent.Instruction
		}
		decision := orchestration.WorkDecision{Kind: r.Intent.Kind, Reason: reason, ActorKind: "agent", ActorID: r.AgentID, TaskID: t.ID}
		if err = appendWorkDecisionForID(ctx, q, t.WorkItemID, decision); err != nil {
			return err
		}
	}
	return commitTaskTransition(ctx, q, &t, step)
}

// A rejected successor leaves its accepted checkpoint available for recovery.
// Storage failures roll back the whole settlement, including the input frontier.
func commitTaskTransition(ctx context.Context, q *sqlgen.Queries, t *CollaborationTask, step orchestration.TaskTransition) error {
	t.TaskState = step.State
	if next := step.Round; next != nil {
		err := enqueueTaskRound(ctx, q, t, next.AgentID, next.Instruction)
		if err != nil {
			var known *rejection.Error
			if !errors.As(err, &known) {
				return err
			}
			t.TaskState = t.Pause(err.Error()).State
		}
	}
	return saveTaskTransition(ctx, q, t)
}

// A reply or late input can exhaust the allowance instead of starting a Run.
// Announce that transition once, even if the owner retries without adding budget.
func saveQueuedTask(ctx context.Context, q *sqlgen.Queries, t *CollaborationTask, round orchestration.TaskRound) error {
	status, reason := t.Status, t.Error
	if err := enqueueTaskRound(ctx, q, t, round.AgentID, round.Instruction); err != nil {
		return err
	}
	if t.Status == status && t.Error == reason {
		return saveTask(ctx, q, t)
	}
	return saveTaskTransition(ctx, q, t)
}

// Final notices may create authorized deliveries, so persist them before asking
// the parent Work whether its completion can settle.
func saveTaskTransition(ctx context.Context, q *sqlgen.Queries, t *CollaborationTask) error {
	if err := saveTask(ctx, q, t); err != nil {
		return err
	}
	if notice := t.Notice(); notice != nil {
		if err := publishTaskNotice(ctx, q, *t, notice.Kind, notice.Text); err != nil {
			return err
		}
	}
	if t.Finished() {
		return recordWorkTaskResult(ctx, q, *t)
	}
	return nil
}

// The caller has authorized cancellation for this Task or its owning Work.
func requestTaskCancellation(ctx context.Context, q *sqlgen.Queries, t *CollaborationTask, taskReason, runReason string) error {
	if err := q.CloseTaskAutomationSubscriptions(ctx, t.ID); err != nil {
		return err
	}
	if err := q.RetireCancelledAutomationEvents(ctx, t.ID); err != nil {
		return err
	}
	// Persist intent before a queued Run can finish synchronously.
	if err := commitTaskTransition(ctx, q, t, t.Cancel(taskReason)); err != nil || t.ActiveRunID == "" {
		return err
	}
	run, err := getRun(ctx, q, t.ActiveRunID)
	if err != nil {
		return err
	}
	if _, err = cancelRemoteRun(ctx, q, run, runReason); err != nil {
		return err
	}
	*t, err = getTask(ctx, q, t.ID)
	return err
}

func reconcileTaskPlan(ctx context.Context, q *sqlgen.Queries, t CollaborationTask) (orchestration.TaskReconciliation, string, error) {
	if t.StoppingOrFinished() {
		return orchestration.TaskStable, "", nil
	}
	if err := authorizeTask(ctx, q, t); err != nil {
		var denied *rejection.Error
		if !errors.As(err, &denied) {
			return orchestration.TaskStable, "", err
		}
		return t.Reconcile(false), err.Error(), nil
	}
	// Keep a finished draft private as long as dispatch is held. Check
	// revocation first so expiry and cancellation still take effect.
	if t.Status == "publishing" {
		w, err := getWorkItem(ctx, q, t.WorkItemID)
		if err != nil || w.DispatchPaused {
			return orchestration.TaskStable, "", err
		}
	}
	return t.Reconcile(true), "", nil
}

func applyTaskRevocation(ctx context.Context, q *sqlgen.Queries, t *CollaborationTask, action orchestration.TaskReconciliation, reason string) error {
	switch action {
	case orchestration.TaskRevokeRun:
		if unclaimedOccurrence(*t) {
			w, err := getWorkItem(ctx, q, t.WorkItemID)
			if err != nil {
				return err
			}
			at := time.Now().UTC()
			if w.ActiveTaskID == t.ID && !w.Terminal() && w.Expired(at) {
				if w.ObservedAuthorizationExpiry == w.ExpiresAt {
					return cancelUnclaimedOccurrence(ctx, q, &w, t)
				}
				return observeWorkDeadline(ctx, q, w, at)
			}
		}
		r, err := getRun(ctx, q, t.ActiveRunID)
		if err != nil {
			return err
		}
		_, err = cancelRemoteRun(ctx, q, r, reason)
		return err
	case orchestration.TaskPause:
		return commitTaskTransition(ctx, q, t, t.Pause(reason))
	}
	return nil
}

// ReconcileTask is safe after a server restart. Publication requires only a
// durable checkpoint; it never requires the runner to reconnect or reexecute.
func (s *Store) ReconcileTask(ctx context.Context, id string) error {
	// Observe stable Tasks without a writer transaction or a live-reader wakeup.
	// Publication and authority recovery re-read the current Task at commit.
	var needsWrite bool
	err := s.readTransaction(ctx, func(tx *sql.Tx) error {
		q := sqlgen.New(tx)
		t, err := getTask(ctx, q, id)
		if err != nil {
			return err
		}
		action, _, err := reconcileTaskPlan(ctx, q, t)
		needsWrite = action != orchestration.TaskStable
		return err
	})
	if err != nil || !needsWrite {
		return err
	}
	return s.transaction(ctx, func(tx *sql.Tx) error {
		q := sqlgen.New(tx)
		t, e := getTask(ctx, q, id)
		if e != nil {
			return e
		}
		action, reason, err := reconcileTaskPlan(ctx, q, t)
		if err != nil {
			return err
		}
		switch action {
		case orchestration.TaskProcessInputs:
			return saveQueuedTask(ctx, q, &t, t.PendingPublicationRound())
		case orchestration.TaskPublish:
			return publishTaskCheckpoint(ctx, q, &t)
		default:
			return applyTaskRevocation(ctx, q, &t, action, reason)
		}
	})
}

func publishTaskCheckpoint(ctx context.Context, q *sqlgen.Queries, t *CollaborationTask) (txErr error) {
	r, e := getRun(ctx, q, t.PublicationRunID)
	if e != nil {
		return e
	}
	publication, err := t.PlanPublication(r.ID, r.Status, r.Intent)
	if err != nil {
		return err
	}
	if publication != nil {
		lease, e := acquireResourceLease(ctx, q, t.ResourceID, "task:"+t.ID, time.Now().Add(time.Minute))
		if e != nil {
			var p *rejection.Error
			if errors.As(e, &p) && p.Code == "resource_busy" {
				return nil
			}
			return e
		}
		defer func() {
			_, releaseErr := q.ReleaseResourceLease(ctx, sqlgen.ReleaseResourceLeaseParams{ResourceID: t.ResourceID, Owner: lease.Owner, Fence: lease.Fence})
			txErr = errors.Join(txErr, releaseErr)
		}()
		resource, e := q.GetResource(ctx, t.ResourceID)
		if e != nil {
			return e
		}
		if resource.CurrentCommit != publication.BaseCommit {
			return commitTaskTransition(ctx, q, t, t.PublicationConflict())
		}
		n, e := q.PublishResource(ctx, sqlgen.PublishResourceParams{ID: t.ResourceID, CurrentCommit: publication.Commit, CurrentCommit_2: publication.BaseCommit, UpdatedAt: now()})
		if e != nil {
			return e
		}
		if n != 1 {
			return problem("revision_conflict", "Room files changed before publication.")
		}
		checks := "not_configured"
		if len(r.Checks) > 2 {
			checks = "passed"
		}
		publicationID := newID()
		if e = q.CreateResourcePublication(ctx, sqlgen.CreateResourcePublicationParams{ID: publicationID, ResourceID: t.ResourceID, PreviousCommit: publication.BaseCommit, CommitID: publication.Commit, AuthorUserID: nullableParent(t.RequestedByUserID), RunID: nullableParent(r.ID), Kind: "agent", ChecksStatus: checks, CreatedAt: now()}); e != nil {
			return e
		}
		if e = q.SetPublicationTask(ctx, sqlgen.SetPublicationTaskParams{ID: publicationID, TaskID: t.ID}); e != nil {
			return e
		}
		if e = event(ctx, q, "resource.updated", "", t.ResourceID); e != nil {
			return e
		}
		r.Published = true
		r.UpdatedAt = now()
		if e = saveRun(ctx, q, r); e != nil {
			return e
		}
	}
	return commitTaskTransition(ctx, q, t, t.Complete())
}

// Revoke waiting collaborations in the same transaction as the authority change.
// Observing a later regrant must never erase an intervening revocation.
func revokeTasks(ctx context.Context, q *sqlgen.Queries, reason string, matches func(Run) bool) error {
	rows, e := q.ListOpenTasks(ctx)
	if e != nil {
		return e
	}
	for _, raw := range rows {
		t, e := taskSnapshot(raw)
		if e != nil {
			return e
		}
		affected := false
		for _, p := range t.Participants {
			if matches(Run{TaskID: t.ID, RoomID: t.RoomID, ResourceID: t.ResourceID, RequestedByUserID: t.RequestedByUserID, AgentID: p.Agent.ID, AgentSnapshot: p.Agent, RunnerID: p.RunnerID}) {
				affected = true
				break
			}
		}
		if !affected {
			continue
		}
		if err := applyTaskRevocation(ctx, q, &t, t.Revoke(reason), reason); err != nil {
			return err
		}
	}
	return nil
}
