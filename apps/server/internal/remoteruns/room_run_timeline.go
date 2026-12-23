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
			item.WaitingReason = m.queueReason(item.RunnerID)
		}
	}
	return items, nil
}

func (m *Manager) GetRunSummary(ctx context.Context, id string) (storage.RunTimeline, error) {
	item, err := m.store.GetRunSummary(ctx, id)
	if err == nil && item.Status == "queued" {
		item.WaitingReason = m.queueReason(item.RunnerID)
	}
	if err != nil {
		return item, err
	}
	return storage.BoundRunSummary(item)
}

func (m *Manager) queueReason(runnerID string) string {
	if runnerID == "" {
		return "Choose a runner and submit a new request."
	}
	if !m.IsOnline(runnerID) {
		return "Waiting for the assigned runner to connect."
	}
	return "Waiting for an available execution slot or file writer."
}
func (m *Manager) RoomRunTimeline(ctx context.Context, room, cursor string, limit int) (storage.RoomRunTimelinePage, error) {
	page, err := m.store.RoomRunTimeline(ctx, room, cursor, limit)
	if err != nil {
		return page, err
	}
	for index := range page.Items {
		item := &page.Items[index]
		if item.Status == "queued" {
			item.WaitingReason = m.queueReason(item.RunnerID)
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
			item.WaitingReason = m.queueReason(item.RunnerID)
		}
	}
	return page, page.Bound()
}
