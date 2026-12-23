package storage

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"

	"github.com/cofy-x/camp/apps/server/internal/orchestration"
	"github.com/cofy-x/camp/apps/server/internal/storage/internal/sqlgen"
)

func workReceipt(ctx context.Context, q *sqlgen.Queries, request string, in any) (orchestration.WorkItem, bool, string, error) {
	if !validText(request, 128, false) {
		return orchestration.WorkItem{}, false, "", problem("invalid_work_item", "A stable request ID is required.")
	}
	raw, e := json.Marshal(in)
	if e != nil {
		return orchestration.WorkItem{}, false, "", e
	}
	hash := remoteHash(raw)
	r, e := q.GetWorkRequest(ctx, sqlgen.GetWorkRequestParams{UserID: actorID(ctx), RequestID: request})
	if errors.Is(e, sql.ErrNoRows) {
		return orchestration.WorkItem{}, false, hash, nil
	}
	if e != nil {
		return orchestration.WorkItem{}, false, hash, e
	}
	if r.Cancelled != 0 {
		return orchestration.WorkItem{}, false, hash, problem("request_cancelled", "This request was cancelled. Use a new request ID.")
	}
	if r.RequestHash != hash {
		return orchestration.WorkItem{}, false, hash, problem("request_conflict", "This request ID belongs to another work item operation.")
	}
	w, e := readWorkReceipt(r.Result)
	return w, true, hash, e
}

func readWorkReceipt(raw string) (w orchestration.WorkItem, err error) {
	err = json.Unmarshal([]byte(raw), &w)
	return
}

func saveWorkReceipt(ctx context.Context, q *sqlgen.Queries, request, hash string, w orchestration.WorkItem) error {
	raw, e := json.Marshal(w)
	if e != nil {
		return e
	}
	return q.SaveWorkRequest(ctx, sqlgen.SaveWorkRequestParams{UserID: actorID(ctx), RequestID: request, RequestHash: hash, Result: string(raw)})
}

func (s *Store) WorkItemRequest(ctx context.Context, id string) (out orchestration.WorkItem, err error) {
	err = s.readTransaction(ctx, func(tx *sql.Tx) error {
		q := sqlgen.New(tx)
		if e := requireActor(ctx, q, false); e != nil {
			return e
		}
		r, e := q.GetWorkRequest(ctx, sqlgen.GetWorkRequestParams{UserID: actorID(ctx), RequestID: id})
		if e != nil {
			return missing(e, "The work item operation")
		}
		if r.Cancelled != 0 {
			return problem("request_cancelled", "This request was cancelled.")
		}
		out, e = readWorkReceipt(r.Result)
		return e
	})
	return
}

func (s *Store) FindCreateWorkItem(ctx context.Context, room string, in orchestration.WorkItemInput) (out orchestration.WorkItem, found bool, err error) {
	err = s.readTransaction(ctx, func(tx *sql.Tx) error {
		q := sqlgen.New(tx)
		if e := requireActor(ctx, q, false); e != nil {
			return e
		}
		var e error
		out, found, _, e = workReceipt(ctx, q, in.RequestID, []any{"create", room, in})
		return e
	})
	return
}

func (s *Store) FindWorkItemOperation(ctx context.Context, id string, in orchestration.WorkItemOperation) (out orchestration.WorkItem, found bool, err error) {
	err = s.readTransaction(ctx, func(tx *sql.Tx) error {
		q := sqlgen.New(tx)
		if e := requireActor(ctx, q, false); e != nil {
			return e
		}
		var e error
		out, found, _, e = workReceipt(ctx, q, in.RequestID, []any{"decision", id, in.Kind, in})
		return e
	})
	return
}

// An exact replay preserves its original receipt; cancellation wins atomically
// against a late write when no receipt has committed.
func (s *Store) CancelWorkItemRequest(ctx context.Context, id string) (cancelled bool, err error) {
	err = s.transaction(ctx, func(tx *sql.Tx) error {
		q := sqlgen.New(tx)
		if e := requireActor(ctx, q, false); e != nil {
			return e
		}
		if !validText(id, 128, false) {
			return problem("invalid_work_item", "A stable request ID is required.")
		}
		r, e := q.GetWorkRequest(ctx, sqlgen.GetWorkRequestParams{UserID: actorID(ctx), RequestID: id})
		if e == nil {
			cancelled = r.Cancelled != 0
			return nil
		}
		if !errors.Is(e, sql.ErrNoRows) {
			return e
		}
		cancelled = true
		return q.SaveWorkRequest(ctx, sqlgen.SaveWorkRequestParams{UserID: actorID(ctx), RequestID: id, RequestHash: "cancelled", Result: "{}", Cancelled: 1})
	})
	return
}
