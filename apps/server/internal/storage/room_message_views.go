package storage

import (
	"context"
	"encoding/json"

	"github.com/cofy-x/camp/apps/server/internal/storage/internal/sqlgen"
)

// MessageWorkOrigin is derived from the exact task origin and canonical Work
// relation. It changes presentation without changing the original authorship.
type MessageWorkOrigin struct {
	WorkItemID string `json:"workItemId"`
}

// Batch one bounded message page instead of reading Task snapshots per message.
func (s *Store) applyMessageViews(ctx context.Context, messages []Message) error {
	return applyMessageViews(ctx, s.queries(), messages)
}

func applyMessageViews(ctx context.Context, q *sqlgen.Queries, messages []Message) error {
	if len(messages) == 0 {
		return nil
	}
	ids := make([]string, len(messages))
	for i := range messages {
		ids[i] = messages[i].ID
	}
	raw, err := json.Marshal(ids)
	if err != nil {
		return err
	}
	rows, err := q.MessageViews(ctx, string(raw))
	if err != nil {
		return err
	}
	views := make(map[string]sqlgen.MessageViewsRow, len(rows))
	for _, row := range rows {
		views[row.ID] = row
	}
	for i := range messages {
		view := views[messages[i].ID]
		messages[i].ReplyCount = view.ReplyCount
		if view.WorkItemID != "" {
			messages[i].WorkOrigin = &MessageWorkOrigin{WorkItemID: view.WorkItemID}
		}
	}
	return nil
}
