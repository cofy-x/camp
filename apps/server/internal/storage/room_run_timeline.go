package storage

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"sort"
	"time"

	"github.com/cofy-x/camp/apps/server/internal/orchestration"
	"github.com/cofy-x/camp/apps/server/internal/storage/internal/sqlgen"
)

const RoomRunTimelineLimit = 20
const RoomRunTimelineBytes = 320 << 10

type RunTimelineAgent struct {
	ID     string `json:"id"`
	Name   string `json:"name"`
	Avatar string `json:"avatar"`
	Access string `json:"access"`
}
type RunTimelineFile struct {
	Path   string `json:"path"`
	Status string `json:"status"`
}
type RunTimelineCheck struct {
	Name     string `json:"name"`
	Status   string `json:"status"`
	ExitCode *int   `json:"exitCode"`
}
type RunTimelineCheckName struct {
	Name string `json:"name"`
}
type RunTimelineEnvironment struct {
	Checks []RunTimelineCheckName `json:"checks"`
}

// RunTimeline contains only display facts. Execution inputs and original file
// bytes remain with the full Run and immutable resource readers.
type RunTimeline struct {
	ID                string                    `json:"id"`
	RoomID            string                    `json:"roomId"`
	ThreadRootID      string                    `json:"threadRootId"`
	OriginMessageID   string                    `json:"originMessageId"`
	AgentID           string                    `json:"agentId"`
	ResourceID        string                    `json:"resourceId"`
	TaskID            string                    `json:"taskId,omitempty"`
	WorkItemID        string                    `json:"workItemId,omitempty"`
	RunnerID          string                    `json:"runnerId"`
	RunnerName        string                    `json:"runnerName"`
	Status            string                    `json:"status"`
	CreatedAt         string                    `json:"createdAt"`
	UpdatedAt         string                    `json:"updatedAt"`
	FinishedAt        string                    `json:"finishedAt"`
	SessionMode       string                    `json:"sessionMode"`
	SessionGeneration int64                     `json:"sessionGeneration"`
	WaitingReason     string                    `json:"waitingReason,omitempty"`
	Error             string                    `json:"error"`
	ResultCommit      string                    `json:"resultCommit"`
	Published         bool                      `json:"published"`
	ChecksDeferred    bool                      `json:"checksDeferred"`
	TestExitCode      *int                      `json:"testExitCode"`
	AgentSnapshot     RunTimelineAgent          `json:"agentSnapshot"`
	Environment       *RunTimelineEnvironment   `json:"environment"`
	Checks            []RunTimelineCheck        `json:"checks"`
	Files             []RunTimelineFile         `json:"files"`
	FileCount         int                       `json:"fileCount"`
	FilesLimited      bool                      `json:"filesLimited"`
	TokenUsage        *orchestration.TokenUsage `json:"tokenUsage,omitempty"`
}
type roomRunTimelineCursor struct {
	Room      string `json:"room"`
	At        string `json:"at"`
	ID        string `json:"id"`
	ThroughAt string `json:"throughAt"`
	ThroughID string `json:"throughId"`
}
type RoomRunTimelinePage struct {
	Items      []RunTimeline `json:"items"`
	NextCursor string        `json:"nextCursor"`
	position   roomRunTimelineCursor
	more       bool
}

func timelineCursor(position roomRunTimelineCursor, last RunTimeline) string {
	position.At, position.ID = last.CreatedAt, last.ID
	return encodePageCursor(position)
}

// Bound enforces the wire limit on stored summaries and after the Manager adds
// current queue reasons. The next cursor never skips a removed row.
func (page *RoomRunTimelinePage) Bound() error {
	more := page.more || page.NextCursor != ""
	all := page.Items
	page.Items = []RunTimeline{}
	page.NextCursor = ""
	const pageEnvelopeBytes = 64 // {"items":[],"nextCursor":""}\n plus margin
	baseBytes := pageEnvelopeBytes
	for index, item := range all {
		cursor := timelineCursor(page.position, item)
		single, err := json.Marshal(RoomRunTimelinePage{Items: []RunTimeline{item}, NextCursor: cursor})
		if err != nil {
			return err
		}
		if len(single)+1 > RoomRunTimelineBytes {
			if len(item.Files) == 0 {
				return problem("invalid_page", "This execution summary cannot fit a bounded page. Open its full details.")
			}
			// Binary search for the largest file prefix that fits within the page budget.
			files := item.Files
			item.FilesLimited = true
			fit := sort.Search(len(files)+1, func(n int) bool {
				candidate := item
				candidate.Files = files[:n]
				encoded, e := json.Marshal(RoomRunTimelinePage{Items: []RunTimeline{candidate}, NextCursor: cursor})
				return e != nil || len(encoded)+1 > RoomRunTimelineBytes
			}) - 1
			if fit < 0 {
				return problem("invalid_page", "This execution summary cannot fit a bounded page. Open its full details.")
			}
			item.Files = files[:fit]
		}
		itemBytes, err := json.Marshal(item)
		if err != nil {
			return err
		}
		page.Items = append(page.Items, item)
		if more || index < len(all)-1 {
			page.NextCursor = cursor
		} else {
			page.NextCursor = ""
		}
		estimated := baseBytes + len(itemBytes) + len(page.NextCursor) + 2
		if estimated > RoomRunTimelineBytes-256 || index == len(all)-1 {
			data, err := json.Marshal(page)
			if err != nil {
				return err
			}
			if len(data)+1 > RoomRunTimelineBytes {
				page.Items = page.Items[:len(page.Items)-1]
				if len(page.Items) == 0 {
					return problem("invalid_page", "This execution summary cannot fit a bounded page. Open its full details.")
				}
				page.NextCursor = timelineCursor(page.position, page.Items[len(page.Items)-1])
				return nil
			}
		}
		baseBytes += len(itemBytes) + 1
	}
	return nil
}
func decodeRoomRunTimelineCursor(raw, room string) (roomRunTimelineCursor, error) {
	position := roomRunTimelineCursor{Room: room}
	if !canonicalCursorJSON.decode(raw, 1368, &position) || position.Room != room || !validText(position.ID, 128, false) || !validText(position.ThroughID, 128, false) || position.At > position.ThroughAt || (position.At == position.ThroughAt && position.ID > position.ThroughID) {
		return position, problem("invalid_page", "The execution cursor is invalid for this Room.")
	}
	if _, err := time.Parse(time.RFC3339Nano, position.At); err != nil {
		return position, problem("invalid_page", "The execution cursor is invalid.")
	}
	if _, err := time.Parse(time.RFC3339Nano, position.ThroughAt); err != nil {
		return position, problem("invalid_page", "The execution frontier is invalid.")
	}
	return position, nil
}
func (s *Store) RoomRunTimeline(ctx context.Context, room, cursor string, limit int) (RoomRunTimelinePage, error) {
	page := RoomRunTimelinePage{Items: []RunTimeline{}}
	if _, err := s.GetRoom(ctx, room); err != nil {
		return page, err
	}
	if limit < 0 || limit > RoomRunTimelineLimit {
		return page, problem("invalid_page", "Read at most 20 execution summaries at a time.")
	}
	if limit == 0 {
		limit = RoomRunTimelineLimit
	}
	position := roomRunTimelineCursor{Room: room}
	if cursor != "" {
		var err error
		position, err = decodeRoomRunTimelineCursor(cursor, room)
		if err != nil {
			return page, err
		}
	} else {
		last, err := s.queries().RoomRunTimelineFrontier(ctx, room)
		if errors.Is(err, sql.ErrNoRows) {
			return page, nil
		}
		if err != nil {
			return page, err
		}
		position.ThroughAt, position.ThroughID = last.CreatedAt, last.ID
	}
	page.position = position
	rows, err := s.queries().RoomRunTimelinePage(ctx, sqlgen.RoomRunTimelinePageParams{RoomID: room, AfterCreatedAt: position.At, AfterID: position.ID, ThroughCreatedAt: position.ThroughAt, ThroughID: position.ThroughID, PageLimit: int64(limit + 1)})
	if err != nil {
		return page, err
	}
	for index, row := range rows {
		if index == limit {
			page.more = true
			break
		}
		var item RunTimeline
		if err = json.Unmarshal([]byte(row.Metadata), &item); err != nil {
			return page, err
		}
		if row.TokenUsage != "" {
			var usage orchestration.TokenUsage
			if json.Unmarshal([]byte(row.TokenUsage), &usage) == nil && usage.NonZero() {
				item.TokenUsage = &usage
			}
		}
		page.Items = append(page.Items, item)
	}
	err = page.Bound()
	return page, err
}

// BoundRunSummary applies the same exact-file preview bound to one Run.
func BoundRunSummary(item RunTimeline) (RunTimeline, error) {
	page := RoomRunTimelinePage{Items: []RunTimeline{item}}
	if err := page.Bound(); err != nil {
		return RunTimeline{}, err
	}
	return page.Items[0], nil
}

// GetRunSummary reads whitelisted display facts without materializing original
// output, file bytes, Agent instructions or frozen execution configuration.
func (s *Store) GetRunSummary(ctx context.Context, id string) (RunTimeline, error) {
	row, err := s.queries().GetRunSummary(ctx, id)
	if err != nil {
		return RunTimeline{}, missing(err, "The run")
	}
	return decodeRunSummary(row.Metadata, row.WorkItemID, row.TokenUsage)
}

func decodeRunSummary(raw, owner, tokenUsageRaw string) (RunTimeline, error) {
	item := RunTimeline{WorkItemID: owner}
	if err := json.Unmarshal([]byte(raw), &item); err != nil {
		return item, err
	}
	if tokenUsageRaw != "" {
		var usage orchestration.TokenUsage
		if json.Unmarshal([]byte(tokenUsageRaw), &usage) == nil && usage.NonZero() {
			item.TokenUsage = &usage
		}
	}
	return BoundRunSummary(item)
}
