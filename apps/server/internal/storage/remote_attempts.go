package storage

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"time"

	"github.com/cofy-x/camp/apps/server/internal/runnerprotocol"
	"github.com/cofy-x/camp/apps/server/internal/storage/internal/sqlgen"
)

type Attempt struct {
	Preparation          *Conversation   `json:"-"`
	ID                   string          `json:"id"`
	RunID                string          `json:"runId"`
	RunnerID             string          `json:"runnerId"`
	CommandID            string          `json:"commandId"`
	Command              json.RawMessage `json:"-"`
	Phase                string          `json:"phase"`
	LeaseUntil           string          `json:"leaseUntil"`
	Deadline             string          `json:"deadline"`
	FinalizationDeadline string          `json:"finalizationDeadline"`
	WriterFence          int64           `json:"writerFence"`
	ModelTokenHash       string          `json:"-"`
	ModelInFlight        bool            `json:"modelInFlight"`
	CancelRequested      bool            `json:"cancelRequested"`
	ResultDigest         string          `json:"resultDigest"`
	CompletionID         string          `json:"completionId"`
	Receipt              json.RawMessage `json:"receipt"`
	InputDigest          string          `json:"inputDigest"`
	InputPath            string          `json:"-"`
	ArtifactDigest       string          `json:"artifactDigest"`
	ArtifactPath         string          `json:"-"`
	CreatedAt            string          `json:"createdAt"`
	UpdatedAt            string          `json:"updatedAt"`
}

type RunnerCommand struct {
	ID           string          `json:"id"`
	RunnerID     string          `json:"runnerId"`
	OperationID  string          `json:"operationId"`
	Kind         string          `json:"kind"`
	Payload      json.RawMessage `json:"payload"`
	Acknowledged bool            `json:"acknowledged"`
}

func attemptFromRecord(r sqlgen.RunAttempt, startCommand string) (Attempt, error) {
	out := Attempt{
		ID: r.ID, RunID: r.RunID, RunnerID: r.RunnerID, CommandID: r.CommandID,
		Phase: r.Status, LeaseUntil: r.LeaseExpiresAt, Deadline: r.Deadline,
		FinalizationDeadline: r.UploadExpiresAt, WriterFence: r.Fence,
		ModelTokenHash: r.CapabilityHash, CancelRequested: r.CancelRequested != 0,
		ResultDigest: r.ResultHash, CompletionID: r.ResultID, Receipt: json.RawMessage(r.Result),
		InputDigest: r.InputDigest, InputPath: r.InputPath,
		ArtifactDigest: r.ArtifactDigest, ArtifactPath: r.ArtifactPath,
		CreatedAt: r.CreatedAt, UpdatedAt: r.UpdatedAt,
		ModelInFlight: r.ModelInFlight != 0,
	}
	if r.PreparationContext != "" {
		if err := json.Unmarshal([]byte(r.PreparationContext), &out.Preparation); err != nil {
			return Attempt{}, err
		}
	}
	if startCommand != "" {
		out.Command = json.RawMessage(startCommand)
	}
	return out, nil
}

func attemptRow(ctx context.Context, q *sqlgen.Queries, r sqlgen.RunAttempt) (Attempt, error) {
	startCommand := ""
	command, err := q.GetRunnerCommand(ctx, sqlgen.GetRunnerCommandParams{OperationID: r.ID, Kind: "run.start"})
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return Attempt{}, err
	}
	if err == nil {
		startCommand = command.Payload
	}
	return attemptFromRecord(r, startCommand)
}

func getAttempt(ctx context.Context, q *sqlgen.Queries, id string) (Attempt, error) {
	r, err := q.GetAttempt(ctx, id)
	if err != nil {
		return Attempt{}, missing(err, "The execution attempt")
	}
	return attemptRow(ctx, q, r)
}

func (s *Store) GetAttempt(ctx context.Context, id string) (Attempt, error) {
	return getAttempt(ctx, s.queries(), id)
}

func (s *Store) GetRunAttempt(ctx context.Context, id string) (Attempt, error) {
	q := s.queries()
	r, err := q.GetRunAttempt(ctx, id)
	if err != nil {
		return Attempt{}, missing(err, "The execution attempt")
	}
	return attemptRow(ctx, q, r)
}

func (s *Store) ListActiveAttempts(ctx context.Context) ([]Attempt, error) {
	rows, err := s.queries().ListActiveAttempts(ctx)
	if err != nil {
		return nil, err
	}
	out := make([]Attempt, 0, len(rows))
	for _, row := range rows {
		record := sqlgen.RunAttempt{
			ID: row.ID, RunID: row.RunID, RunnerID: row.RunnerID, Fence: row.Fence,
			CommandID: row.CommandID, Status: row.Status, LeaseExpiresAt: row.LeaseExpiresAt,
			Deadline: row.Deadline, UploadExpiresAt: row.UploadExpiresAt,
			CancelRequested: row.CancelRequested, CapabilityHash: row.CapabilityHash,
			ModelInFlight: row.ModelInFlight, InputDigest: row.InputDigest,
			InputPath: row.InputPath, ArtifactDigest: row.ArtifactDigest,
			ArtifactPath: row.ArtifactPath, ResultHash: row.ResultHash,
			ResultID: row.ResultID, Result: row.Result, CreatedAt: row.CreatedAt,
			UpdatedAt: row.UpdatedAt, PreparationContext: row.PreparationContext,
			TaskReadToken: row.TaskReadToken,
		}
		a, err := attemptFromRecord(record, row.StartCommand)
		if err != nil {
			return nil, err
		}
		out = append(out, a)
	}
	return out, nil
}

func validLeaseDuration(d time.Duration) bool { return d > 0 && d <= 5*time.Minute }

// ClaimRemoteRun reserves agent ordering, the durable writer fence, the latest
// file baseline, and one stable attempt before a command can be transmitted.
func (s *Store) ClaimRemoteRun(ctx context.Context, runID, runnerID string, leaseFor time.Duration) (out Run, attempt Attempt, err error) {
	if !validLeaseDuration(leaseFor) {
		return out, attempt, problem("invalid_lease", "The execution lease duration is invalid.")
	}
	err = s.transaction(ctx, func(tx *sql.Tx) error {
		q := sqlgen.New(tx)
		runner, e := availableRunner(ctx, q, runnerID)
		if e != nil {
			return e
		}
		r, e := getRun(ctx, q, runID)
		if e != nil {
			return e
		}
		if r.RunnerID != runnerID {
			return problem("runner_mismatch", "This task belongs to another runner.")
		}
		// A queued run may predate the observation. Keep it unclaimed and
		// cancellable, with its frozen input and original deadline.
		if s.serverHeld() {
			return problem("run_busy", "Waiting for free disk space on the Server.")
		}
		held, e := q.RunnerSpaceHeld(ctx, runnerID)
		if e != nil {
			return e
		}
		if held {
			return problem("run_busy", "Waiting for free disk space on the Runner.")
		}
		active, e := q.CountRunnerOperations(ctx, runnerID)
		if e != nil {
			return e
		}
		if active >= runner.Slots {
			return problem("run_busy", "The runner has no available execution slots.")
		}
		id := newID()
		deadline := time.Now().Add(time.Duration(r.TimeoutSeconds) * time.Second)
		leaseEnd := time.Now().Add(leaseFor)
		if leaseEnd.After(deadline) {
			leaseEnd = deadline
		}
		fence := int64(0)
		if r.TaskID != "" {
			var e error
			fence, e = beginSessionRun(ctx, q, r)
			if e != nil {
				return e
			}
		} else if r.AgentSnapshot.Access == "write" {
			lease, e := acquireResourceLease(ctx, q, r.ResourceID, id, leaseEnd)
			if e != nil {
				return e
			}
			fence = lease.Fence
		}
		out, e = claimRun(ctx, q, runID)
		if e != nil {
			return e
		}
		out.AttemptID, out.WriterFence, out.WaitingReason = id, fence, ""
		out.Executor = runner.Runtime
		if !out.MemoriesFrozen {
			out.Memories, e = SnapshotMemories(ctx, q, out.RoomID, "", 5)
			if e != nil {
				return e
			}
			out.MemoriesFrozen = true
		}
		if e = saveRun(ctx, q, out); e != nil {
			return e
		}
		stamp := now()
		if e = q.CreateAttempt(ctx, sqlgen.CreateAttemptParams{ID: id, RunID: runID, RunnerID: runnerID, Fence: fence, CommandID: newID(), LeaseExpiresAt: remoteStamp(leaseEnd), Deadline: remoteStamp(deadline), CapabilityHash: remoteHash([]byte(remoteSecret())), CreatedAt: stamp, UpdatedAt: stamp}); e != nil {
			return e
		}
		attempt, e = getAttempt(ctx, q, id)
		if e == nil {
			attempt, e = freezeAttemptPreparation(ctx, q, out, attempt)
		}
		return e
	})
	return
}

func createRunnerCommand(ctx context.Context, q *sqlgen.Queries, id, runnerID, operationID, kind string, payload json.RawMessage) error {
	if !validText(id, 128, false) || !validText(kind, 48, false) || len(payload) == 0 || len(payload) > 1<<20 || !json.Valid(payload) {
		return problem("invalid_command", "The runner command is invalid.")
	}
	var identity struct {
		ID          string `json:"id"`
		OperationID string `json:"operationId"`
		Kind        string `json:"kind"`
		Spec        struct {
			RunnerFingerprint string `json:"runnerFingerprint"`
		} `json:"spec"`
	}
	if json.Unmarshal(payload, &identity) != nil || identity.ID != id || identity.OperationID != operationID || identity.Kind != kind {
		return problem("invalid_command", "The command envelope does not match its durable identity.")
	}
	if kind == "run.start" {
		runner, err := q.GetRunner(ctx, runnerID)
		if err != nil {
			return err
		}
		var capabilities struct {
			Fingerprint string `json:"fingerprint"`
		}
		if err := json.Unmarshal([]byte(runner.Capabilities), &capabilities); err != nil {
			return err
		}
		if capabilities.Fingerprint != identity.Spec.RunnerFingerprint || identity.Spec.RunnerFingerprint == "" {
			return problem("stale_attempt", "The Runner runtime binding changed during preparation.")
		}
	}
	hash := remoteHash(payload)
	old, err := q.GetRunnerCommand(ctx, sqlgen.GetRunnerCommandParams{OperationID: operationID, Kind: kind})
	if err == nil {
		if old.ID != id || old.RunnerID != runnerID || old.PayloadHash != hash {
			return problem("request_conflict", "This command identity belongs to different content.")
		}
		return nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	return q.CreateRunnerCommand(ctx, sqlgen.CreateRunnerCommandParams{ID: id, RunnerID: runnerID, OperationID: operationID, Kind: kind, Payload: string(payload), PayloadHash: hash, CreatedAt: now()})
}

func (s *Store) ListRunnerCommands(ctx context.Context, id string) ([]RunnerCommand, error) {
	rows, err := s.queries().ListRunnerCommands(ctx, id)
	out := make([]RunnerCommand, 0, len(rows))
	for _, r := range rows {
		out = append(out, RunnerCommand{ID: r.ID, RunnerID: r.RunnerID, OperationID: r.OperationID, Kind: r.Kind, Payload: json.RawMessage(r.Payload), Acknowledged: r.Acknowledged != 0})
	}
	return out, err
}

func (s *Store) AcknowledgeRunnerCommand(ctx context.Context, runnerID, commandID string) error {
	n, err := s.queries().AcknowledgeRunnerCommand(ctx, sqlgen.AcknowledgeRunnerCommandParams{ID: commandID, RunnerID: runnerID})
	if err == nil && n != 1 {
		return problem("not_found", "The runner command does not exist.")
	}
	return err
}

const changedRuntimeBeforeExecution = "The Runner runtime changed after execution was prepared. This request was not replayed."

func preparedRuntimeChanged(a Attempt, r Run, runner sqlgen.Runner) (bool, error) {
	if a.Preparation == nil {
		return false, nil
	}
	key, err := conversationRuntimeKeyForRunner(r, runner)
	return key != a.Preparation.RuntimeKey, err
}

// The ready connection changes its capability identity in the same transaction
// that retires commands it can no longer accept. An accepted command can have
// a retained result so its terminal reconciliation remains available.
func interruptPreparedRuntimeChanges(ctx context.Context, q *sqlgen.Queries, runner sqlgen.Runner) error {
	rows, err := q.ListRunnerAttempts(ctx, runner.ID)
	if err != nil {
		return err
	}
	for _, row := range rows {
		if row.Status != "dispatching" || row.PreparationContext == "" {
			continue
		}
		a, err := attemptRow(ctx, q, row)
		if err != nil {
			return err
		}
		if len(a.Command) == 0 {
			continue
		}
		r, err := getRun(ctx, q, a.RunID)
		if err != nil {
			return err
		}
		changed, err := preparedRuntimeChanged(a, r, runner)
		if err != nil {
			return err
		}
		if changed {
			if _, err := interruptAttempt(ctx, q, a, changedRuntimeBeforeExecution); err != nil {
				return err
			}
		}
	}
	return nil
}

func validateAttempt(ctx context.Context, q *sqlgen.Queries, a Attempt, runnerID string, allowCancelled bool) error {
	if a.RunnerID != runnerID {
		return problem("runner_mismatch", "This execution belongs to another runner.")
	}
	runner, err := availableRunner(ctx, q, runnerID)
	if err != nil {
		return err
	}
	if a.Phase == "finished" {
		return problem("attempt_finished", "This execution attempt has finished.")
	}
	if remoteExpired(a.LeaseUntil) {
		return problem("attempt_expired", "This execution authorization has expired.")
	}
	if !allowCancelled && a.CancelRequested {
		return problem("run_cancelled", "Cancellation was requested before this operation.")
	}
	var r Run
	if allowCancelled {
		var raw string
		raw, err = q.GetRunAttemptState(ctx, a.RunID)
		if err == nil {
			r, err = runFromSnapshot(raw)
		}
	} else {
		r, err = getRun(ctx, q, a.RunID)
	}
	if err != nil {
		return missing(err, "The run")
	}
	if r.AttemptID != a.ID || r.RunnerID != runnerID || runnerprotocol.ValidResultStatus(r.Status) {
		return problem("stale_attempt", "This execution attempt is no longer current.")
	}
	// A changed runtime cannot use a retained execution grant for more model
	// or input work. Receipt paths keep their bounded, cleanup-only validation.
	if a.Phase == "executing" && !allowCancelled {
		changed, err := preparedRuntimeChanged(a, r, runner)
		if err != nil {
			return err
		}
		if changed {
			return problem("stale_attempt", changedRuntimeBeforeExecution)
		}
	}
	if !allowCancelled {
		reason, err := completionCancellation(ctx, q, r)
		if err != nil {
			return err
		}
		if reason != "" {
			return problem("run_cancelled", reason)
		}
	}
	if r.TaskID != "" {
		return validateTaskAttempt(ctx, q, r, a, allowCancelled)
	}
	if r.AgentSnapshot.Access == "write" {
		return validateResourceLease(ctx, q, ResourceLease{ResourceID: r.ResourceID, Owner: a.ID, Fence: a.WriterFence})
	}
	return nil
}

func (s *Store) ValidateAttempt(ctx context.Context, id, runnerID string, allowCancelled bool) (out Attempt, err error) {
	err = s.readTransaction(ctx, func(tx *sql.Tx) error {
		q := sqlgen.New(tx)
		var err error
		out, err = getAttempt(ctx, q, id)
		if err != nil {
			return err
		}
		return validateAttempt(ctx, q, out, runnerID, allowCancelled)
	})
	return
}

func (s *Store) RenewAttempt(ctx context.Context, id, runnerID string, leaseFor time.Duration) (out Attempt, err error) {
	if !validLeaseDuration(leaseFor) {
		return out, problem("invalid_lease", "The execution lease duration is invalid.")
	}
	err = s.transaction(ctx, func(tx *sql.Tx) error {
		q := sqlgen.New(tx)
		a, e := getAttempt(ctx, q, id)
		if e != nil {
			return e
		}
		if e = validateAttempt(ctx, q, a, runnerID, true); e != nil {
			return e
		}
		limit := a.Deadline
		if a.Phase == "uploading" {
			limit = a.FinalizationDeadline
		}
		deadline, e := time.Parse(time.RFC3339Nano, limit)
		if e != nil {
			return e
		}
		expiry := time.Now().Add(leaseFor)
		if expiry.After(deadline) {
			expiry = deadline
		}
		if !expiry.After(time.Now()) {
			return problem("attempt_expired", "The execution deadline expired.")
		}
		stamp := remoteStamp(expiry)
		if e = q.RenewAttempt(ctx, sqlgen.RenewAttemptParams{ID: id, LeaseExpiresAt: stamp, UpdatedAt: now()}); e != nil {
			return e
		}
		r, e := getRun(ctx, q, a.RunID)
		if e != nil {
			return e
		}
		if r.TaskID == "" && r.AgentSnapshot.Access == "write" {
			n, e := q.RenewResourceLease(ctx, sqlgen.RenewResourceLeaseParams{ResourceID: r.ResourceID, Owner: id, Fence: a.WriterFence, ExpiresAt: stamp, Now: remoteStamp(time.Now())})
			if e != nil {
				return e
			}
			if n != 1 {
				return problem("stale_lease", "The execution writer lease expired.")
			}
		}
		out, e = getAttempt(ctx, q, id)
		return e
	})
	return
}

func (s *Store) AcceptAttempt(ctx context.Context, id, runnerID string) (out Attempt, err error) {
	err = s.transaction(ctx, func(tx *sql.Tx) error {
		q := sqlgen.New(tx)
		a, e := getAttempt(ctx, q, id)
		if e != nil {
			return e
		}
		if e = validateAttempt(ctx, q, a, runnerID, true); e != nil {
			return e
		}
		if len(a.Command) == 0 {
			return problem("attempt_conflict", "The execution command is not yet prepared.")
		}
		if a.Phase == "dispatching" {
			if e = q.SetAttemptStatus(ctx, sqlgen.SetAttemptStatusParams{ID: id, Status: "executing", UpdatedAt: now()}); e != nil {
				return e
			}
		}
		if _, e = q.AcknowledgeRunnerCommand(ctx, sqlgen.AcknowledgeRunnerCommandParams{ID: a.CommandID, RunnerID: runnerID}); e != nil {
			return e
		}
		out, e = getAttempt(ctx, q, id)
		return e
	})
	return
}

func (s *Store) BeginFinalizing(ctx context.Context, id, runnerID string) (out Attempt, err error) {
	err = s.transaction(ctx, func(tx *sql.Tx) error {
		q := sqlgen.New(tx)
		a, e := getAttempt(ctx, q, id)
		if e != nil {
			return e
		}
		if e = validateAttempt(ctx, q, a, runnerID, true); e != nil {
			return e
		}
		if a.Phase != "uploading" {
			if e = q.SetAttemptStatus(ctx, sqlgen.SetAttemptStatusParams{ID: id, Status: "uploading", UploadExpiresAt: remoteStamp(time.Now().Add(5 * time.Minute)), UpdatedAt: now()}); e != nil {
				return e
			}
		}
		out, e = getAttempt(ctx, q, id)
		return e
	})
	return
}

func (s *Store) SaveAttemptArtifact(ctx context.Context, id, runnerID, digest, path string) error {
	if len(digest) != 64 || !validText(path, 4096, false) {
		return problem("invalid_artifact", "The result artifact is invalid.")
	}
	return s.transaction(ctx, func(tx *sql.Tx) error {
		q := sqlgen.New(tx)
		a, e := getAttempt(ctx, q, id)
		if e != nil {
			return e
		}
		if e = validateAttempt(ctx, q, a, runnerID, true); e != nil {
			return e
		}
		if a.Phase != "uploading" {
			return problem("attempt_conflict", "Execution must finish before an artifact can be uploaded.")
		}
		if a.ArtifactDigest != "" && (a.ArtifactDigest != digest || a.ArtifactPath != path) {
			return problem("request_conflict", "A different result archive was already accepted.")
		}
		return q.SaveAttemptArtifact(ctx, sqlgen.SaveAttemptArtifactParams{ID: id, ArtifactDigest: digest, ArtifactPath: path, UpdatedAt: now()})
	})
}
