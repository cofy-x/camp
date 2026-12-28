package storage

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"

	"github.com/cofy-x/camp/apps/server/internal/runnerprotocol"
	"github.com/cofy-x/camp/apps/server/internal/storage/internal/sqlgen"
)

func finalizeAttempt(ctx context.Context, q *sqlgen.Queries, attemptID, resourceID string, fence int64, completionID, digest string, receipt any) error {
	raw, err := json.Marshal(receipt)
	if err != nil {
		return err
	}
	if err = q.FinishAttempt(ctx, sqlgen.FinishAttemptParams{
		ID:         attemptID,
		ResultHash: digest,
		ResultID:   completionID,
		Result:     string(raw),
		UpdatedAt:  now(),
	}); err != nil {
		return err
	}
	if _, err = q.ReleaseResourceLease(ctx, sqlgen.ReleaseResourceLeaseParams{
		ResourceID: resourceID,
		Owner:      attemptID,
		Fence:      fence,
	}); err != nil {
		return err
	}
	return q.AcknowledgeOperationCommands(ctx, attemptID)
}

func (s *Store) CancelRemoteRun(ctx context.Context, id, reason string) (out Run, err error) {
	if !validText(reason, MaxRunErrorSize, false) {
		return out, problem("invalid_run", "A cancellation reason is required.")
	}
	err = s.transaction(ctx, func(tx *sql.Tx) error {
		q := sqlgen.New(tx)
		r, e := getRun(ctx, q, id)
		if e != nil {
			return e
		}
		out = r
		if runnerprotocol.ValidResultStatus(r.Status) {
			return nil
		}
		if _, ok := UserFromContext(ctx); ok {
			current, e := requireSignedInActor(ctx, q, false)
			if e != nil {
				return e
			}
			if current.Role != "admin" && r.RequestedByUserID != current.ID {
				return problem("forbidden", "Only the requester or an administrator can cancel this run.")
			}
		}
		out, e = cancelRemoteRun(ctx, q, r, reason)
		return e
	})
	return
}

func cancelRemoteRun(ctx context.Context, q *sqlgen.Queries, r Run, reason string) (Run, error) {
	if runnerprotocol.ValidResultStatus(r.Status) {
		return r, nil
	}
	// Keep the first recorded reason when cancellation is retried.
	if r.CancellationReason == "" {
		r.CancellationReason = reason
	} else if r.Status == "cancelling" {
		if r.modelInterrupted {
			// An explicit stop or revocation supersedes a pending capture.
			// The original stop command is already durable.
			r.modelInterrupted, r.CancellationReason, r.UpdatedAt = false, reason, now()
			return r, saveRun(ctx, q, r)
		}
		return r, nil
	}
	r.UpdatedAt = now()
	if r.Status == "queued" {
		if err := saveRun(ctx, q, r); err != nil {
			return r, err
		}
		r.Status = "cancelled"
		return finishRun(ctx, q, r, "", false)
	}
	r.Status = "cancelling"
	if err := saveRun(ctx, q, r); err != nil {
		return r, err
	}
	a, err := q.GetRunAttempt(ctx, r.ID)
	if err != nil {
		return r, err
	}
	if err = q.CancelAttempt(ctx, sqlgen.CancelAttemptParams{ID: a.ID, UpdatedAt: now()}); err != nil {
		return r, err
	}
	_, commandErr := q.GetRunnerCommand(ctx, sqlgen.GetRunnerCommandParams{OperationID: a.ID, Kind: "run.start"})
	if commandErr != nil && !errors.Is(commandErr, sql.ErrNoRows) {
		return r, commandErr
	}
	if errors.Is(commandErr, sql.ErrNoRows) {
		// No start command has ever been committed, so the daemon cannot
		// have started this attempt and there is nothing to stop remotely.
		r.Status = "cancelled"
		out, err := finishRun(ctx, q, r, "", false)
		if err != nil {
			return out, err
		}
		receipt := map[string]string{"disposition": "committed", "runId": r.ID, "status": "cancelled"}
		return out, finalizeAttempt(ctx, q, a.ID, r.ResourceID, a.Fence, "", "", receipt)
	}
	commandID := "cancel-" + a.ID
	payload, err := json.Marshal(map[string]string{"id": commandID, "kind": "run.cancel", "operationId": a.ID, "deadline": a.LeaseExpiresAt})
	if err != nil {
		return r, err
	}
	if err = createRunnerCommand(ctx, q, commandID, a.RunnerID, a.ID, "run.cancel", payload); err != nil {
		return r, err
	}
	return r, event(ctx, q, "run.updated", r.RoomID, r.ID)
}

// FinishRemoteRun commits the receipt in the same transaction as files, terminal
// run state, completion message, and Inbox. Replays are checked before expiry.
func (s *Store) FinishRemoteRun(ctx context.Context, id, runnerID, completionID, hash string, r Run, summary string, resumable, cleanupConfirmed bool) (out Run, err error) {
	if !validText(completionID, 128, false) || len(hash) != 64 {
		return out, problem("invalid_result", "A stable completion identity and digest are required.")
	}
	err = s.transaction(ctx, func(tx *sql.Tx) error {
		q := sqlgen.New(tx)
		a, e := getAttempt(ctx, q, id)
		if e != nil {
			return e
		}
		if a.RunnerID != runnerID {
			return problem("runner_mismatch", "This result belongs to another runner.")
		}
		if a.CompletionID != "" {
			if a.CompletionID != completionID || a.ResultDigest != hash {
				return problem("request_conflict", "This execution already has a different completion receipt.")
			}
			out, e = getRun(ctx, q, a.RunID)
			return e
		}
		if e = validateAttempt(ctx, q, a, runnerID, true); e != nil {
			return e
		}
		if r.ID != a.RunID || r.AttemptID != a.ID {
			return problem("stale_attempt", "This result does not identify the current execution attempt.")
		}
		if !cleanupConfirmed {
			r.Status = "interrupted"
			r.Error = "Runner could not confirm execution cleanup. Its execution capability is suspended."
			resumable = false
		} else if a.CancelRequested || a.ModelInFlight {
			// The result may have been read before the proxy stopped the
			// attempt. A pending stream cannot authorize a successful result,
			// even if persisting its interruption failed.
			current, err := getRun(ctx, q, a.RunID)
			if err != nil {
				return err
			}
			switch {
			case current.modelInterrupted || (!a.CancelRequested && a.ModelInFlight):
				r.Status, r.Error = "interrupted", current.CancellationReason
				if r.Error == "" {
					r.Error = "The model response was still pending when execution stopped. The request was not retried."
				}
				r.Intent, r.TaskChanges, r.ChecksDeferred = nil, nil, false
				summary, resumable = "", false
			case a.CancelRequested && r.Status != "interrupted":
				r.Status, resumable = "cancelled", false
			}
		}
		out, e = finishRun(ctx, q, r, summary, resumable)
		if e != nil {
			return e
		}
		receipt := map[string]any{"disposition": "committed", "runId": out.ID, "status": out.Status, "cleanupConfirmed": cleanupConfirmed}
		if e = finalizeAttempt(ctx, q, id, r.ResourceID, a.WriterFence, completionID, hash, receipt); e != nil {
			return e
		}
		if !cleanupConfirmed {
			return suspendRunner(ctx, q, runnerID)
		}
		return nil
	})
	return
}

// ReconcileAttemptLease returns true only for a terminal attempt. Recheck the
// lease and Runner in the same writer transaction as interruption. A heartbeat
// can renew the grant while the scheduler walks its snapshot.
func (s *Store) ReconcileAttemptLease(ctx context.Context, id string) (bool, error) {
	terminal := false
	err := s.transaction(ctx, func(tx *sql.Tx) error {
		q := sqlgen.New(tx)
		a, err := getAttempt(ctx, q, id)
		if err != nil {
			return err
		}
		if a.Phase == "finished" {
			terminal = true
			return nil
		}
		runner, err := q.GetRunner(ctx, a.RunnerID)
		if err != nil {
			return err
		}
		reason := "Execution authorization expired before a final receipt; the request was not replayed."
		if runner.Enabled == 0 || runner.Revoked != 0 {
			reason = "The assigned runner was disabled or revoked before completion."
		} else if !remoteExpired(a.LeaseUntil) {
			return nil
		}
		_, err = interruptAttempt(ctx, q, a, reason)
		terminal = err == nil
		return err
	})
	return terminal && err == nil, err
}

// InterruptAttempt is the server's terminal recovery path. It never starts a
// replacement attempt and does not require a live runner or unexpired lease.
func (s *Store) InterruptAttempt(ctx context.Context, id, reason string) (out Run, err error) {
	if !validText(reason, MaxRunErrorSize, false) {
		return out, problem("invalid_run", "A recovery reason is required.")
	}
	err = s.transaction(ctx, func(tx *sql.Tx) error {
		q := sqlgen.New(tx)
		a, e := getAttempt(ctx, q, id)
		if e != nil {
			return e
		}
		out, e = interruptAttempt(ctx, q, a, reason)
		return e
	})
	return
}

func interruptAttempt(ctx context.Context, q *sqlgen.Queries, a Attempt, reason string) (Run, error) {
	r, err := getRun(ctx, q, a.RunID)
	if err != nil || a.Phase == "finished" {
		return r, err
	}
	r.Status, r.Error = "interrupted", reason
	out, err := finishRun(ctx, q, r, "", false)
	if err != nil {
		return out, err
	}
	receipt := map[string]string{"disposition": "rejected", "runId": r.ID, "status": "interrupted", "reason": reason}
	return out, finalizeAttempt(ctx, q, a.ID, r.ResourceID, a.WriterFence, "", "", receipt)
}
