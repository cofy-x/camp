package storage

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/cofy-x/camp/apps/server/internal/orchestration"
)

type scheduleFixture struct {
	s            *Store
	owner, other context.Context
	writer       Agent
	w            orchestration.WorkItem
	first        time.Time
	req          orchestration.ScheduleRequest
	b            orchestration.ExecutionBudget
}

func newTestSchedule(t *testing.T) *scheduleFixture {
	t.Helper()
	s, owner, other, room, writer, _ := taskFixture(t)
	w, err := s.CreateWorkItem(owner, room.ID, orchestration.WorkItemInput{
		RequestID: newID(), Goal: "Check the local inventory and save a dated stock summary.",
	}, roomBudget)
	if err != nil {
		t.Fatal(err)
	}
	first := time.Now().UTC().Truncate(time.Second).Add(time.Hour)
	b := roomBudget
	b.Model, b.RuntimeKey = "fixture-model", "fixture-runtime"
	req := orchestration.ScheduleRequest{AgentID: writer.ID, ScheduleSpec: orchestration.ScheduleSpec{
		Repeat: "interval", IntervalMinutes: 1, TimeZone: "UTC", ResumeAt: first.Format(time.RFC3339Nano), Runs: 2, RequestsPerRun: 4,
	}}
	return &scheduleFixture{s: s, owner: owner, other: other, writer: writer, w: w, first: first, req: req, b: b}
}

func (f *scheduleFixture) reviewed(t *testing.T) orchestration.WorkItemOperation {
	t.Helper()
	preview, err := f.s.PreviewWorkSchedule(f.owner, f.w.ID, f.w.Revision, f.req, f.b)
	if err != nil {
		t.Fatal(err)
	}
	if preview.Grant == "" || len(preview.Dates) != min(3, f.req.Runs) || preview.Dates[0] != f.req.ResumeAt ||
		preview.AgentID != f.writer.ID || preview.Model != f.b.Model || preview.RunnerName == "" || preview.MaxTurns != 3 {
		t.Fatal("preview omitted the scope or changed the first run", preview)
	}
	req := f.req
	req.Grant = preview.Grant
	return orchestration.WorkItemOperation{RequestID: newID(), Revision: f.w.Revision, Kind: "schedule", Schedule: &req}
}

func (f *scheduleFixture) authorize(t *testing.T) {
	t.Helper()
	op := f.reviewed(t)
	w, err := f.s.OperateWorkItem(f.owner, f.w.ID, op, f.b)
	if err != nil {
		t.Fatal(err)
	}
	if w.Status != "waiting" || w.Schedule == nil || w.Schedule.Started != 0 || w.Schedule.Grant != op.Schedule.Grant || w.Usage != f.w.Usage {
		t.Fatal("authorization spent a run or lost the reviewed grant", w.Status, w.Schedule, w.Usage)
	}
	f.w = w
	assertScalar(t, f.s, "SELECT count(*) FROM work_item_timers WHERE status='pending'", 1)
}

func (f *scheduleFixture) refresh(t *testing.T) {
	t.Helper()
	w, err := f.s.GetWorkItem(f.owner, f.w.ID)
	if err != nil {
		t.Fatal(err)
	}
	f.w = w
}

func (f *scheduleFixture) fire(t *testing.T, at time.Time) {
	t.Helper()
	if err := f.s.fireWorkItemTimersAt(ctx, f.b, at); err != nil {
		t.Fatal(err)
	}
	f.refresh(t)
}

func (f *scheduleFixture) decide(t *testing.T, kind string) {
	t.Helper()
	w, err := f.s.OperateWorkItem(f.owner, f.w.ID, orchestration.WorkItemOperation{RequestID: newID(), Revision: f.w.Revision, Kind: kind}, f.b)
	if err != nil {
		t.Fatal(kind, err)
	}
	f.w = w
}

func (f *scheduleFixture) active(t *testing.T) CollaborationTask {
	t.Helper()
	task, err := f.s.GetTask(ctx, f.w.ActiveTaskID)
	if err != nil {
		t.Fatal("expected an active scheduled session", f.w.Status, f.w.Schedule, err)
	}
	if task.MaxTurns != 3 || task.MaxModelRequests != f.req.RequestsPerRun || !task.WorkItemCompletionAuthorized ||
		task.CurrentAgentID != f.writer.ID || len(task.Participants) != 1 || task.RequestedByUserID != f.w.OwnerUserID || task.Budget != f.b {
		t.Fatal("execution did not use the reviewed scope", task.MaxTurns, task.MaxModelRequests, task.CurrentAgentID, task.Budget)
	}
	return task
}

func TestWorkScheduleRequiresOwnerAndExactReviewedScope(t *testing.T) {
	f := newTestSchedule(t)
	op := f.reviewed(t)
	if _, err := f.s.PreviewWorkSchedule(f.other, f.w.ID, f.w.Revision, f.req, f.b); err == nil {
		t.Fatal("non-owner could review a grant")
	}
	_, err := f.s.OperateWorkItem(f.other, f.w.ID, op, f.b)
	requireCode(t, err, "forbidden")
	for _, change := range []string{"unreviewed", "runs", "requests", "start", "runtime", "mixed"} {
		b := f.b
		req := *op.Schedule
		bad := op
		bad.RequestID, bad.Schedule = newID(), &req
		switch change {
		case "unreviewed":
			req.Grant = ""
		case "runs":
			req.Runs++
		case "requests":
			req.RequestsPerRun++
		case "start":
			req.ResumeAt = f.first.Add(time.Minute).Format(time.RFC3339Nano)
		case "runtime":
			b.RuntimeKey += "-changed"
		case "mixed":
			bad.Budget = &f.w.Budget
		}
		if _, err := f.s.OperateWorkItem(f.owner, f.w.ID, bad, b); err == nil {
			t.Fatalf("accepted %s without a matching review", change)
		}
	}
	assertScalar(t, f.s, "SELECT count(*) FROM work_item_timers", 0)
	assertScalar(t, f.s, "SELECT count(*) FROM collaboration_tasks", 0)
	w, err := f.s.OperateWorkItem(f.owner, f.w.ID, op, f.b)
	if err != nil {
		t.Fatal(err)
	}
	f.fire(t, f.first)
	replayed, err := f.s.OperateWorkItem(f.owner, f.w.ID, op, f.b)
	if err != nil || replayed.Revision != w.Revision || replayed.ActiveTaskID != "" {
		t.Fatal("lost schedule receipt", err)
	}
	f.refresh(t)
	if f.w.ActiveTaskID == "" || f.w.Schedule == nil || f.w.Schedule.Started != 1 {
		t.Fatal("retry replaced an admitted run")
	}
	assertScalar(t, f.s, "SELECT count(*) FROM work_item_timers", 1)
	assertScalar(t, f.s, "SELECT count(*) FROM collaboration_tasks", 1)
}

func TestWorkScheduleRequiresFullRemainingBudget(t *testing.T) {
	f := newTestSchedule(t)
	for _, limit := range []string{"tasks", "follow-ups", "model requests"} {
		budget := f.w.Budget.WithDefaults()
		budget.MaxTasks, budget.MaxFollowUps, budget.MaxModelRequests = 2, 2, 8
		switch limit {
		case "tasks":
			budget.MaxTasks--
		case "follow-ups":
			budget.MaxFollowUps--
		case "model requests":
			budget.MaxModelRequests--
		}
		f.w = decideTestWork(t, f.s, f.owner, f.w, orchestration.WorkItemOperation{Kind: "authorize", Budget: &budget})
		_, err := f.s.PreviewWorkSchedule(f.owner, f.w.ID, f.w.Revision, f.req, f.b)
		requireCode(t, err, "work_budget_exhausted")
	}
	assertScalar(t, f.s, "SELECT count(*) FROM work_item_timers", 0)
	budget := f.w.Budget
	budget.MaxModelRequests++
	f.w = decideTestWork(t, f.s, f.owner, f.w, orchestration.WorkItemOperation{Kind: "authorize", Budget: &budget})
	f.authorize(t)
	f.fire(t, f.first)
	task := f.active(t)
	run, err := f.s.GetRun(ctx, task.ActiveRunID)
	if err != nil {
		t.Fatal(err)
	}
	run, a := prepareTestAttempt(t, f.s, run)
	for range f.req.RequestsPerRun {
		if err = f.s.BeginAttemptModel(ctx, a.ID, run.RunnerID); err != nil {
			t.Fatal(err)
		}
		if err = f.s.EndAttemptModel(ctx, a.ID); err != nil {
			t.Fatal(err)
		}
	}
	requireCode(t, f.s.BeginAttemptModel(ctx, a.ID, run.RunnerID), "task_budget_exhausted")
	f.refresh(t)
	if f.w.Usage.ModelRequests != 4 || f.w.Usage.ReservedModelRequests != 4 {
		t.Fatal("session spent a future allowance", f.w.Usage)
	}
}

func TestWorkScheduleRollbackRestartCoalescingAndPublication(t *testing.T) {
	f := newTestSchedule(t)
	f.authorize(t)
	if _, err := f.s.db.Exec("CREATE TRIGGER fail_admission BEFORE INSERT ON collaboration_tasks BEGIN SELECT RAISE(ABORT,'injected admission failure'); END"); err != nil {
		t.Fatal(err)
	}
	due := f.first.Add(2 * time.Minute)
	scan := due.Add(250 * time.Millisecond)
	if err := f.s.fireWorkItemTimersAt(ctx, f.b, scan); err == nil || !strings.Contains(err.Error(), "injected admission failure") {
		t.Fatal("expected transactional failure", err)
	}
	assertScalar(t, f.s, "SELECT count(*) FROM work_item_timers WHERE status='pending'", 1)
	assertScalar(t, f.s, "SELECT count(*) FROM collaboration_tasks", 0)
	if _, err := f.s.db.Exec("DROP TRIGGER fail_admission"); err != nil {
		t.Fatal(err)
	}

	var path string
	if err := f.s.db.QueryRow("SELECT file FROM pragma_database_list WHERE name='main'").Scan(&path); err != nil {
		t.Fatal(err)
	}
	other, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	issues := make(chan error, 2)
	for _, store := range []*Store{f.s, other} {
		go func() { issues <- store.fireWorkItemTimersAt(ctx, f.b, scan) }()
	}
	for range 2 {
		if err = <-issues; err != nil {
			t.Error(err)
		}
	}
	if err = other.Close(); err != nil {
		t.Fatal(err)
	}
	if err = f.s.Close(); err != nil {
		t.Fatal(err)
	}
	f.s, err = Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.s.Close()
	f.fire(t, scan)
	if f.w.Schedule == nil || f.w.Schedule.Started != 1 || f.w.Schedule.Skipped != 2 || f.w.Schedule.LastDueAt != due.Format(time.RFC3339Nano) ||
		f.w.Usage.Tasks != 1 || f.w.Usage.FollowUps != 1 || f.w.Usage.ReservedModelRequests != 4 {
		t.Fatal("outage was not coalesced exactly once", f.w.Schedule, f.w.Usage)
	}
	first := f.active(t)
	f.fire(t, due.Add(20*time.Second))
	if f.w.ActiveTaskID != first.ID {
		t.Fatal("an overlapping run replaced its predecessor")
	}
	assertScalar(t, f.s, "SELECT count(*) FROM collaboration_tasks", 1)
	assertScalar(t, f.s, "SELECT count(*) FROM work_item_timers WHERE status='pending'", 0)
	for index, letter := range []string{"b", "c"} {
		task := f.active(t)
		if index == 1 && (task.ID == first.ID || task.BaseSharedCommit != strings.Repeat("b", 40)) {
			t.Fatal("next run did not use the previous publication")
		}
		finishTaskTestRound(t, f.s, task, strings.Repeat(letter, 40), orchestration.CoordinationIntent{
			CallID: newID(), Kind: "finish", Summary: "Stock summary saved.", WorkItemCompletion: &orchestration.WorkItemCompletion{CriteriaMet: true, Reason: "Verified against the local inventory."},
		})
		assertScalar(t, f.s, "SELECT count(*) FROM work_item_timers WHERE status='pending'", 0)
		for range 2 {
			if err = f.s.ReconcileTask(ctx, task.ID); err != nil {
				t.Fatal(err)
			}
		}
		f.refresh(t)
		if f.w.Result == nil || !f.w.Result.Published || f.w.Result.TaskID != task.ID || f.w.Usage.ReservedModelRequests != 0 {
			t.Fatal("settlement lost the publication or kept an unused reservation", f.w.Result, f.w.Usage)
		}
		if index == 0 {
			next := due.Add(time.Minute)
			if f.w.Status != "waiting" || f.w.Schedule == nil || len(f.w.Schedule.Dates) != 1 || f.w.Schedule.Dates[0] != next.Format(time.RFC3339Nano) {
				t.Fatal("incorrect next date", f.w.Status, f.w.Schedule)
			}
			assertScalar(t, f.s, "SELECT count(*) FROM work_item_timers WHERE status='pending'", 1)
			f.fire(t, next.Add(-time.Nanosecond))
			if f.w.ActiveTaskID != "" {
				t.Fatal("ran before scheduled time")
			}
			f.fire(t, next.Add(250*time.Millisecond))
		}
	}
	f.fire(t, due.Add(time.Hour))
	if f.w.Status != "completed" || f.w.Usage.Tasks != 2 || f.w.Usage.FollowUps != 2 || f.w.ActiveTaskID != "" {
		t.Fatal("series did not stop at the reviewed limit", f.w.Status, f.w.Usage)
	}
	assertScalar(t, f.s, "SELECT count(*) FROM work_item_timers WHERE status='pending'", 0)
	assertScalar(t, f.s, "SELECT count(*) FROM collaboration_tasks", 2)
	assertScalar(t, f.s, "SELECT count(*) FROM work_item_evidence WHERE kind='task.result'", 2)
	assertScalar(t, f.s, "SELECT count(*) FROM automation_evaluations", 0)
}

func TestWorkScheduleBlocksChangedAuthorityUntilReviewed(t *testing.T) {
	for _, change := range []string{"model", "runner", "agent", "unconfigured"} {
		t.Run(change, func(t *testing.T) {
			f := newTestSchedule(t)
			f.authorize(t)
			switch change {
			case "model":
				f.b.Model = "different-model"
			case "runner":
				room, err := f.s.GetRoom(f.owner, f.w.RoomID)
				if err != nil {
					t.Fatal(err)
				}
				runner, _ := enrollTestRunner(t, f.s, f.owner, "gamma")
				if _, err = f.s.SetRoomRunner(f.owner, room.ID, runner.ID, room.RunnerRevision); err != nil {
					t.Fatal(err)
				}
			case "agent":
				f.writer.Instructions = "Use a different inventory process."
				if _, err := f.s.SaveAgent(f.owner, f.writer); err != nil {
					t.Fatal(err)
				}
			case "unconfigured":
				f.b = orchestration.ExecutionBudget{}
			}
			f.fire(t, f.first)
			f.fire(t, f.first.Add(time.Hour))
			if f.w.Status != "needs_attention" || f.w.Schedule == nil || !f.w.Schedule.Paused || f.w.Usage != (orchestration.WorkUsage{}) ||
				f.w.WorkRecovery == nil || attentionFor(t, f.s, f.owner).Total != 1 {
				t.Fatal("changed permission was not surfaced once", f.w.Status, f.w.Schedule, f.w.Usage, f.w.WorkRecovery)
			}
			assertScalar(t, f.s, "SELECT count(*) FROM work_item_timers WHERE status='pending'", 0)
			assertScalar(t, f.s, "SELECT count(*) FROM collaboration_tasks", 0)
			if _, err := f.s.OperateWorkItem(f.owner, f.w.ID, orchestration.WorkItemOperation{RequestID: newID(), Revision: f.w.Revision, Kind: "resume_schedule"}, f.b); err == nil {
				t.Fatal("resumed a blocked grant")
			}
			f.decide(t, "end_schedule")
			if f.w.Schedule != nil || f.w.Status != "open" || attentionFor(t, f.s, f.owner).Total != 0 {
				t.Fatal("ending blocked work did not resolve its exception")
			}
		})
	}
}

func TestWorkSchedulePauseResumeAndRevokeFenceOldTimer(t *testing.T) {
	for _, kind := range []string{"end_schedule", "stop"} {
		t.Run(kind, func(t *testing.T) {
			f := newTestSchedule(t)
			f.authorize(t)
			for _, other := range []string{"execute", "wait", "authorize", "delegate"} {
				op := orchestration.WorkItemOperation{Kind: other, RequestID: newID(), Revision: f.w.Revision}
				switch other {
				case "execute":
					op.ParticipantAgentIDs = []string{f.writer.ID}
				case "wait":
					op.WaitCondition = "Check inventory later"
				case "authorize":
					op.Budget = &f.w.Budget
				}
				if _, err := f.s.OperateWorkItem(f.owner, f.w.ID, op, f.b); err == nil {
					t.Fatal("other operation changed the grant", other)
				}
			}
			f.decide(t, "pause_schedule")
			if f.w.Schedule == nil || !f.w.Schedule.Paused || len(f.w.Schedule.Dates) > 0 {
				t.Fatal("pause still offered a future run", f.w.Schedule)
			}
			assertScalar(t, f.s, "SELECT count(*) FROM work_item_timers WHERE status='pending'", 0)
			f.decide(t, "resume_schedule")
			if f.w.Schedule == nil || f.w.Schedule.Paused || len(f.w.Schedule.Dates) == 0 || f.w.Schedule.Dates[0] != f.req.ResumeAt {
				t.Fatal("resume lost cadence")
			}
			assertScalar(t, f.s, "SELECT count(*) FROM work_item_timers WHERE status='pending'", 1)
			f.decide(t, kind)
			f.fire(t, f.first)
			if f.w.Schedule != nil || (kind == "stop" && f.w.Status != "cancelled") || (kind == "end_schedule" && f.w.Status != "open") {
				t.Fatal("revocation left an active grant", f.w.Status, f.w.Schedule)
			}
			assertScalar(t, f.s, "SELECT count(*) FROM work_item_timers WHERE status='pending'", 0)
			assertScalar(t, f.s, "SELECT count(*) FROM collaboration_tasks", 0)
		})
	}
}

func TestWorkScheduleExpiredAndLateScansNeverBackfill(t *testing.T) {
	f := newTestSchedule(t)
	f.req.Repeat, f.req.IntervalMinutes = "daily", 0
	f.authorize(t)
	f.fire(t, f.first.Add(49*time.Hour+time.Second))
	if f.w.Schedule == nil || f.w.Schedule.Skipped != 3 || f.w.Usage != (orchestration.WorkUsage{}) ||
		len(f.w.Schedule.Dates) != 2 || f.w.Schedule.Dates[0] != f.first.AddDate(0, 0, 3).Format(time.RFC3339Nano) {
		t.Fatal("missed days consumed runs or changed the cadence", f.w.Schedule, f.w.Usage)
	}
	expiry, err := time.Parse(time.RFC3339Nano, f.w.ExpiresAt)
	if err != nil {
		t.Fatal(err)
	}
	for range 2 {
		f.fire(t, expiry)
	}
	if f.w.Schedule != nil || f.w.WorkRecovery == nil || f.w.WorkRecovery.Kind != orchestration.WorkRecoveryRenewAuthorization {
		t.Fatal("expired series did not require reauthorization", f.w.Schedule, f.w.WorkRecovery)
	}
	assertScalar(t, f.s, "SELECT count(*) FROM work_item_evidence WHERE kind='workitem.deadline'", 1)
	assertScalar(t, f.s, "SELECT count(*) FROM work_item_timers WHERE status='pending'", 0)
	assertScalar(t, f.s, "SELECT count(*) FROM collaboration_tasks", 0)
}

func TestWorkScheduleNeverReplaysUnconfirmedModelRequest(t *testing.T) {
	f := newTestSchedule(t)
	f.authorize(t)
	f.fire(t, f.first)
	task := f.active(t)
	run, err := f.s.GetRun(ctx, task.ActiveRunID)
	if err != nil {
		t.Fatal(err)
	}
	run, a := prepareTestAttempt(t, f.s, run)
	if err = f.s.BeginAttemptModel(ctx, a.ID, run.RunnerID); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if _, err = f.s.InterruptAttempt(ctx, a.ID, "Lost the model response during restart."); err != nil {
			t.Fatal(err)
		}
		f.fire(t, f.first.Add(4*time.Minute))
	}
	if f.w.ActiveTaskID != task.ID || f.w.Usage.ModelRequests != 1 || f.w.Usage.ReservedModelRequests != 4 || f.w.Schedule == nil || f.w.Schedule.Started != 1 ||
		f.w.Execution == nil || f.w.Execution.Status != "needs_attention" {
		t.Fatal("uncertain request lost its charge or active recovery", f.w.Execution, f.w.Usage, f.w.Schedule)
	}
	assertScalar(t, f.s, "SELECT count(*) FROM work_item_timers WHERE status='pending'", 0)
	assertScalar(t, f.s, "SELECT count(*) FROM collaboration_tasks", 1)
	runs, err := f.s.ListTaskRuns(ctx, task.ID)
	if err != nil || len(runs) != 1 || runs[0].Status != "interrupted" {
		t.Fatal("replayed an interrupted run", len(runs), err)
	}
	_, err = f.s.OperateTask(f.owner, task.ID, "continue", orchestration.TaskOperation{
		RequestID: newID(), Revision: f.w.Execution.Revision, AddModelRequests: 1,
	})
	requireCode(t, err, "invalid_work_item")
	f.decide(t, "stop")
	f.fire(t, f.first.Add(time.Hour))
	if f.w.Status != "cancelled" || f.w.Schedule != nil || f.w.Usage.ModelRequests != 1 || f.w.Usage.ReservedModelRequests != 1 {
		t.Fatal("stop lost the charge or retained unused authority", f.w.Status, f.w.Schedule, f.w.Usage)
	}
}

func TestWorkScheduleNegativeJudgmentPreservesPublishedResultAndBlocks(t *testing.T) {
	f := newTestSchedule(t)
	f.authorize(t)
	f.fire(t, f.first)
	task := f.active(t)
	finishTaskTestRound(t, f.s, task, strings.Repeat("b", 40), orchestration.CoordinationIntent{
		CallID: newID(), Kind: "finish", Summary: "Stock totals saved with an unresolved discrepancy.", WorkItemCompletion: &orchestration.WorkItemCompletion{CriteriaMet: false, Reason: "The inventory count requires a manual check."},
	})
	if err := f.s.ReconcileTask(ctx, task.ID); err != nil {
		t.Fatal(err)
	}
	f.fire(t, f.first.Add(5*time.Minute))
	if f.w.Result == nil || !f.w.Result.Published || f.w.Status != "needs_attention" || f.w.Schedule == nil || !f.w.Schedule.Paused ||
		f.w.ActiveTaskID != "" || f.w.Usage.Tasks != 1 {
		t.Fatal("published but incomplete work did not stop for review", f.w.Status, f.w.Schedule, f.w.Result)
	}
	assertScalar(t, f.s, "SELECT count(*) FROM work_item_timers WHERE status='pending'", 0)
}

func TestWorkScheduleMigrationPreservesJournalAndSequence(t *testing.T) {
	s := unmigratedStore(t)
	if err := s.applyMigrations(ctx, migrationSourcesThrough(t, 50)); err != nil {
		t.Fatal(err)
	}
	owner, _ := teamUsers(t, s)
	runner, _ := enrollTestRunner(t, s, owner, "alpha")
	room, writer := remoteTestRoom(t, s, owner, runner)
	sendRemoteTestRun(t, s, owner, room, writer, "before-upgrade")
	startTask(t, s, owner, room, writer)
	assertScalar(t, s, "SELECT count(*) FROM orchestration_records", 2)
	journal := func() string {
		t.Helper()
		var raw string
		if err := s.db.QueryRow("SELECT json_group_array(json_array(seq,source,event_id,room_id,message_id,task_id,value) ORDER BY seq) FROM orchestration_records").Scan(&raw); err != nil {
			t.Fatal(err)
		}
		return raw
	}
	original := journal()
	if err := s.migrate(ctx); err != nil {
		t.Fatal(err)
	}
	if journal() != original {
		t.Fatal("migration changed an existing admission or its sequence")
	}
	sendRemoteTestRun(t, s, owner, room, writer, "after-upgrade")
	records := admissionRecords(t, s, room.ID)
	if len(records) != 3 || records[2].Seq <= records[1].Seq || records[2].Trigger.Schedule != nil {
		t.Fatal("journal did not continue after migration")
	}
}

func TestWorkScheduleJournalBindsOneOccurrenceToOwnerScope(t *testing.T) {
	f := newTestSchedule(t)
	f.authorize(t)
	grant := f.w.Schedule.Grant
	due := f.first.Add(2 * time.Minute)
	f.fire(t, due)
	task := f.active(t)
	records := admissionRecords(t, f.s, f.w.RoomID)
	if len(records) != 1 || len(records[0].Mandates) != 1 {
		t.Fatal("expected exactly one grant", len(records))
	}
	tr, m := records[0].Trigger, records[0].Mandates[0]
	if tr.ActorKind != "system" || tr.ActorID != "timer" || tr.WorkItemID != f.w.ID || tr.TaskID != task.ID ||
		tr.Schedule == nil || tr.Schedule.Grant != grant || tr.Schedule.DueAt != due.Format(time.RFC3339Nano) || tr.Schedule.Number != 1 ||
		len(f.w.Timers) != 1 || f.w.Timers[0].Status != "fired" || tr.SourceEventID != f.w.Timers[0].EventID {
		t.Fatal("admission is not linked to the reviewed occurrence and timer", tr, f.w.Timers)
	}
	if m.RequestedByUserID != f.w.OwnerUserID || m.MaxRounds != 3 || m.MaxModelRequests != f.req.RequestsPerRun || len(m.Participants) != 1 ||
		m.Participants[0].AgentID != f.writer.ID || m.Participants[0].RunnerID != task.Participants[0].RunnerID || m.BaseCommit != task.BaseSharedCommit {
		t.Fatal("journal did not retain the exact grant", m)
	}
	// Even a different event and timer cannot consume this Work/date twice.
	const insertAgain = `INSERT INTO orchestration_records(source,event_id,room_id,message_id,task_id,value)
		SELECT source,?1,room_id,message_id,task_id,json_set(value,'$.trigger.eventId',?1,'$.trigger.sourceEventId',?2,
			'$.trigger.schedule.grant',?3,'$.trigger.schedule.dueAt',?4) FROM orchestration_records WHERE task_id=?5`
	_, err := f.s.db.Exec(insertAgain, remoteHash([]byte("second event")), "timer:"+newID(), grant, tr.Schedule.DueAt, task.ID)
	if err == nil || !strings.Contains(err.Error(), "scheduled_work_occurrence") {
		t.Fatal("duplicate occurrence escaped the unique index", err)
	}
	_, err = f.s.db.Exec(insertAgain, remoteHash([]byte("unreviewed event")), "timer:"+newID(), "", due.Add(time.Minute).Format(time.RFC3339Nano), task.ID)
	if err == nil || !strings.Contains(err.Error(), "CHECK constraint failed") {
		t.Fatal("timer without a grant entered history", err)
	}
	// A clock correction can make a consumed slot appear future again. A new
	// grant must surface it for review without failing every subsequent scan.
	finishTaskTestRound(t, f.s, task, strings.Repeat("b", 40), orchestration.CoordinationIntent{
		CallID: newID(), Kind: "finish", Summary: "Saved.", WorkItemCompletion: &orchestration.WorkItemCompletion{CriteriaMet: true, Reason: "Verified totals."},
	})
	if err = f.s.ReconcileTask(ctx, task.ID); err != nil {
		t.Fatal(err)
	}
	f.refresh(t)
	f.decide(t, "end_schedule")
	f.req.Runs = 1
	f.authorize(t)
	f.fire(t, due)
	if f.w.Status != "needs_attention" || f.w.Schedule == nil || !f.w.Schedule.Paused || f.w.Usage.Tasks != 1 || f.w.Usage.FollowUps != 1 {
		t.Fatal("a second grant consumed the same occurrence", f.w.Status, f.w.Schedule, f.w.Usage)
	}
	assertScalar(t, f.s, "SELECT count(*) FROM orchestration_records", 1)
	assertScalar(t, f.s, "SELECT count(*) FROM collaboration_tasks", 1)
}

func TestWorkScheduleCannotSubscribeActiveTaskEvenAfterEndingSeries(t *testing.T) {
	f := newTestSchedule(t)
	room, err := f.s.GetRoom(f.owner, f.w.RoomID)
	if err != nil {
		t.Fatal(err)
	}
	root := sharedRoomThread(t, f.s, f.owner, room)
	thread := room.ID + ":" + root
	f.authorize(t)
	f.fire(t, f.first)
	task := f.active(t)
	assertNoSubscription := func() {
		t.Helper()
		_, err := f.s.SetTaskSubscription(f.owner, task.ID, orchestration.SubscriptionInput{
			RequestID: newID(), SourceID: "room", ThreadKey: thread, Enabled: true,
		})
		requireCode(t, err, "invalid_subscription")
		subs, err := f.s.TaskSubscriptions(f.owner, task.ID)
		if err != nil || len(subs) != 0 {
			t.Fatal("unexpected conversation route", subs, err)
		}
	}
	assertNoSubscription()
	f.decide(t, "end_schedule")
	if f.w.Schedule != nil || f.w.ActiveTaskID != task.ID {
		t.Fatal("ending future starts interrupted the active run")
	}
	_, err = f.s.OperateWorkItem(f.owner, f.w.ID, orchestration.WorkItemOperation{
		RequestID: newID(), Revision: f.w.Revision, Kind: "follow", MessageID: root,
	}, f.b)
	if err == nil {
		t.Fatal("a Work watch changed the scheduled run’s input authority")
	}
	assertNoSubscription()
}

func TestWorkScheduleHumanAnswerAndPauseKeepExistingGrant(t *testing.T) {
	f := newTestSchedule(t)
	f.authorize(t)
	f.fire(t, f.first)
	initial := f.active(t)
	finishTaskTestRound(t, f.s, initial, "", orchestration.CoordinationIntent{CallID: newID(), Kind: "ask_person", Question: "Should the totals include incoming shipments?"})
	f.fire(t, f.first.Add(3*time.Minute))
	if f.w.CurrentDecision == nil || f.w.CurrentDecision.ID == "" || f.w.ActiveTaskID != initial.ID || attentionFor(t, f.s, f.owner).Total != 1 {
		t.Fatal("question was not retained across missed starts", f.w.CurrentDecision, f.w.ActiveTaskID)
	}
	op := orchestration.WorkItemOperation{RequestID: newID(), Revision: f.w.Revision, Kind: "answer", QuestionID: f.w.CurrentDecision.ID, Content: "List incoming shipments separately."}
	for range 2 {
		if _, err := f.s.OperateWorkItem(f.owner, f.w.ID, op, f.b); err != nil {
			t.Fatal(err)
		}
	}
	f.refresh(t)
	next := f.active(t)
	if next.ID != initial.ID || next.ActiveRunID == initial.ActiveRunID || next.TurnsUsed != 1 || next.Question == nil || next.Question.Answer != op.Content ||
		f.w.Usage.Tasks != 1 || f.w.Usage.FollowUps != 1 || f.w.Usage.ReservedModelRequests != f.req.RequestsPerRun {
		t.Fatal("answer lost the question or expanded the grant", next.Question, f.w.Usage)
	}
	f.decide(t, "pause")
	_, _, err := f.s.ClaimRemoteRun(ctx, next.ActiveRunID, next.Participants[0].RunnerID, time.Minute)
	requireCode(t, err, "run_busy")
	f.decide(t, "resume")
	f.decide(t, "pause_schedule")
	if f.w.DispatchPaused || !f.w.Schedule.Paused {
		t.Fatal("holding future starts also paused the active session")
	}
	finishTaskTestRound(t, f.s, next, strings.Repeat("b", 40), orchestration.CoordinationIntent{
		CallID: newID(), Kind: "finish", Summary: "Inventory saved with a separate incoming column.", WorkItemCompletion: &orchestration.WorkItemCompletion{CriteriaMet: true, Reason: "Checked against both stock and incoming lists."},
	})
	if err = f.s.ReconcileTask(ctx, next.ID); err != nil {
		t.Fatal(err)
	}
	f.fire(t, f.first.Add(time.Hour))
	if f.w.ActiveTaskID != "" || f.w.Schedule == nil || !f.w.Schedule.Paused || f.w.Result == nil || !f.w.Result.Published || f.w.Usage.Tasks != 1 {
		t.Fatal("pause cancelled the current result or allowed a new run", f.w.Schedule, f.w.Result, f.w.Usage)
	}
	assertScalar(t, f.s, "SELECT count(*) FROM work_item_timers WHERE status='pending'", 0)
	assertScalar(t, f.s, "SELECT count(*) FROM collaboration_tasks", 1)
	assertScalar(t, f.s, "SELECT count(*) FROM runs", 2)
}

func TestWorkScheduleAppliesCustomCompletionTest(t *testing.T) {
	f := newTestSchedule(t)
	const criteria = "Include the item numbers and verify every subtotal."
	f.w = decideTestWork(t, f.s, f.owner, f.w, orchestration.WorkItemOperation{Kind: "completion", CompletionMode: "human", CompletionCriteria: criteria})
	f.authorize(t)
	f.fire(t, f.first)
	task := f.active(t)
	if task.WorkItemCompletionCriteria != criteria || task.Schedule == nil || task.Schedule.Grant != f.w.Schedule.Grant {
		t.Fatal("scheduled session changed the reviewed completion test")
	}
}
