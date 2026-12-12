package configuration

import (
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
)

func TestDiagnosticsRetainLastFailureAcrossSuccessAndRestart(t *testing.T) {
	directory := t.TempDir()
	diagnostics, err := OpenDiagnostics(directory)
	if err != nil {
		t.Fatal(err)
	}
	if err := diagnostics.Record("connection:model-1", "error", "Model connection is unavailable."); err != nil {
		t.Fatal(err)
	}
	failed := diagnostics.Get("connection:model-1")
	if err := diagnostics.Record("connection:model-1", "ready", "Model connection verification completed."); err != nil {
		t.Fatal(err)
	}
	reopened, err := OpenDiagnostics(directory)
	if err != nil {
		t.Fatal(err)
	}
	record := reopened.Get("connection:model-1")
	if record.Status != "ready" || record.LastSuccessAt == "" || record.LastFailureAt != failed.CheckedAt || record.LastFailure != failed.Detail {
		t.Fatalf("diagnostic history lost: %+v", record)
	}
	info, err := os.Stat(filepath.Join(directory, "readiness.json"))
	if err != nil || info.Mode().Perm() != 0600 {
		t.Fatal("diagnostic journal must be private")
	}
}

func TestModelRotationsKeepDiagnosticJournalBoundedAndReadable(t *testing.T) {
	directory := t.TempDir()
	diagnostics, err := OpenDiagnostics(directory)
	if err != nil {
		t.Fatal(err)
	}
	if err := diagnostics.Record("execution", "ready", "Execution verification completed."); err != nil {
		t.Fatal(err)
	}
	for i := range maxConnectionDiagnostics + 8 {
		id := "connection:" + strconv.Itoa(i)
		for _, status := range []string{"error", "ready"} {
			if err := diagnostics.Record(id, status, strings.Repeat("x", 2048)); err != nil {
				t.Fatal(err)
			}
		}
	}
	reopened, err := OpenDiagnostics(directory)
	if err != nil {
		t.Fatal("rotations made the next service startup unreadable", err)
	}
	if len(reopened.records) != maxConnectionDiagnostics+1 || reopened.Get("execution").Status != "ready" || reopened.Get("connection:0").Status != "" || reopened.Get("connection:71").Status != "ready" {
		t.Fatal("rotation cache lost current or stable component diagnostics")
	}
}

func TestDiagnosticEvictionUsesObservationInstantAcrossRestart(t *testing.T) {
	for _, tc := range []struct {
		name       string
		retainedAt string
		evictedAt  string
	}{
		{"fractional precision", "2024-01-01T00:00:00.123456789Z", "2024-01-01T00:00:00.1234567Z"},
		{"whole second", "2024-01-01T00:00:00.1Z", "2024-01-01T00:00:00Z"},
		{"equal instant ordered by identity", "2024-01-01T00:00:00Z", "2024-01-01T01:00:00+01:00"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			directory := t.TempDir()
			records := map[string]Diagnostic{
				"connection:a": {Status: "ready", CheckedAt: tc.retainedAt},
				"connection:z": {Status: "error", CheckedAt: tc.evictedAt},
				"execution":    {Status: "ready", CheckedAt: "2023-01-01T00:00:00Z"},
			}
			for i := range maxConnectionDiagnostics - 2 {
				records["connection:middle-"+strconv.Itoa(i)] = Diagnostic{Status: "ready", CheckedAt: "2025-01-01T00:00:00Z"}
			}
			if err := writePrivateJSON(filepath.Join(directory, "readiness.json"), records); err != nil {
				t.Fatal(err)
			}
			journal, err := OpenDiagnostics(directory)
			if err != nil {
				t.Fatal(err)
			}
			if err := journal.Record("connection:latest", "ready", "Completed."); err != nil {
				t.Fatal(err)
			}
			reopened, err := OpenDiagnostics(directory)
			if err != nil {
				t.Fatal(err)
			}
			if reopened.Get("connection:a") != records["connection:a"] || reopened.Get("connection:z").Status != "" || reopened.Get("execution") != records["execution"] {
				t.Fatal("eviction changed the retained connection or a stable component")
			}
		})
	}
}

func TestDiagnosticsFailClosedAndDoNotInventSavedHistory(t *testing.T) {
	directory := t.TempDir()
	diagnostics, err := OpenDiagnostics(directory)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(filepath.Join(directory, "readiness.json"), 0700); err != nil {
		t.Fatal(err)
	}
	if err := diagnostics.Record("execution", "ready", "Completed."); err == nil || diagnostics.Get("execution").Status != "" {
		t.Fatal("failed journal write changed in-memory history")
	}
	if _, err := OpenDiagnostics(directory); err == nil {
		t.Fatal("invalid journal was silently reset")
	}
}
