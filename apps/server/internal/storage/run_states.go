package storage

import (
	"context"
	"database/sql"

	"github.com/cofy-x/camp/apps/server/internal/storage/internal/sqlgen"
)

// RunState contains only the identity and current state needed to present
// workspace Agent availability. Original execution snapshots remain lazy.
type RunState struct {
	ID      string
	AgentID string
	Status  string
}

// ListRunStates retains queued-before-active order so an active execution takes
// precedence over its Agent's later queued requests, across all Rooms.
func (s *Store) ListRunStates(ctx context.Context) ([]RunState, error) {
	rows, err := s.queries().ListRunStates(ctx)
	if err != nil {
		return nil, err
	}
	states := make([]RunState, 0, len(rows))
	for _, row := range rows {
		states = append(states, RunState{ID: row.ID, AgentID: row.AgentID, Status: row.Status})
	}
	return states, nil
}

// NotifyQueueChanges invalidates live progress without touching Room order,
// advancing a Task revision, or retaining transient Runner state in a snapshot.
func (s *Store) NotifyQueueChanges(ctx context.Context, changed []Run) error {
	if len(changed) == 0 {
		return nil
	}
	return s.transaction(ctx, func(tx *sql.Tx) error {
		q := sqlgen.New(tx)
		for _, run := range changed {
			evt := sqlgen.CreateWorkspaceEventParams{Type: "run.updated", RoomID: run.RoomID, EntityID: run.ID, CreatedAt: now()}
			if _, err := q.CreateWorkspaceEvent(ctx, evt); err != nil {
				return err
			}
			if run.TaskID != "" {
				evt.Type, evt.EntityID = "task.updated", run.TaskID
				if _, err := q.CreateWorkspaceEvent(ctx, evt); err != nil {
					return err
				}
			}
		}
		return nil
	})
}
