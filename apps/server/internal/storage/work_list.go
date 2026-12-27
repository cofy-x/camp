package storage

import (
	"context"
	"database/sql"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/cofy-x/camp/apps/server/internal/orchestration"
	"github.com/cofy-x/camp/apps/server/internal/storage/internal/sqlgen"
)

const workListPageBytes = 320 << 10
const workListCursorBytes = 2048

// WorkListItem contains current navigation facts, never a grant or audit history.
type WorkListItem struct {
	ArchivedAt      string                             `json:"archivedAt,omitempty"`
	Schedule        *orchestration.WorkSchedule        `json:"schedule,omitempty"`
	DispatchPaused  bool                               `json:"dispatchPaused,omitempty"`
	CompletionWait  orchestration.WorkCompletionWait   `json:"completionWait,omitempty"`
	CurrentDecision *orchestration.WorkCurrentDecision `json:"currentDecision"`
	GitHubDelivery  *orchestration.GitHubDelivery      `json:"githubDelivery,omitempty"`
	Seq             int64                              `json:"seq"`
	ID              string                             `json:"id"`
	RoomID          string                             `json:"roomId"`
	RoomName        string                             `json:"roomName"`
	OwnerUserID     string                             `json:"ownerUserId"`
	Goal            string                             `json:"goal"`
	Status          string                             `json:"status"`
	Revision        int64                              `json:"revision"`
	DueAt           string                             `json:"dueAt,omitempty"`
	WorkRecovery    *orchestration.WorkRecovery        `json:"workRecovery,omitempty"`
	ActiveTaskID    string                             `json:"activeTaskId,omitempty"`
	Execution       *orchestration.WorkExecution       `json:"execution,omitempty"`
	Result          *orchestration.WorkResult          `json:"result,omitempty"`
	NeedsYou        bool                               `json:"needsYou"`
	CreatedAt       string                             `json:"createdAt"`
	UpdatedAt       string                             `json:"updatedAt"`
}

type WorkListPage struct {
	Items      []WorkListItem `json:"items"`
	NextCursor string         `json:"nextCursor"`
	HasMore    bool           `json:"hasMore"`
}

type WorkListOptions struct {
	WaitingReason func(runID string) string
	Scope         string
	View          string
	RoomID        string
	Query         string
	Cursor        string
	Limit         int
}

type workListCursor struct {
	Version   int    `json:"v"`
	Actor     string `json:"u"`
	Scope     string `json:"s"`
	View      string `json:"k"`
	RoomID    string `json:"r"`
	Query     string `json:"q,omitempty"`
	Through   int64  `json:"t"`
	UpdatedAt string `json:"at,omitempty"`
	Priority  int64  `json:"p"`
	Before    int64  `json:"b"`
}

func decodeWorkListCursor(raw string, expected workListCursor) (workListCursor, error) {
	invalid := problem("invalid_page", "Carry the original Work cursor with the same account and filters.")
	var out workListCursor
	if !canonicalCursorJSON.decode(raw, workListCursorBytes, &out) {
		return workListCursor{}, invalid
	}
	if out.Version != 1 || out.Actor != expected.Actor || out.Scope != expected.Scope ||
		out.View != expected.View || out.RoomID != expected.RoomID || out.Query != expected.Query ||
		out.Before <= 0 || out.Through < out.Before || out.Priority < 0 || out.Priority > 1 {
		return workListCursor{}, invalid
	}
	if out.View == "done" || out.View == "archived" {
		stamp, err := time.Parse(time.RFC3339Nano, out.UpdatedAt)
		if err != nil || stamp.UTC().Format(time.RFC3339Nano) != out.UpdatedAt {
			return workListCursor{}, invalid
		}
	} else if out.UpdatedAt != "" {
		return workListCursor{}, invalid
	}
	return out, nil
}

// ListWorkItems filters before keyset pagination, revalidates the current actor
// inside one read transaction, and does not admit execution or change a matter.
func (s *Store) ListWorkItems(ctx context.Context, options WorkListOptions) (out WorkListPage, err error) {
	out.Items = []WorkListItem{}
	actor, present := UserFromContext(ctx)
	if !present {
		return out, problem("unauthenticated", "Sign in to read Work.")
	}
	if options.Scope == "" {
		options.Scope = "mine"
	}
	if options.View == "" {
		options.View = "active"
	}
	if options.Limit == 0 {
		options.Limit = 20
	}
	validView := false
	switch options.View {
	case "active", "needs_you", "scheduled", "done", "archived", "all", "followable":
		validView = true
	}
	if (options.Scope != "mine" && options.Scope != "team") || !validView || options.Limit < 1 || options.Limit > 20 || len(options.RoomID) > 128 {
		return out, problem("invalid_page", "Choose a Work view and scope, and at most 20 items.")
	}
	query := strings.TrimSpace(options.Query)
	if !utf8.ValidString(query) || utf8.RuneCountInString(query) > 128 {
		return out, problem("invalid_page", "Search Work goals with up to 128 characters.")
	}
	page := workListCursor{Version: 1, Actor: actor.ID, Scope: options.Scope, View: options.View, RoomID: options.RoomID, Query: query, Priority: 1}
	if options.Cursor != "" {
		page, err = decodeWorkListCursor(options.Cursor, page)
		if err != nil {
			return out, err
		}
	}
	err = s.readTransaction(ctx, func(tx *sql.Tx) error {
		q := sqlgen.New(tx)
		if err := requireActor(ctx, q, false); err != nil {
			return err
		}
		if options.RoomID != "" {
			if _, err := q.GetRoom(ctx, options.RoomID); err != nil {
				return missing(err, "The Room")
			}
		}
		frontier, err := q.WorkListFrontier(ctx)
		if err != nil {
			return err
		}
		if options.Cursor == "" {
			page.Through = frontier
		}
		if page.Through > frontier {
			return problem("invalid_page", "The Work cursor exceeds its retained frontier.")
		}
		rows, err := page.rows(ctx, q, int64(options.Limit+1))
		if err != nil {
			return err
		}
		budget, err := newCursorPageRows(out, &out.Items, workListPageBytes, workListCursorBytes, "This Work summary exceeds the bounded response.")
		if err != nil {
			return err
		}
		for index, row := range rows {
			if index == options.Limit {
				out.HasMore = true
				break
			}
			item, err := workItemRow(sqlgen.WorkItem{Seq: row.Seq, ID: row.ID, RoomID: row.RoomID, OwnerUserID: row.OwnerUserID, PolicyID: row.PolicyID, Status: row.Status, Revision: row.Revision, Value: row.Value, CreatedAt: row.CreatedAt, UpdatedAt: row.UpdatedAt})
			if err != nil {
				return err
			}
			if err = populateWorkView(ctx, q, &item); err != nil {
				return err
			}
			if options.WaitingReason != nil && item.Execution != nil && item.Execution.Status == "queued" {
				item.Execution.WaitingReason = options.WaitingReason(item.Execution.ActiveRunID)
			}
			fits, err := budget.append(WorkListItem{ArchivedAt: item.ArchivedAt, Schedule: item.Schedule, DispatchPaused: item.DispatchPaused, CompletionWait: item.CompletionWait, CurrentDecision: item.CurrentDecision, GitHubDelivery: item.GitHubDelivery, Seq: item.Seq, ID: item.ID, RoomID: item.RoomID, RoomName: row.RoomName, OwnerUserID: item.OwnerUserID, Goal: item.Goal, Status: item.Status, Revision: item.Revision, DueAt: item.DueAt, WorkRecovery: item.WorkRecovery, ActiveTaskID: item.ActiveTaskID, Execution: item.Execution, Result: item.Result, NeedsYou: row.NeedsYou == 1, CreatedAt: item.CreatedAt, UpdatedAt: item.UpdatedAt})
			if err != nil {
				return err
			}
			if !fits {
				out.HasMore = true
				break
			}
			page.Before, page.Priority = item.Seq, row.NeedsYou
			if page.View == "done" || page.View == "archived" {
				page.UpdatedAt = row.UpdatedAt
			}
		}
		if out.HasMore {
			out.NextCursor = encodePageCursor(page)
		}
		return nil
	})
	return
}

func (p workListCursor) rows(ctx context.Context, q *sqlgen.Queries, limit int64) ([]sqlgen.WorkListPageRow, error) {
	if p.View == "done" || p.View == "archived" {
		closed, err := q.ClosedWorkListPage(ctx, sqlgen.ClosedWorkListPageParams{
			ActorID: p.Actor, Scope: p.Scope, Archived: boolInt(p.View == "archived"), RoomID: p.RoomID, SearchText: p.Query,
			ThroughSeq: p.Through, BeforeTime: p.UpdatedAt, BeforeSeq: p.Before, PageLimit: limit,
		})
		if err != nil {
			return nil, err
		}
		rows := make([]sqlgen.WorkListPageRow, len(closed))
		for i, row := range closed {
			rows[i] = sqlgen.WorkListPageRow(row)
		}
		return rows, nil
	}
	return q.WorkListPage(ctx, sqlgen.WorkListPageParams{
		ActorID: p.Actor, Scope: p.Scope, View: p.View, RoomID: p.RoomID, SearchText: p.Query,
		ThroughSeq: p.Through, BeforeSeq: p.Before, BeforePriority: p.Priority, PageLimit: limit,
	})
}
