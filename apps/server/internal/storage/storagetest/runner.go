// Package storagetest prepares shared fixtures through the public storage API.
package storagetest

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/cofy-x/camp/apps/server/internal/storage"
)

// SetTeamRunner registers a team destination for tests that admit Room work.
func SetTeamRunner(t *testing.T, store *storage.Store) storage.ExecutionDefaults {
	t.Helper()
	ctx := t.Context()
	_, token, err := store.CreateRunnerEnrollment(ctx, "Team runner", time.Now().Add(time.Hour))
	if err != nil {
		t.Fatal(err)
	}
	runner, err := store.JoinRunner(ctx, storage.JoinRunnerInput{Token: token, RegistrationID: "team-registration", Credential: strings.Repeat("t", 64), StorageID: "team-storage"})
	if err != nil {
		t.Fatal(err)
	}
	_, err = store.ConnectRunner(ctx, runner.ID, storage.RunnerConnection{StorageID: runner.StorageID, Runtime: "fixture", Slots: 1, Capabilities: json.RawMessage(`{"executor":"fixture","ready":true,"fingerprint":"test-runtime"}`)})
	if err != nil {
		t.Fatal(err)
	}
	defaults, err := store.SetExecutionDefault(ctx, storage.ExecutionDefaultInput{Scope: "team", RunnerID: runner.ID})
	if err != nil {
		t.Fatal(err)
	}
	return defaults
}

// StartAttempt claims a Run and accepts its prepared command.
func StartAttempt(t *testing.T, store *storage.Store, queued storage.Run) (storage.Run, storage.Attempt) {
	t.Helper()
	ctx := t.Context()
	run, attempt, err := store.ClaimRemoteRun(ctx, queued.ID, queued.RunnerID, time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	runner, err := store.GetRunner(ctx, run.RunnerID)
	if err != nil {
		t.Fatal(err)
	}
	var caps struct{ Fingerprint string }
	if err = json.Unmarshal(runner.Capabilities, &caps); err != nil {
		t.Fatal(err)
	}
	command, err := json.Marshal(map[string]any{"id": attempt.CommandID, "operationId": attempt.ID, "kind": "run.start", "spec": map[string]string{"runnerFingerprint": caps.Fingerprint}})
	if err != nil {
		t.Fatal(err)
	}
	_, err = store.ActivateAttempt(ctx, attempt.ID, storage.PreparedAttempt{Conversation: *attempt.Preparation, InputDigest: strings.Repeat("a", 64), InputPath: filepath.Join(t.TempDir(), "project.tar"), Command: command, ModelTokenHash: fmt.Sprintf("%x", sha256.Sum256([]byte(attempt.ID)))})
	if err != nil {
		t.Fatal(err)
	}
	attempt, err = store.AcceptAttempt(ctx, attempt.ID, run.RunnerID)
	if err != nil {
		t.Fatal(err)
	}
	run, err = store.GetRun(ctx, run.ID)
	if err != nil {
		t.Fatal(err)
	}
	return run, attempt
}
