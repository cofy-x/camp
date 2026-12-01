package remoteruns

import (
	"database/sql"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/cofy-x/camp/apps/server/internal/storage"
)

func TestOnlineCollectionWaitsForEveryTransferOwner(t *testing.T) {
	m, store, actor, attempt, _ := proxyFixture(t, "http://127.0.0.1:1")
	ctx := t.Context()
	runner, err := store.GetRunner(actor, attempt.RunnerID)
	if err != nil {
		t.Fatal(err)
	}
	_, err = store.ConnectRunner(ctx, runner.ID, storage.RunnerConnection{StorageID: runner.StorageID, Runtime: runner.Runtime, Slots: 1, Capabilities: runner.Capabilities, Sources: []storage.RunnerSource{{ID: "notes", Alias: "Notes", Revision: "one", Available: true}}})
	if err != nil {
		t.Fatal(err)
	}
	source, err := store.CreateSourceImport(actor, storage.SourceImportInput{RequestID: "retention", RoomName: "Notes", RunnerID: runner.ID, SourceID: "notes", ExpectedSourceRevision: "one"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = store.InterruptAttempt(ctx, attempt.ID, "Stopped execution."); err != nil {
		t.Fatal(err)
	}
	if _, err := m.files.Create(ctx, source.ResourceID); err != nil {
		t.Fatal(err)
	}
	db, err := sql.Open("sqlite", filepath.Join(m.config.DataDir, "camp.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	// The independent tables share the filesystem namespace. Recreate the
	// retained layout also covered by stopped storage inspection.
	if _, err = db.Exec("UPDATE source_imports SET id=? WHERE id=?", attempt.ID, source.ID); err != nil {
		t.Fatal(err)
	}
	old := time.Now().Add(-2 * time.Minute).UTC().Format(time.RFC3339Nano)
	if _, err = db.Exec("UPDATE run_attempts SET updated_at=? WHERE id=?", old, attempt.ID); err != nil {
		t.Fatal(err)
	}
	unknown := m.operationDir(strings.Repeat("1", 32))
	if err := os.Mkdir(unknown, 0700); err != nil {
		t.Fatal(err)
	}
	project := filepath.Join(m.operationDir(attempt.ID), "project.tar")
	resource := filepath.Join(m.config.DataDir, "resources", source.ResourceID)
	check := func(stage string, retained bool) {
		t.Helper()
		if err := m.collectTerminalScratch(ctx); err != nil {
			t.Fatal(err)
		}
		for _, path := range []string{project, resource} {
			_, err := os.Stat(path)
			if retained && err != nil || !retained && !os.IsNotExist(err) {
				t.Fatalf("%s: retained=%v for %s: %v", stage, retained, path, err)
			}
		}
	}
	check("source still queued", true)
	if _, err := store.CancelSourceImport(actor, attempt.ID); err != nil {
		t.Fatal(err)
	}
	check("source just finished", true)
	if _, err = db.Exec("UPDATE source_imports SET updated_at='unknown' WHERE id=?", attempt.ID); err != nil {
		t.Fatal(err)
	}
	check("unknown source timestamp", true)
	if _, err = db.Exec("UPDATE source_imports SET updated_at=? WHERE id=?", old, attempt.ID); err != nil {
		t.Fatal(err)
	}
	check("both owners past retention", false)
	if _, err := os.Stat(unknown); err != nil {
		t.Fatal("an unowned transfer must remain for stopped inspection", err)
	}
}
