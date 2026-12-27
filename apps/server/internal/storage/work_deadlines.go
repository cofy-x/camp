package storage

import (
	"context"
	"time"

	"github.com/cofy-x/camp/apps/server/internal/orchestration"
	"github.com/cofy-x/camp/apps/server/internal/storage/internal/sqlgen"
)

// Deadlines stop unattended matters even when no follow-up timer was installed,
// including after a Server outage. An observed expiry fences duplicate scans.
func expireWorkItem(ctx context.Context, q *sqlgen.Queries, candidate sqlgen.WorkItem, observedAt time.Time) error {
	w, err := getWorkItem(ctx, q, candidate.ID)
	if err != nil {
		return err
	}
	// A renewal or another deadline scan can invalidate the observed grant.
	if w.Revision != candidate.Revision {
		return errWorkTimerDeferred
	}
	return observeWorkDeadline(ctx, q, w, observedAt)
}

// Both the deadline scan and run reconciliation can see expiry first. Commit
// the same evidence, notice and release regardless of which worker wins.
func observeWorkDeadline(ctx context.Context, q *sqlgen.Queries, w orchestration.WorkItem, observedAt time.Time) error {
	observed, notify := w.ObserveExpiry(observedAt)
	if !observed {
		return errWorkTimerDeferred
	}
	ev := orchestration.SourceEvent{ID: "deadline:" + w.ID + ":" + remoteHash([]byte(w.ExpiresAt)), RoomID: w.RoomID, SourceID: "timer", ThreadKey: "workitem:" + w.ID, WorkItemID: w.ID, CausationID: w.ID, Kind: "workitem.deadline", ActorKind: "system", ActorID: "timer", Content: "The matter's deadline has passed. Further execution requires explicit authorization with a future deadline.", OccurredAt: observedAt.Format(time.RFC3339Nano), Status: "context"}
	if err := insertWorkFact(ctx, q, &w, ev); err != nil {
		return err
	}
	if err := q.CancelWorkTimers(ctx, w.ID); err != nil {
		return err
	}
	if w.ActiveTaskID != "" {
		t, err := getTask(ctx, q, w.ActiveTaskID)
		if err != nil {
			return err
		}
		if unclaimedOccurrence(t) {
			// The first claim increments TurnsUsed in the same transaction
			// that creates the Attempt. No Runner can have received this Run.
			if err = saveWorkItem(ctx, q, &w); err != nil {
				return err
			}
			return cancelUnclaimedOccurrence(ctx, q, &w, &t)
		}
	}
	if notify {
		if err := appendWorkDecision(ctx, q, w, orchestration.WorkDecision{Kind: "request_judgment", Reason: ev.Content, ActorKind: "system", ActorID: "timer", EvidenceIDs: []string{ev.ID}}); err != nil {
			return err
		}
		if err := workNotice(ctx, q, &w, "work_item_attention", w.WorkRecovery.Message); err != nil {
			return err
		}
	}
	return saveWorkItem(ctx, q, &w)
}

func unclaimedOccurrence(t CollaborationTask) bool {
	return t.Schedule != nil && t.Status == "queued" && t.TurnsUsed == 0 && t.ActiveRunID != ""
}

func cancelUnclaimedOccurrence(ctx context.Context, q *sqlgen.Queries, w *orchestration.WorkItem, t *CollaborationTask) error {
	const reason = "Authorization expired before the scheduled run started. No model requests were used."
	if err := requestTaskCancellation(ctx, q, t, reason, reason); err != nil {
		return err
	}
	return workNotice(ctx, q, w, "work_item_attention", reason)
}
