package remoteruns

import (
	"context"

	"github.com/cofy-x/camp/apps/server/internal/storage"
)

func (m *Manager) ListRoomRuns(ctx context.Context, room string) ([]storage.Run, error) {
	items, err := m.store.ListRoomRuns(ctx, room)
	if err != nil {
		return nil, err
	}
	for i := range items {
		item := &items[i]
		if item.Status == "queued" {
			item.WaitingReason = m.queueReason(item.ID, item.RunnerID)
		}
	}
	return items, nil
}

func (m *Manager) GetRunSummary(ctx context.Context, id string) (storage.RunTimeline, error) {
	item, err := m.store.GetRunSummary(ctx, id)
	if err == nil && item.Status == "queued" {
		item.WaitingReason = m.queueReason(item.ID, item.RunnerID)
	}
	if err != nil {
		return item, err
	}
	return storage.BoundRunSummary(item)
}

func (m *Manager) queueReason(id, runnerID string) string {
	if runnerID == "" {
		return "Choose a runner and submit a new request."
	}
	if reason := m.WaitingReason(id); reason != "" {
		return reason
	}
	if !m.IsOnline(runnerID) {
		return waitingForRunner
	}
	return "Waiting for the Server to schedule this turn."
}
func (m *Manager) RoomRunTimeline(ctx context.Context, room, cursor string, limit int) (storage.RoomRunTimelinePage, error) {
	page, err := m.store.RoomRunTimeline(ctx, room, cursor, limit)
	if err != nil {
		return page, err
	}
	for index := range page.Items {
		item := &page.Items[index]
		if item.Status == "queued" {
			item.WaitingReason = m.queueReason(item.ID, item.RunnerID)
		}
	}
	err = page.Bound()
	return page, err
}

func (m *Manager) ConversationRuns(ctx context.Context, room string, ids []string) (storage.ConversationActivity, error) {
	page, err := m.store.ConversationRuns(ctx, room, ids)
	if err != nil {
		return page, err
	}
	for i := range page.Items {
		item := &page.Items[i]
		if item.Status == "queued" {
			item.WaitingReason = m.queueReason(item.ID, item.RunnerID)
		}
	}
	return page, page.Bound()
}
