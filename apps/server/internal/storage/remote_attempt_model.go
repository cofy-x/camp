package storage

import (
	"context"
	"database/sql"
	"errors"

	"github.com/cofy-x/camp/apps/server/internal/orchestration"
	"github.com/cofy-x/camp/apps/server/internal/rejection"
	"github.com/cofy-x/camp/apps/server/internal/storage/internal/sqlgen"
)

// BeginAttemptModel records uncertainty before an upstream request can escape.
// Restart recovery interrupts these attempts instead of replaying model work.
func (s *Store) BeginAttemptModel(ctx context.Context, id, runnerID string) error {
	return s.transaction(ctx, func(tx *sql.Tx) error {
		q := sqlgen.New(tx)
		a, err := getAttempt(ctx, q, id)
		if err != nil {
			return err
		}
		if err = validateAttempt(ctx, q, a, runnerID, false); err != nil {
			return err
		}
		if a.Phase != "executing" || a.ModelInFlight {
			return problem("model_busy", "This attempt cannot start another model request.")
		}
		if err = chargeTaskModel(ctx, q, a.RunID); err != nil {
			return err
		}
		return q.SetAttemptModelInFlight(ctx, sqlgen.SetAttemptModelInFlightParams{ID: id, ModelInFlight: 1})
	})
}

func (s *Store) EndAttemptModel(ctx context.Context, id string) error {
	return s.queries().SetAttemptModelInFlight(ctx, sqlgen.SetAttemptModelInFlightParams{ID: id, ModelInFlight: 0})
}

// EndAttemptModelWithUsage clears the attempt's active model slot and records
// observed provider token usage without touching run output chunks or bumping
// the owning WorkItem revision.
func (s *Store) EndAttemptModelWithUsage(ctx context.Context, id string, usage orchestration.TokenUsage) error {
	if !usage.NonZero() {
		return s.EndAttemptModel(ctx, id)
	}
	return s.transaction(ctx, func(tx *sql.Tx) error {
		q := sqlgen.New(tx)
		if err := q.SetAttemptModelInFlight(ctx, sqlgen.SetAttemptModelInFlightParams{ID: id, ModelInFlight: 0}); err != nil {
			return err
		}
		a, err := getAttempt(ctx, q, id)
		if err != nil {
			return err
		}
		r, err := getRun(ctx, q, a.RunID)
		if err != nil {
			return err
		}
		if r.TokenUsage == nil {
			r.TokenUsage = &orchestration.TokenUsage{}
		}
		r.TokenUsage.Add(usage)
		raw, err := coldRunJSON(r)
		if err != nil {
			return err
		}
		if err = q.SaveRun(ctx, sqlgen.SaveRunParams{ID: r.ID, Status: r.Status, Snapshot: string(raw), UpdatedAt: r.UpdatedAt}); err != nil {
			return err
		}
		if r.TaskID != "" {
			t, err := getTask(ctx, q, r.TaskID)
			if err != nil {
				return err
			}
			if t.WorkItemID != "" {
				return q.AddWorkItemTokens(ctx, sqlgen.AddWorkItemTokensParams{
					ID:                  t.WorkItemID,
					InputTokens:         max(int64(0), usage.InputTokens),
					OutputTokens:        max(int64(0), usage.OutputTokens),
					CacheReadTokens:     max(int64(0), usage.CacheReadTokens),
					CacheCreationTokens: max(int64(0), usage.CacheCreationTokens),
				})
			}
		}
		return nil
	})
}

// InterruptAttemptModel closes model authority before clearing uncertainty.
// Only a current Task writer can return a private draft after a transport
// failure. Its original lease, cancellation and result receipt still apply.
func (s *Store) InterruptAttemptModel(ctx context.Context, id, reason string, allowCapture bool) error {
	if !validText(reason, MaxRunErrorSize, false) {
		return problem("invalid_run", "An interruption reason is required.")
	}
	return s.transaction(ctx, func(tx *sql.Tx) error {
		q := sqlgen.New(tx)
		a, err := getAttempt(ctx, q, id)
		if err != nil || a.Phase == "finished" {
			return err
		}
		// An earlier stop or revocation already owns the outcome.
		if !a.CancelRequested {
			reject := func() error {
				_, err := interruptAttempt(ctx, q, a, reason)
				return err
			}
			if !allowCapture || !a.ModelInFlight || (a.Phase != "executing" && a.Phase != "uploading") {
				return reject()
			}
			r, err := getRun(ctx, q, a.RunID)
			if err != nil {
				return err
			}
			if r.TaskID == "" || r.AgentSnapshot.Access != "write" {
				return reject()
			}
			if err = validateAttempt(ctx, q, a, a.RunnerID, false); err != nil {
				var denied *rejection.Error
				if errors.As(err, &denied) {
					return reject()
				}
				return err
			}
			r.modelInterrupted = true
			if _, err = cancelRemoteRun(ctx, q, r, reason); err != nil {
				return err
			}
		}
		return q.SetAttemptModelInFlight(ctx, sqlgen.SetAttemptModelInFlightParams{ID: id, ModelInFlight: 0})
	})
}

func (s *Store) RecordAttemptEvent(ctx context.Context, runnerID, id string, seq int64, kind, text, hash string) (replayed bool, err error) {
	if seq < 1 || len(hash) != 64 {
		return false, problem("invalid_event", "The runner event identity is invalid.")
	}
	err = s.transaction(ctx, func(tx *sql.Tx) error {
		q := sqlgen.New(tx)
		row, e := q.GetAttemptStreamState(ctx, id)
		if e != nil {
			return missing(e, "The execution attempt")
		}
		a := Attempt{ID: row.ID, RunID: row.RunID, RunnerID: row.RunnerID, Phase: row.Status, LeaseUntil: row.LeaseExpiresAt, WriterFence: row.Fence, CancelRequested: row.CancelRequested != 0}

		if a.RunnerID != runnerID {
			return problem("runner_mismatch", "This event belongs to another runner.")
		}
		old, e := q.GetRunnerEventReceipt(ctx, sqlgen.GetRunnerEventReceiptParams{OperationID: id, Sequence: seq})
		if e == nil {
			if old.PayloadHash != hash || old.Kind != kind || old.Text != text {
				return problem("request_conflict", "This event sequence belongs to different content.")
			}
			replayed = true
			return nil
		}
		if !errors.Is(e, sql.ErrNoRows) {
			return e
		}
		if e = validateAttempt(ctx, q, a, runnerID, true); e != nil {
			return e
		}
		next, e := q.NextRunnerEventSequence(ctx, id)
		if e != nil {
			return e
		}
		if seq != next {
			return problem("event_sequence_gap", "Replay earlier events before advancing the event sequence.")
		}
		original, e := appendRunEvent(ctx, q, a.RunID, kind, text)
		if e != nil {
			return e
		}
		// Only share a body when its immutable sequence matches. Source imports
		// and out-of-step legacy streams retain their own exact bytes.
		if original.Seq == seq && len(text) > 64 {
			e = q.LinkRunnerEventReceipt(ctx, sqlgen.LinkRunnerEventReceiptParams{OperationID: id, Sequence: seq, PayloadHash: hash, Kind: kind, CreatedAt: now(), EventRunID: nullableParent(a.RunID)})
		} else {
			e = q.CreateRunnerEventReceipt(ctx, sqlgen.CreateRunnerEventReceiptParams{OperationID: id, Sequence: seq, PayloadHash: hash, Kind: kind, Text: text, CreatedAt: now()})
		}
		if e != nil {
			return e
		}
		r, e := q.GetRunStreamIdentity(ctx, a.RunID)
		if e != nil {
			return e
		}
		status := r.Status
		if kind == "status" && (text == "running" || text == "checking") && status != "cancelling" {
			if status == "preparing" || text == "checking" {
				status = text
			}
		}
		stamp := now()
		if kind != "status" {
			if e = appendRunOutput(ctx, q, a.RunID, text, stamp); e != nil {
				return e
			}
		} else {
			progress, e := q.GetRunProgress(ctx, a.RunID)
			if e != nil {
				return e
			}
			if e = q.SaveRunProgress(ctx, sqlgen.SaveRunProgressParams{RunID: a.RunID, UpdatedAt: stamp, OutputBytes: progress.OutputBytes, OutputPrefix: progress.OutputPrefix}); e != nil {
				return e
			}
		}
		if status != r.Status {
			if e = q.SetRunStreamStatus(ctx, sqlgen.SetRunStreamStatusParams{ID: a.RunID, Status: status, UpdatedAt: stamp}); e != nil {
				return e
			}
			return event(ctx, q, "run.updated", r.RoomID, a.RunID)
		}
		return event(ctx, q, "run.activity", r.RoomID, a.RunID)
	})
	return
}
