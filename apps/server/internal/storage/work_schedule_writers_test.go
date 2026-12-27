package storage

import (
	"strings"
	"testing"
	"time"

	"github.com/cofy-x/camp/apps/server/internal/orchestration"
)

func TestWorkScheduleSerializesWritersBeforeFreezingFiles(t *testing.T) {
	first := newTestSchedule(t)
	first.authorize(t)
	room, err := first.s.GetRoom(first.owner, first.w.RoomID)
	if err != nil {
		t.Fatal(err)
	}
	add := func(access string) *scheduleFixture {
		t.Helper()
		agent, err := first.s.CreateRoomAgent(first.owner, room.ID, Agent{Name: "Other " + access, Handle: "other-" + access, Access: access, Enabled: true})
		if err != nil {
			t.Fatal(err)
		}
		f := *first
		f.w = createTestWork(t, f.s, f.owner, room)
		f.writer = agent
		f.req.AgentID = agent.ID
		f.first = f.first.Add(time.Second)
		f.req.ResumeAt = f.first.Format(time.RFC3339Nano)
		f.w, err = f.s.OperateWorkItem(f.owner, f.w.ID, f.reviewed(t), f.b)
		if err != nil {
			t.Fatal(err)
		}
		return &f
	}
	second := add("write")
	reader := add("read")
	// All three are candidates in the same initial read. The reader can run
	// immediately. The second writer still has its original untouched timer.
	first.fire(t, second.first)
	firstTask := first.active(t)
	reader.refresh(t)
	if reader.w.ActiveTaskID == "" {
		t.Fatal("a read-only job was unnecessarily delayed")
	}
	for _, delay := range []time.Duration{0, time.Minute, 2 * time.Minute} {
		second.fire(t, second.first.Add(delay))
		if second.w.ActiveTaskID != "" || second.w.Usage != (orchestration.WorkUsage{}) || second.w.Schedule.Started != 0 || second.w.Schedule.Dates[0] != second.req.ResumeAt {
			t.Fatal("waiting writer spent its allowance or advanced")
		}
	}
	if ok, err := first.s.queries().ScheduleWriterWaiting(ctx, second.w.ID); err != nil || !ok {
		t.Fatal("waiting writer not visible", err)
	}
	assertScalar(t, first.s, "SELECT count(*) FROM work_item_timers WHERE status='pending'", 1)
	head := strings.Repeat("b", 40)
	finishTaskTestRound(t, first.s, firstTask, head, orchestration.CoordinationIntent{CallID: newID(), Kind: "finish", Summary: "Verified inventory.", WorkItemCompletion: &orchestration.WorkItemCompletion{CriteriaMet: true, Reason: "All items counted."}})
	// The first checkpoint is ready but still private.
	second.fire(t, second.first.Add(2*time.Minute))
	if second.w.ActiveTaskID != "" {
		t.Fatal("draft exposed before publication")
	}
	if err = first.s.ReconcileTask(ctx, firstTask.ID); err != nil {
		t.Fatal(err)
	}
	second.fire(t, second.first.Add(2*time.Minute))
	task := second.active(t)
	if task.BaseSharedCommit != head || second.w.Schedule.Skipped != 2 || second.w.Usage.Tasks != 1 || second.w.Usage.FollowUps != 1 {
		t.Fatal("expected one admission using the published head", task.BaseSharedCommit, second.w.Schedule, second.w.Usage)
	}
}
