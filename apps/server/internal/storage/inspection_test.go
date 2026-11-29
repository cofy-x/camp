package storage

import (
	"path/filepath"
	"testing"
)

func TestInspectionProtectsSharedTransferUntilAllOwnersFinish(t *testing.T) {
	s := testStore(t)
	owner, _ := teamUsers(t, s)
	runner, _ := enrollTestRunner(t, s, owner, "alpha")
	room, agent := remoteTestRoom(t, s, owner, runner)
	_, attempt := prepareTestAttempt(t, s, sendRemoteTestRun(t, s, owner, room, agent, "inspect"))
	source, err := s.CreateSourceImport(owner, SourceImportInput{RequestID: "inspect-source", RunnerID: runner.ID, SourceID: "project", ExpectedSourceRevision: "source-v1", RoomName: "Source import"})
	if err != nil {
		t.Fatal(err)
	}
	// The two tables have independent primary keys but share a scratch directory.
	if _, err = s.db.Exec("UPDATE source_imports SET id=? WHERE id=?", attempt.ID, source.ID); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		attempt, source string
		terminal        bool
	}{
		{"executing", "interrupted", false},
		{"finished", "cancelling", false},
		{"finished", "interrupted", true},
	} {
		if _, err := s.db.Exec("UPDATE run_attempts SET status=? WHERE id=?", tc.attempt, attempt.ID); err != nil {
			t.Fatal(err)
		}
		if _, err := s.db.Exec("UPDATE source_imports SET status=? WHERE id=?", tc.source, attempt.ID); err != nil {
			t.Fatal(err)
		}
		filename := filepath.Join(t.TempDir(), "stopped.sqlite")
		if _, err := s.db.Exec("VACUUM INTO ?", filename); err != nil {
			t.Fatal(err)
		}
		catalog, err := ReadInspectionCatalog(ctx, filename)
		if err != nil {
			t.Fatal(err)
		}
		terminal, known := catalog.TerminalTransfers[attempt.ID]
		if !known || terminal != tc.terminal {
			t.Fatalf("attempt=%s source=%s: known=%v terminal=%v", tc.attempt, tc.source, known, terminal)
		}
	}
}
