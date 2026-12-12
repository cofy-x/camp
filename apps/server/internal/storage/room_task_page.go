package storage

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"time"

	"github.com/cofy-x/camp/apps/server/internal/storage/internal/sqlgen"
)

const roomTaskPageLimit = 20
const roomTaskPageBytes = 320 << 10

type RoomTaskPage struct {
	Tasks      []json.RawMessage `json:"tasks"`
	NextCursor string            `json:"nextCursor"`
}
type roomTaskPosition struct {
	Room      string `json:"room"`
	Attention bool   `json:"attention"`
	At        string `json:"at"`
	ID        string `json:"id"`
}

func (s *Store) RoomTasksPage(ctx context.Context, room, cursor string, attention bool) (RoomTaskPage, error) {
	page := RoomTaskPage{Tasks: []json.RawMessage{}}
	if _, err := s.GetRoom(ctx, room); err != nil {
		return page, err
	}
	position := roomTaskPosition{Room: room, Attention: attention, At: "~", ID: "~"}
	if cursor != "" {
		raw, err := base64.RawURLEncoding.DecodeString(cursor)
		if err != nil || len(raw) > 512 || json.Unmarshal(raw, &position) != nil || position.Room != room || position.Attention != attention || !validText(position.ID, 128, false) {
			return page, problem("invalid_page", "The collaboration cursor is invalid.")
		}
		if _, err = time.Parse(time.RFC3339Nano, position.At); err != nil {
			return page, problem("invalid_page", "The collaboration cursor is invalid.")
		}
	}
	rows, err := s.queries().RoomTaskListPage(ctx, sqlgen.RoomTaskListPageParams{
		RoomID: room, Attention: attention, BeforeAt: position.At, BeforeID: position.ID, PageLimit: roomTaskPageLimit + 1,
	})
	if err != nil {
		return page, err
	}
	// Leave space for the Room-bound continuation after the last accepted task.
	budget, err := newCursorPageRows(page, &page.Tasks, roomTaskPageBytes, 2048, "This collaboration cannot fit a bounded page. Open its details directly.")
	if err != nil {
		return page, err
	}
	for _, row := range rows[:min(len(rows), roomTaskPageLimit)] {
		fits, err := budget.append(json.RawMessage(row.Value))
		if err != nil {
			return page, err
		}
		if !fits {
			break
		}
	}
	if len(page.Tasks) < len(rows) {
		last := rows[len(page.Tasks)-1]
		position.At, position.ID = last.CreatedAt, last.ID
		page.NextCursor = encodePageCursor(position)
	}
	return page, nil
}
