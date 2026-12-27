package storage

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"

	"github.com/cofy-x/camp/apps/server/internal/orchestration"
	"github.com/cofy-x/camp/apps/server/internal/rejection"
	"github.com/cofy-x/camp/apps/server/internal/storage/internal/sqlgen"
)

// A fired timer is the durable receipt for one admission. The transaction
// contains no network calls. A Runner can only claim the committed queue row.
func fireScheduledWork(ctx context.Context, tx *sql.Tx, q *sqlgen.Queries, w orchestration.WorkItem, timer sqlgen.WorkItemTimer, b orchestration.ExecutionBudget, at time.Time) error {
	s := w.Schedule
	if s.Paused || w.ActiveTaskID != "" || w.Status != "waiting" || len(s.Dates) == 0 || s.Dates[0] != timer.DueAt {
		return q.CancelWorkTimers(ctx, w.ID)
	}
	expected, err := time.Parse(time.RFC3339Nano, timer.DueAt)
	if err != nil {
		return err
	}
	if expected.After(at) {
		return nil
	}
	expiry, err := time.Parse(time.RFC3339Nano, w.ExpiresAt)
	if err != nil {
		return err
	}
	// A heartbeat may have arrived after the scan. Defer before any firing
	// fact, reservation, occurrence number or snapshot is written.
	if hold, err := q.ScheduleStorageHold(ctx, w.ID); err != nil {
		return err
	} else if hold != "" {
		return errWorkTimerDeferred
	}
	// Another timer may have admitted a writer after the read-only scan.
	// Keep this timer pending until the current head can be frozen safely.
	if s.Access == "write" {
		busy, err := q.ScheduleWriterWaiting(ctx, w.ID)
		if err != nil {
			return err
		}
		if busy {
			return errWorkTimerDeferred
		}
	}
	due, skipped := s.Due(expected, at, expiry)
	s.Skipped += skipped
	s.Dates = []string{}
	note := fmt.Sprintf("Scheduled AI work from %s. Skipped %s.", timer.DueAt, workCount(skipped, "overdue start"))
	ev := orchestration.SourceEvent{ID: "timer:" + timer.ID, RoomID: w.RoomID, SourceID: "timer", ThreadKey: "workitem:" + w.ID, WorkItemID: w.ID, CausationID: timer.ID, Kind: "timer.fired", ActorKind: "system", ActorID: "timer", Content: note, OccurredAt: at.UTC().Format(time.RFC3339Nano), Status: "context"}
	if err = insertWorkFact(ctx, q, &w, ev); err != nil {
		return err
	}
	if err = q.FireWorkTimer(ctx, sqlgen.FireWorkTimerParams{ID: timer.ID, EventID: ev.ID}); err != nil {
		return err
	}
	if skipped > 0 {
		if err = recordSchedule(ctx, q, w, "scheduled_skip", note, "", ev.ID); err != nil {
			return err
		}
	}
	if due == "" {
		s.LastDueAt, s.LastOutcome = timer.DueAt, "Skipped overdue start"
		s.Through = at.UTC().Format(time.RFC3339Nano)
		s.Advance(at)
		return rearmSchedule(ctx, q, &w)
	}
	// Keep the timer receipt on a business rejection, but undo every partial
	// reservation or queue write. A database error rolls back only this timer.
	if _, err = tx.ExecContext(ctx, "SAVEPOINT scheduled_start"); err != nil {
		return err
	}
	candidate, progress := w, *s
	candidate.Schedule = &progress
	err = startScheduledWork(ctx, q, &candidate, b, at, due, ev.ID)
	if err != nil {
		var denied *rejection.Error
		if !errors.As(err, &denied) {
			return err
		}
		if _, err = tx.ExecContext(ctx, "ROLLBACK TO scheduled_start"); err != nil {
			return err
		}
		if _, err = tx.ExecContext(ctx, "RELEASE scheduled_start"); err != nil {
			return err
		}
		s.LastDueAt = due
		return blockSchedule(ctx, q, &w, denied.Message, "", ev.ID)
	}
	if _, err = tx.ExecContext(ctx, "RELEASE scheduled_start"); err != nil {
		return err
	}
	return saveWorkItem(ctx, q, &candidate)
}

func startScheduledWork(ctx context.Context, q *sqlgen.Queries, w *orchestration.WorkItem, b orchestration.ExecutionBudget, at time.Time, due, eventID string) error {
	if err := recheckSchedule(ctx, q, *w, b, at); err != nil {
		return err
	}
	// The unique journal index is the final fence. Reject an already consumed
	// instant cleanly even across a new grant after a system clock correction.
	seen, err := q.HasScheduledOccurrence(ctx, sqlgen.HasScheduledOccurrenceParams{WorkItemID: w.ID, DueAt: due})
	if err != nil {
		return err
	}
	if seen {
		return problem("revision_conflict", "This scheduled start was already recorded.")
	}
	s := w.Schedule
	s.Started++
	s.Through, s.LastDueAt, s.LastOutcome = due, due, "Started"
	w.Usage.FollowUps++
	in := orchestration.SessionInput{Goal: w.Goal, ParticipantAgentIDs: []string{s.AgentID}, FirstAgentID: s.AgentID}
	task, err := createWorkTask(ctx, q, w, in, b, taskCreation{RequesterUserID: w.OwnerUserID, OriginAuthorKind: "system", OriginAuthorName: "Schedule", MaxTurns: s.MaxTurns, MaxModelRequests: s.RequestsPerRun})
	if err != nil {
		return err
	}
	task.Schedule = &orchestration.ScheduleRef{Grant: s.Grant, DueAt: due, Number: s.Started, TimeZone: s.TimeZone, Runs: s.Runs}
	if err = queueWorkTask(ctx, q, w, &task, s.AgentID, task.Goal); err != nil {
		return err
	}
	work := orchestration.Work{Kind: "task", ID: task.ID, Revision: task.Revision}
	decision, err := orchestration.TaskDecision(orchestration.TaskStart)
	if err != nil {
		return err
	}
	decision.Work = []orchestration.Work{work}
	decision.Reason = "approved_schedule"
	record := orchestration.Record{
		Trigger:  orchestration.Trigger{Schedule: task.Schedule, WorkItemID: w.ID, Source: "task", EventID: remoteHash([]byte("schedule:" + eventID)), Kind: orchestration.TaskStart, ActorKind: "system", ActorID: "timer", RoomID: w.RoomID, ThreadRootID: task.ThreadRootID, MessageID: task.OriginMessageID, TaskID: task.ID, SourceEventID: eventID, InputRevision: task.InputRevision, OccurredAt: task.UpdatedAt},
		Decision: decision, Mandates: []orchestration.Mandate{taskMandate(task, work)},
	}
	if err = recordOrchestration(ctx, q, record); err != nil {
		return err
	}
	return recordSchedule(ctx, q, *w, "scheduled_start", fmt.Sprintf("Started run %d of %d for %s. Reserved %s.", s.Started, s.Runs, due, workCount(s.RequestsPerRun, "model request")), task.ID, eventID)
}

func recordSchedule(ctx context.Context, q *sqlgen.Queries, w orchestration.WorkItem, kind, reason, taskID string, evidence ...string) error {
	return appendWorkDecision(ctx, q, w, orchestration.WorkDecision{Kind: kind, Reason: reason, ActorKind: "system", ActorID: "timer", TaskID: taskID, EvidenceIDs: evidence})
}

func blockSchedule(ctx context.Context, q *sqlgen.Queries, w *orchestration.WorkItem, reason, taskID string, evidence ...string) error {
	s := w.Schedule
	s.Paused, s.Dates, s.LastOutcome = true, []string{}, reason
	message := "Schedule paused. " + reason + " Review Activity and end this schedule before authorizing another."
	w.MarkRecovery(orchestration.WorkRecovery{Kind: orchestration.WorkRecoveryReviewActivity, Message: message, TaskID: taskID}, "")
	if err := recordSchedule(ctx, q, *w, "scheduled_blocked", message, taskID, evidence...); err != nil {
		return err
	}
	if err := workNotice(ctx, q, w, "work_item_attention", message); err != nil {
		return err
	}
	return saveWorkItem(ctx, q, w)
}

func rearmSchedule(ctx context.Context, q *sqlgen.Queries, w *orchestration.WorkItem) error {
	if w.Schedule.Paused {
		w.Wait("Schedule paused")
	} else {
		if len(w.Schedule.Dates) == 0 {
			return blockSchedule(ctx, q, w, "No more starts fit before expiry.", "")
		}
		w.Wait("Scheduled AI work")
		if err := scheduleWorkWait(ctx, q, *w, "", w.Schedule.Dates[0]); err != nil {
			return err
		}
	}
	return saveWorkItem(ctx, q, w)
}

// No timer exists while a run is queued, paused, awaiting input or publishing.
// Only its unique, final result can arm the next strictly future occurrence.
func settleScheduledWork(ctx context.Context, q *sqlgen.Queries, w *orchestration.WorkItem, t CollaborationTask, at time.Time) error {
	s := w.Schedule
	var err error
	if w.Expired(at) {
		w.ObserveExpiry(at)
		if err = workNotice(ctx, q, w, "work_item_attention", "The schedule expired. Review the last result before authorizing further work."); err != nil {
			return err
		}
		return saveWorkItem(ctx, q, w)
	}
	if t.Schedule == nil || t.Schedule.Grant != s.Grant || t.Schedule.DueAt != s.LastDueAt || t.Schedule.Number != s.Started {
		return blockSchedule(ctx, q, w, "The last result does not match the authorized occurrence.", t.ID, "task-result:"+t.ID)
	}
	if t.Status != "completed" || !t.WorkItemCompletionAuthorized || t.WorkItemCompletion == nil || !t.WorkItemCompletion.CriteriaMet || t.WorkItemCompletionCriteria != w.ScheduledCriteria() {
		return blockSchedule(ctx, q, w, "The last run did not confirm completion of its goal.", t.ID, "task-result:"+t.ID)
	}
	s.LastOutcome = "Completed"
	final := s.Started >= s.Runs
	skipped := 0
	if !final {
		skipped = s.Advance(at)
	}
	note := fmt.Sprintf("Finished run %d of %d using %d of %s. Skipped %s while busy.", s.Started, s.Runs, t.ModelRequestsUsed, workCount(s.RequestsPerRun, "model request"), workCount(skipped, "start"))
	if err = recordSchedule(ctx, q, *w, "scheduled_finish", note, t.ID, "task-result:"+t.ID); err != nil {
		return err
	}
	if !final {
		return rearmSchedule(ctx, q, w)
	}
	message := fmt.Sprintf("Schedule complete. Finished %s, skipped %s.", workCount(s.Started, "run"), workCount(s.Skipped, "start"))
	w.Schedule = nil
	w.Status = "completed"
	if err = recordSchedule(ctx, q, *w, "complete", message, t.ID, "task-result:"+t.ID); err != nil {
		return err
	}
	if err = workNotice(ctx, q, w, "work_item_finished", message); err != nil {
		return err
	}
	return saveWorkItem(ctx, q, w)
}
