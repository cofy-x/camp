package storage

import (
	"strings"
	"testing"
	"time"

	"github.com/cofy-x/camp/apps/server/internal/orchestration"
)

func TestSchedulerPollsOnlyActiveRecords(t *testing.T) {
	s, plan := queryPlanStore(t)
	owner, _ := teamUsers(t, s)
	runner, _ := enrollTestRunner(t, s, owner, "alpha")
	room, agent := remoteTestRoom(t, s, owner, runner)
	queueImport := func() SourceImport {
		t.Helper()
		item, err := s.CreateSourceImport(owner, SourceImportInput{
			RequestID: newID(), RunnerID: runner.ID, SourceID: "project",
			ExpectedSourceRevision: "source-v1", RoomName: "Project import",
		})
		if err != nil {
			t.Fatal(err)
		}
		return item
	}

	// Exercise transitions out of all three indexes before adding more work.
	done := startTask(t, s, owner, room, agent)
	finishTaskTestRound(t, s, done, strings.Repeat("b", 40), orchestration.CoordinationIntent{CallID: newID(), Kind: "finish", Summary: "Ready."})
	if err := s.ReconcileTask(ctx, done.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := s.CancelSourceImport(owner, queueImport().ID); err != nil {
		t.Fatal(err)
	}
	active := startTask(t, s, owner, room, agent)
	_, attempt, err := s.ClaimRemoteRun(ctx, active.ActiveRunID, runner.ID, time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	queued := queueImport()

	// Inspect the three sqlc reads before any command lookups in the Store.
	check := func(index string) {
		t.Helper()
		if p := plan(); !strings.Contains(p, "INDEX "+index) || strings.Contains(p, "TEMP B-TREE") {
			t.Fatalf("scheduler lost ordered partial index %s\n%s", index, p)
		}
	}
	q := s.queries()
	ids, err := q.ListReconcileTaskIDs(ctx)
	if err != nil || len(ids) != 1 || ids[0] != active.ID {
		t.Fatal("expected only the active Task", ids, err)
	}
	check("task_reconciliation")
	attempts, err := q.ListActiveAttempts(ctx)
	if err != nil || len(attempts) != 1 || attempts[0].ID != attempt.ID {
		t.Fatal("expected only the new attempt", len(attempts), err)
	}
	check("attempts_active")
	imports, err := q.ListActiveSourceImports(ctx)
	if err != nil || len(imports) != 1 || imports[0].ID != queued.ID {
		t.Fatal("expected only the queued import", len(imports), err)
	}
	check("imports_active")

	// A queued import is visible to the scheduler but consumes no slot.
	slots, err := q.CountRunnerOperations(ctx, runner.ID)
	if err != nil || slots != 1 {
		t.Fatal("expected only the claimed attempt to occupy a slot", slots, err)
	}
	if p := plan(runner.ID); !strings.Contains(p, "runner_active_attempts") || !strings.Contains(p, "runner_active_imports") {
		t.Fatalf("slot admission scanned historical operations\n%s", p)
	}
	runnerAttempts, err := q.ListRunnerAttempts(ctx, runner.ID)
	if err != nil || len(runnerAttempts) != 1 || runnerAttempts[0].ID != attempt.ID {
		t.Fatal("reconnect lost the active attempt", err)
	}
	if p := plan(runner.ID); !strings.Contains(p, "runner_active_attempts") || strings.Contains(p, "TEMP B-TREE") {
		t.Fatalf("reconnect lost the ordered active queue\n%s", p)
	}
}
