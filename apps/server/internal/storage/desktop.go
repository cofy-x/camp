package storage

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"strings"

	"github.com/cofy-x/camp/apps/server/internal/orchestration"
	"github.com/cofy-x/camp/apps/server/internal/storage/internal/sqlgen"
)

type DesktopOverview struct {
	RunningCount  int64           `json:"runningCount"`
	Running       []DesktopWork   `json:"running"`
	RecentResults []DesktopResult `json:"recentResults"`
}

type DesktopWork struct {
	ID        string `json:"id"`
	RoomID    string `json:"roomId"`
	RoomName  string `json:"roomName"`
	Goal      string `json:"goal"`
	Status    string `json:"status"`
	AgentName string `json:"agentName,omitempty"`
	UpdatedAt string `json:"updatedAt"`
}

type DesktopResult struct {
	*orchestration.WorkFileVersion
	Summary    string `json:"summary,omitempty"`
	WorkItemID string `json:"workItemId"`
	RoomID     string `json:"roomId"`
	RoomName   string `json:"roomName"`
	Goal       string `json:"goal"`
	Source     string `json:"source"`
	CreatedAt  string `json:"createdAt"`
}

// DesktopOverview reads the actor's counts, activity and recent results
// in one snapshot, independently of the Work list's filters and pagination.
func (s *Store) DesktopOverview(ctx context.Context) (out DesktopOverview, err error) {
	out.Running = []DesktopWork{}
	err = s.readTransaction(ctx, func(tx *sql.Tx) error {
		q := sqlgen.New(tx)
		if err := requireActor(ctx, q, false); err != nil {
			return err
		}
		actor := actorID(ctx)
		rows, err := q.DesktopRunning(ctx, actor)
		if err != nil {
			return err
		}
		for _, row := range rows {
			out.RunningCount = row.Total
			out.Running = append(out.Running, DesktopWork{
				ID: row.ID, RoomID: row.RoomID, RoomName: row.RoomName, Goal: row.Goal,
				Status: row.Status, AgentName: row.AgentName, UpdatedAt: row.UpdatedAt,
			})
		}
		out.RecentResults, err = recentDesktopResults(ctx, q, actor)
		return err
	})
	return
}

// An older file still opens by commit. A report opens by Work ID, so use
// the same result projection as Work detail and reject superseded Tasks.
func desktopReport(ctx context.Context, q *sqlgen.Queries, event sqlgen.DesktopResultEventsRow) (string, error) {
	raw, err := q.WorkResultView(ctx, event.WorkItemID)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	if err != nil {
		return "", err
	}
	var result orchestration.WorkResult
	if err = json.Unmarshal([]byte(raw), &result); err != nil {
		return "", err
	}
	if !result.Published || result.TaskID != event.TaskID || len(result.Files) > 0 || result.FilesLimited {
		return "", nil
	}
	text := []rune(strings.TrimSpace(result.Summary))
	return string(text[:min(len(text), 160)]), nil
}

func recentDesktopResults(ctx context.Context, q *sqlgen.Queries, actor string) ([]DesktopResult, error) {
	const limit = 6
	results := make([]DesktopResult, 0, limit)
	seen := make(map[orchestration.WorkFileVersion]bool)
	page := sqlgen.DesktopResultEventsParams{ActorID: actor}
	for {
		events, err := q.DesktopResultEvents(ctx, page)
		if err != nil {
			return nil, err
		}
		for _, event := range events {
			if event.CommitID == "" {
				continue
			}
			result := DesktopResult{
				WorkItemID: event.WorkItemID, RoomID: event.RoomID, RoomName: event.RoomName,
				Goal: event.Goal, Source: event.Source, CreatedAt: event.CreatedAt,
			}
			var paths []string
			if err := json.Unmarshal([]byte(event.Paths), &paths); err != nil {
				return nil, err
			}
			if len(paths) == 0 && event.Source == "agent" {
				summary, err := desktopReport(ctx, q, event)
				if err != nil {
					return nil, err
				}
				if summary == "" {
					continue
				}
				result.Source, result.Summary = "report", summary
				results = append(results, result)
			}
			for _, path := range paths {
				version := orchestration.WorkFileVersion{ResourceID: event.ResourceID, Commit: event.CommitID, Path: path}
				if seen[version] {
					continue
				}
				seen[version] = true
				result.WorkFileVersion = &version
				results = append(results, result)
				if len(results) == limit {
					break
				}
			}
			if len(results) == limit {
				return results, nil
			}
		}
		if len(events) < limit {
			return results, nil
		}
		page.Skip += int64(len(events))
	}
}
