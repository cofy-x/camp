package storage

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"

	"github.com/cofy-x/camp/apps/server/internal/orchestration"
	"github.com/cofy-x/camp/apps/server/internal/storage/internal/sqlgen"
)

func ensureWorkSource(ctx context.Context, q *sqlgen.Queries, room, sourceID, messageID string) (string, error) {
	if messageID != "" {
		m, e := q.GetMessage(ctx, messageID)
		if e != nil || m.RoomID != room {
			return "", problem("invalid_work_item", "Choose an immutable Message from this Room.")
		}
		canonical := "room:" + m.ID
		if sourceID != "" && sourceID != canonical {
			return "", problem("invalid_work_item", "The Message and source event must identify the same original.")
		}
		sourceID = canonical
		_, e = q.GetAutomationEvent(ctx, canonical)
		if errors.Is(e, sql.ErrNoRows) {
			actorID := m.AuthorUserID
			if m.AuthorKind == "agent" {
				actorID = m.AgentID.String
			}
			if m.AuthorKind == "system" {
				actorID = "system"
			}
			ev := orchestration.SourceEvent{ID: canonical, RoomID: room, SourceID: "room", ThreadKey: roomConversation(room, m.ID, m.ThreadRootID.String), Kind: "room.message", ActorKind: m.AuthorKind, ActorID: actorID, ActorLogin: m.AuthorName, MessageID: m.ID, Content: m.Content, OccurredAt: m.CreatedAt, Status: "context"}
			if _, e = insertAutomationEvent(ctx, q, ev); e != nil {
				return "", e
			}
			if e = event(ctx, q, "automation.event.updated", room, ev.ID); e != nil {
				return "", e
			}
		} else if e != nil {
			return "", e
		}
	}
	if sourceID != "" {
		row, e := q.GetAutomationEvent(ctx, sourceID)
		if e != nil || row.RoomID != room {
			return "", problem("invalid_work_item", "Choose source evidence from this Room.")
		}
	}
	return sourceID, nil
}

func workObservedConversation(ctx context.Context, q *sqlgen.Queries, w orchestration.WorkItem, source, thread string) (bool, error) {
	n, e := q.WorkObservedConversation(ctx, sqlgen.WorkObservedConversationParams{WorkItemID: w.ID, SourceID: source, ThreadKey: thread})
	if e != nil {
		return false, e
	}
	if n > 0 {
		return true, nil
	}
	if source == "room" {
		n, e = q.WorkObservedRoomThread(ctx, sqlgen.WorkObservedRoomThreadParams{WorkItemID: w.ID, RoomID: w.RoomID, ThreadKey: thread})
		return n > 0, e
	}
	return false, nil
}

func setWorkConversation(ctx context.Context, q *sqlgen.Queries, w orchestration.WorkItem, source, thread string, enabled bool) error {
	if !validText(source, 128, false) || !validText(thread, 512, false) {
		return problem("invalid_work_item", "Choose an observed source conversation.")
	}
	if enabled && source == "room" && thread == w.RoomID+":room" {
		return problem("invalid_work_item", "Choose a specific Room message to follow its replies.")
	}
	observed, e := workObservedConversation(ctx, q, w, source, thread)
	if e != nil {
		return e
	}
	if !observed {
		return problem("invalid_work_item", "First associate evidence from this conversation.")
	}
	_, e = q.GetWorkWatch(ctx, sqlgen.GetWorkWatchParams{WorkItemID: w.ID, SourceID: source, ThreadKey: thread})
	exists := e == nil
	if e != nil && !errors.Is(e, sql.ErrNoRows) {
		return e
	}
	if !enabled && !exists {
		return problem("invalid_work_item", "This matter does not follow that conversation.")
	}
	watches, e := q.WorkWatches(ctx, w.ID)
	if e != nil {
		return e
	}
	if enabled && !exists && len(watches) >= 32 {
		return problem("invalid_work_item", "Follow at most 32 conversations.")
	}
	n := int64(0)
	if enabled {
		n = 1
	}
	if e = q.SaveWorkWatch(ctx, sqlgen.SaveWorkWatchParams{WorkItemID: w.ID, SourceID: source, ThreadKey: thread, Enabled: n}); e != nil {
		return e
	}
	return setWorkTaskWatch(ctx, q, w.ActiveTaskID, source, thread, enabled)
}

func bindWorkSource(ctx context.Context, q *sqlgen.Queries, w *orchestration.WorkItem, sourceID, messageID string, follow bool) error {
	id, e := ensureWorkSource(ctx, q, w.RoomID, sourceID, messageID)
	if e != nil {
		return e
	}
	if id == "" {
		if follow {
			return problem("invalid_work_item", "Choose the source conversation to follow.")
		}
		return nil
	}
	if e = linkWorkEvidence(ctx, q, w, []string{id}); e != nil {
		return e
	}
	if !follow {
		return nil
	}
	ev, e := q.GetAutomationEvent(ctx, id)
	if e != nil {
		return e
	}
	source, thread := ev.SourceID, ev.ThreadKey
	if messageID != "" {
		m, e := q.GetMessage(ctx, messageID)
		if e != nil {
			return e
		}
		source, thread = "room", roomConversation(w.RoomID, m.ID, m.ThreadRootID.String)
	}
	return setWorkConversation(ctx, q, *w, source, thread, true)
}

func linkWorkEvidence(ctx context.Context, q *sqlgen.Queries, w *orchestration.WorkItem, ids []string) error {
	if len(ids) > 20 {
		return problem("invalid_work_item", "Associate at most 20 evidence events per operation.")
	}
	seen := map[string]bool{}
	for _, id := range ids {
		if seen[id] {
			return problem("invalid_work_item", "Evidence events must be distinct.")
		}
		seen[id] = true
		r, e := q.GetAutomationEvent(ctx, id)
		if e != nil || r.RoomID != w.RoomID {
			return problem("invalid_work_item", "Choose evidence from this Room.")
		}
		if _, e = q.InsertWorkEvidence(ctx, sqlgen.InsertWorkEvidenceParams{WorkItemID: w.ID, EventID: id, Kind: r.Kind, CreatedAt: now()}); e != nil {
			return e
		}
	}
	return nil
}

func insertWorkFact(ctx context.Context, q *sqlgen.Queries, w *orchestration.WorkItem, ev orchestration.SourceEvent) error {
	if _, err := insertAutomationEvent(ctx, q, ev); err != nil {
		return err
	}
	if err := linkWorkEvidence(ctx, q, w, []string{ev.ID}); err != nil {
		return err
	}
	return event(ctx, q, "automation.event.updated", w.RoomID, ev.ID)
}

// Explicit watches associate future evidence; they never turn a Thread into a
// unique work identity or deliver an execution grant.
func recordWorkItemSourceEvent(ctx context.Context, tx *sql.Tx, ev orchestration.SourceEvent, eligible bool) error {
	if !eligible {
		return nil
	}
	q := sqlgen.New(tx)
	rows, e := q.WatchingWorkItems(ctx, sqlgen.WatchingWorkItemsParams{SourceID: ev.SourceID, ThreadKey: ev.ThreadKey})
	if e != nil {
		return e
	}
	for _, row := range rows {
		w, e := workItemRow(row)
		if e != nil {
			return e
		}
		if w.RoomID != ev.RoomID {
			continue
		}
		if e = linkWorkEvidence(ctx, q, &w, []string{ev.ID}); e != nil {
			return e
		}
		if e = saveWorkItem(ctx, q, &w); e != nil {
			return e
		}
		if ev.Reason == "explicit_run" || !w.CanAssess(time.Now()) {
			continue
		}
		if w.PolicyID == "" {
			if w.Status == "waiting" {
				if e = workNotice(ctx, q, &w, "work_item_attention", "New evidence arrived for "+truncateUTF8(w.Goal, 512)+". The recorded wait and timer remain in effect until another decision."); e != nil {
					return e
				}
			}
			continue
		}
		policy, e := q.GetAutomationPolicyID(ctx, w.PolicyID)
		if e != nil {
			return e
		}
		fact := orchestration.SourceEvent{
			ID: "work-evidence:" + w.ID + ":" + ev.ID, RoomID: w.RoomID, SourceID: "workitem", ThreadKey: "workitem:" + w.ID,
			WorkItemID: w.ID, CausationID: ev.ID, Kind: "workitem.evidence", ActorKind: "system", ActorID: "workitem", OccurredAt: now(), Status: "pending",
			Content: fmt.Sprintf("A followed conversation supplied new evidence for this matter. This fact grants no additional authority.\nSource event: %s\nSource: %s\nOriginal actor: %s (%s)\n\n%s", ev.ID, ev.SourceID, ev.ActorID, ev.ActorKind, ev.Content),
		}
		if policy.Enabled == 0 || policy.Mode != "auto" {
			fact.Status = "context"
		}
		if e = insertWorkFact(ctx, q, &w, fact); e != nil {
			return e
		}
		if fact.Status == "context" {
			if e = recordWorkIntakeAttention(ctx, q, fact, "owning_policy_not_automatic"); e != nil {
				return e
			}
		}
	}
	return nil
}

func (s *Store) GetAutomationEvent(ctx context.Context, id string) (out orchestration.SourceEvent, err error) {
	err = s.readTransaction(ctx, func(tx *sql.Tx) error {
		q := sqlgen.New(tx)
		if e := requireActor(ctx, q, false); e != nil {
			return e
		}
		row, e := q.GetAutomationEvent(ctx, id)
		if e != nil {
			return missing(e, "The source event")
		}
		out, e = workEvidenceEvent(ctx, q, row)
		return e
	})
	return
}
