package storage

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"time"

	"github.com/cofy-x/camp/apps/server/internal/storage/internal/sqlgen"
)

type RoomCreateInput struct {
	RequestID   string `json:"requestId,omitempty"`
	Name        string `json:"name"`
	Description string `json:"description"`
}

type RoomRenameInput struct {
	RequestID         string
	Name              string
	ExpectedUpdatedAt string
}

func lookupRoomRequest(ctx context.Context, q *sqlgen.Queries, requestID, kind, roomID string, input any) (room Room, found bool, hash string, err error) {
	if actorID(ctx) == "" {
		return room, false, "", problem("unauthenticated", "Sign in to manage Room requests.")
	}
	if err = requireActor(ctx, q, false); err != nil {
		return room, false, "", err
	}
	return lookupRequestReceipt(ctx, requestID, []any{kind, roomID, input}, receiptPolicy[Room]{
		invalidCode: "invalid_room",
		conflictMsg: "This request ID belongs to a different Room operation.",
	}, func(ctx context.Context, id string) (receiptRow, error) {
		row, err := q.GetRoomRequest(ctx, sqlgen.GetRoomRequestParams{UserID: actorID(ctx), RequestID: id})
		if err != nil {
			return receiptRow{}, err
		}
		return receiptRow{RequestHash: row.RequestHash, Result: row.Result}, nil
	})
}

func saveRoomRequest(ctx context.Context, q *sqlgen.Queries, requestID, hash string, room Room) error {
	return saveRequestReceipt(ctx, requestID, hash, room, func(ctx context.Context, id, hash, encoded string) error {
		return q.SaveRoomRequest(ctx, sqlgen.SaveRoomRequestParams{UserID: actorID(ctx), RequestID: id, RequestHash: hash, Result: encoded})
	})
}

func (s *Store) RoomRequest(ctx context.Context, requestID string) (room Room, err error) {
	err = s.readTransaction(ctx, func(tx *sql.Tx) error {
		q := sqlgen.New(tx)
		if actorID(ctx) == "" {
			return problem("unauthenticated", "Sign in to manage Room requests.")
		}
		if err := requireActor(ctx, q, false); err != nil {
			return err
		}
		if !validText(requestID, 128, false) {
			return problem("invalid_room", "Provide a stable Room request ID of at most 128 bytes.")
		}
		row, err := q.GetRoomRequest(ctx, sqlgen.GetRoomRequestParams{UserID: actorID(ctx), RequestID: requestID})
		if errors.Is(err, sql.ErrNoRows) {
			return problem("not_found", "The Room request has no saved receipt.")
		}
		if err != nil {
			return err
		}
		return json.Unmarshal([]byte(row.Result), &room)
	})
	return
}

// FindCreateRoomRequest avoids preparing another resource for a recorded create.
func (s *Store) FindCreateRoomRequest(ctx context.Context, input RoomCreateInput) (room Room, found bool, err error) {
	err = s.readTransaction(ctx, func(tx *sql.Tx) error {
		var readErr error
		room, found, _, readErr = lookupRoomRequest(ctx, sqlgen.New(tx), input.RequestID, "create", "", input)
		return readErr
	})
	return
}

func (s *Store) RenameRoom(ctx context.Context, id string, input RoomRenameInput) (room Room, err error) {
	err = s.transaction(ctx, func(tx *sql.Tx) error {
		q := sqlgen.New(tx)
		previous, found, hash, err := lookupRoomRequest(ctx, q, input.RequestID, "rename", id, input)
		if err != nil || found {
			room = previous
			return err
		}
		if _, err = time.Parse(time.RFC3339Nano, input.ExpectedUpdatedAt); err != nil {
			return problem("invalid_room", "Provide the saved Room version before renaming.")
		}
		current, err := q.GetRoom(ctx, id)
		if err != nil {
			return missing(err, "The room")
		}
		if current.UpdatedAt != input.ExpectedUpdatedAt {
			return problem("revision_conflict", "The Room changed. Reload it before renaming.")
		}
		room = roomRow(current)
		room.Name = input.Name
		room.UpdatedAt = now()
		if err = updateRoom(ctx, q, &room); err != nil {
			return err
		}
		return saveRoomRequest(ctx, q, input.RequestID, hash, room)
	})
	return
}
