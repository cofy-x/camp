// Package storagetest prepares shared fixtures through the public storage API.
package storagetest

import (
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
	defaults, err := store.SetExecutionDefault(ctx, storage.ExecutionDefaultInput{Scope: "team", RunnerID: runner.ID})
	if err != nil {
		t.Fatal(err)
	}
	return defaults
}
