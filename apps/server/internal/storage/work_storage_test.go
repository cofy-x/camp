package storage

import (
	"strings"
	"testing"
	"time"

	"github.com/cofy-x/camp/apps/server/internal/orchestration"
)

func TestSpaceHoldsPreserveTimersAndPreventClaims(t *testing.T) {
	f := newTestSchedule(t)
	f.authorize(t)
	server := false
	f.s.spaceHeld = func() bool { return server }
	runner := f.w.Schedule.RunnerID
	if runner == "" {
		t.Fatal("missing authorized Runner")
	}
	observe := func(data string) {
		t.Helper()
		if _, err := f.s.db.Exec("UPDATE runners SET capabilities=json_set(capabilities,'$.storage',json(?)) WHERE id=?", data, runner); err != nil {
			t.Fatal(err)
		}
	}
	ready := `{"freeBytes":300,"minFreeBytes":200,"warnings":["retained-budget-exceeded"]}`
	low := `{"freeBytes":100,"minFreeBytes":200}`
	revision := f.w.Revision
	for _, step := range []struct {
		health string
		server bool
		want   string
	}{
		{low, false, "runner"}, {ready, true, "server"}, {low, true, "server"}, {`{"freeBytes":null}`, false, "runner"},
	} {
		observe(step.health)
		server = step.server
		f.fire(t, f.first)
		if f.w.Schedule.StorageHold != step.want || f.w.Revision != revision || f.w.Usage != (orchestration.WorkUsage{}) {
			t.Fatal("hold altered grant", step, f.w.Usage, f.w.Schedule)
		}
		page, err := f.s.ListWorkItems(f.owner, WorkListOptions{View: "scheduled"})
		if err != nil || len(page.Items) != 1 || page.Items[0].Schedule.StorageHold != step.want {
			t.Fatal("schedule list missed hold", err)
		}
		assertScalar(t, f.s, "SELECT count(*) FROM work_item_timers WHERE status='pending'", 1)
		assertScalar(t, f.s, "SELECT count(*) FROM collaboration_tasks", 0)
	}
	observe(ready)
	f.fire(t, f.first.Add(61*time.Second))
	f.fire(t, f.first.Add(62*time.Second))
	if f.w.Schedule.StorageHold != "" || f.w.Schedule.Started != 1 || f.w.Schedule.Skipped != 1 {
		t.Fatal("recovery did not coalesce", f.w.Schedule)
	}
	task := f.active(t)
	observe(low)
	_, _, err := f.s.ClaimRemoteRun(ctx, task.ActiveRunID, runner, time.Minute)
	requireCode(t, err, "run_busy")
	observe(ready)
	server = true
	_, _, err = f.s.ClaimRemoteRun(ctx, task.ActiveRunID, runner, time.Minute)
	requireCode(t, err, "run_busy")
	assertScalar(t, f.s, "SELECT count(*) FROM run_attempts", 0)
	server = false
	if _, _, err = f.s.ClaimRemoteRun(ctx, task.ActiveRunID, runner, time.Minute); err != nil {
		t.Fatal(err)
	}
	assertScalar(t, f.s, "SELECT count(*) FROM run_attempts", 1)
}

func TestSpaceHoldsRecheckBeforeReservation(t *testing.T) {
	f := newTestSchedule(t)
	f.authorize(t)
	count := 0
	f.s.spaceHeld = func() bool { count++; return count > 1 }
	f.fire(t, f.first)
	assertScalar(t, f.s, "SELECT count(*) FROM work_item_timers WHERE status='pending'", 1)
	if f.w.Usage != (orchestration.WorkUsage{}) || f.w.Schedule.Started != 0 {
		t.Fatal("spent after a late space drop")
	}
	f.fire(t, f.first.Add(time.Second))
	if f.w.Schedule.StorageHold != "server" {
		t.Fatal("late space drop not shown")
	}
}
func TestSpaceHoldsDoNotExtendAuthorization(t *testing.T) {
	f := newTestSchedule(t)
	f.authorize(t)
	f.s.spaceHeld = func() bool { return true }
	end, err := time.Parse(time.RFC3339Nano, f.w.ExpiresAt)
	if err != nil {
		t.Fatal(err)
	}
	f.fire(t, end)
	f.s.spaceHeld = func() bool { return false }
	f.fire(t, end.Add(time.Minute))
	if f.w.Schedule != nil || f.w.WorkRecovery == nil || f.w.WorkRecovery.Kind != orchestration.WorkRecoveryRenewAuthorization || f.w.Usage != (orchestration.WorkUsage{}) {
		t.Fatal("space hold changed expiry or spent allowance")
	}
	assertScalar(t, f.s, "SELECT count(*) FROM work_item_timers WHERE status='pending'", 0)
}

func TestWorkArchiveIsRevisionBoundAndDoesNotReopenWork(t *testing.T) {
	f := newTestSchedule(t)
	op := orchestration.WorkItemOperation{Kind: "archive", Revision: f.w.Revision, RequestID: newID()}
	_, err := f.s.OperateWorkItem(f.owner, f.w.ID, op, f.b)
	requireCode(t, err, "invalid_work_item")
	f.decide(t, "complete")
	op.RequestID, op.Revision = newID(), f.w.Revision
	_, err = f.s.OperateWorkItem(f.other, f.w.ID, op, f.b)
	requireCode(t, err, "forbidden")
	w, err := f.s.OperateWorkItem(f.owner, f.w.ID, op, f.b)
	if err != nil || w.Status != "completed" || w.ArchivedAt == "" || w.Usage != f.w.Usage {
		t.Fatal("invalid archive", w.Status, w.ArchivedAt, err)
	}
	check := func(view string, count int) {
		t.Helper()
		page, err := f.s.ListWorkItems(f.owner, WorkListOptions{View: view})
		if err != nil || len(page.Items) != count {
			t.Fatal(view, len(page.Items), err)
		}
	}
	check("done", 0)
	check("all", 0)
	check("archived", 1)
	f.refresh(t)
	f.decide(t, "unarchive")
	replayed, err := f.s.OperateWorkItem(f.owner, f.w.ID, op, f.b)
	if err != nil || replayed.Revision != w.Revision || replayed.ArchivedAt != w.ArchivedAt {
		t.Fatal("archive receipt lost", err)
	}
	op.RequestID = newID()
	_, err = f.s.OperateWorkItem(f.owner, f.w.ID, op, f.b)
	requireCode(t, err, "revision_conflict")
	f.refresh(t)
	if f.w.ArchivedAt != "" || f.w.Status != "completed" || f.w.Usage != w.Usage {
		t.Fatal("restoring closed Work changed execution")
	}
	check("done", 1)
	check("archived", 0)
	assertScalar(t, f.s, "SELECT count(*) FROM collaboration_tasks", 0)
}

func TestWorkArchiveReferencesOnlyMatchingHistoricalReceipts(t *testing.T) {
	f := newTestSchedule(t)
	f.req.Runs = 1
	f.authorize(t)
	f.fire(t, f.first)
	task := f.active(t)
	run, attempt := finishTaskTestRound(t, f.s, task, strings.Repeat("b", 40), orchestration.CoordinationIntent{
		CallID: newID(), Kind: "finish", Summary: "Saved report", WorkItemCompletion: &orchestration.WorkItemCompletion{CriteriaMet: true, Reason: "Verified the report."},
	})
	if err := f.s.ReconcileTask(ctx, task.ID); err != nil {
		t.Fatal(err)
	}
	f.refresh(t)
	commit := f.w.Result.Commit
	hash := strings.Repeat("d", 64)
	body := strings.Repeat("Inventory evidence ✓ ", 12)
	for i, receipt := range []string{body, body + " additional data"} {
		if _, err := f.s.db.Exec("INSERT INTO run_events(run_id,seq,type,text,created_at) VALUES(?,?,'assistant',?,?)", run.ID, 100+i, body, now()); err != nil {
			t.Fatal(err)
		}
		if _, err := f.s.db.Exec("INSERT INTO runner_event_receipts(operation_id,sequence,kind,text,payload_hash,created_at) VALUES(?,?,'assistant',?,?,?)", attempt.ID, 100+i, receipt, hash, now()); err != nil {
			t.Fatal(err)
		}
	}
	f.decide(t, "archive")
	assertScalar(t, f.s, "SELECT count(*) FROM runner_event_receipts WHERE sequence=100 AND event_run_id IS NOT NULL AND text=''", 1)
	assertScalar(t, f.s, "SELECT count(*) FROM runner_event_receipts WHERE sequence=101 AND event_run_id IS NULL AND text<>''", 1)
	f.decide(t, "unarchive")
	if f.w.Result.Commit != commit || !f.w.Result.Published || f.w.Status != "completed" {
		t.Fatal("lost publication")
	}
	for i, receipt := range []string{body, body + " additional data"} {
		if replay, err := f.s.RecordAttemptEvent(ctx, run.RunnerID, attempt.ID, int64(100+i), "assistant", receipt, hash); err != nil || !replay {
			t.Fatal("lost historical receipt", err)
		}
		_, err := f.s.RecordAttemptEvent(ctx, run.RunnerID, attempt.ID, int64(100+i), "assistant", receipt+"!", hash)
		requireCode(t, err, "request_conflict")
	}
}

func TestWorkArchivedPageFiltersBeforeCursor(t *testing.T) {
	s, owner, _, room, _, _ := taskFixture(t)
	var ids []string
	for _, action := range []string{"complete", "stop", "complete"} {
		w := createTestWork(t, s, owner, room)
		w = decideTestWork(t, s, owner, w, orchestration.WorkItemOperation{Kind: action})
		w = decideTestWork(t, s, owner, w, orchestration.WorkItemOperation{Kind: "archive"})
		ids = append(ids, w.ID)
	}
	opts := WorkListOptions{View: "archived", Limit: 1, Query: "RELEASE", RoomID: room.ID}
	for i := len(ids) - 1; i >= 0; i-- {
		page, err := s.ListWorkItems(owner, opts)
		if err != nil || len(page.Items) != 1 || page.Items[0].ArchivedAt == "" || page.Items[0].ID != ids[i] || page.HasMore != (i > 0) {
			t.Fatal("lost archived page", i, err)
		}
		opts.Cursor = page.NextCursor
		if i > 0 {
			wrong := opts
			wrong.View = "done"
			_, err = s.ListWorkItems(owner, wrong)
			requireCode(t, err, "invalid_page")
		}
	}
}
