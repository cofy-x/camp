package daemon

import (
	"context"
	"database/sql"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestJournalReplacementConnectionPreservesConstraints(t *testing.T) {
	j, err := openJournal(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer j.db.Close()
	j.db.SetMaxIdleConns(0)
	for range 2 {
		if err := j.appendEvent(context.Background(), "missing-operation", "assistant", "orphan"); err == nil {
			t.Fatal("replacement connection accepted an event without a command")
		}
		for pragma, want := range map[string]int{"busy_timeout": 5000, "foreign_keys": 1, "synchronous": 2} {
			var got int
			if err := j.db.QueryRow("PRAGMA " + pragma).Scan(&got); err != nil || got != want {
				t.Fatalf("replacement %s = %d, want %d: %v", pragma, got, want, err)
			}
		}
	}
}

func TestSetupRefusesUnknownJournalWithoutChangingIdentity(t *testing.T) {
	directory := t.TempDir()
	name := filepath.Join(directory, "journal.sqlite")
	db, err := sql.Open("sqlite", name)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec("CREATE TABLE retained (value TEXT)"); err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	if j, err := openJournal(directory); err == nil {
		j.db.Close()
		t.Fatal("Initialized a populated, unversioned journal")
	}
	if registration, err := BeginSetup(t.Context(), Config{DataDir: directory}, nil, ""); err == nil {
		registration.Close()
		t.Fatal("Created an identity over a journal without its registration")
	} else if !strings.Contains(err.Error(), "journal") {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(directory, "daemon.json")); !os.IsNotExist(err) {
		t.Fatal("Unexpected registration", err)
	}
	db, err = sql.Open("sqlite", name)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	var table string
	if err := db.QueryRow("SELECT name FROM sqlite_schema WHERE type='table'").Scan(&table); err != nil || table != "retained" {
		t.Fatal("Journal contents changed", table, err)
	}
}

func TestJournalFilenamePreservesLiteralURICharacters(t *testing.T) {
	directory := filepath.Join(t.TempDir(), "runner #? state")
	j, err := openJournal(directory)
	if err != nil {
		t.Fatal(err)
	}
	command := testCommand()
	if created, err := j.accept(context.Background(), command); err != nil || !created {
		j.db.Close()
		t.Fatalf("accept: %v %v", created, err)
	}
	if err := j.db.Close(); err != nil {
		t.Fatal(err)
	}
	info, err := os.Stat(filepath.Join(directory, "journal.sqlite"))
	if err != nil || info.Size() == 0 {
		t.Fatalf("journal was not stored at its literal path: %v", err)
	}
	j, err = openJournal(directory)
	if err != nil {
		t.Fatal(err)
	}
	defer j.db.Close()
	if created, err := j.accept(context.Background(), command); err != nil || created {
		t.Fatalf("reopened journal lost command deduplication: %v %v", created, err)
	}
}
