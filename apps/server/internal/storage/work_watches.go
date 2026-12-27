package storage

import (
	"context"

	"github.com/cofy-x/camp/apps/server/internal/orchestration"
	"github.com/cofy-x/camp/apps/server/internal/storage/internal/sqlgen"
)

// An occurrence keeps its input and delivery limits even if the owner
// ends future starts while it is in progress.
func (t CollaborationTask) checkSubscription(enabled bool) error {
	if enabled && t.Schedule != nil {
		return problem("invalid_subscription", "Scheduled runs cannot follow conversations or enable external delivery.")
	}
	return nil
}

// A matter's explicit routing intent applies to its current finite task as well
// as subsequent tasks. The existing subscription owner still controls delivery
// and frozen task input coverage; routing never creates an execution grant.
func setWorkTaskWatch(ctx context.Context, q *sqlgen.Queries, taskID, source, thread string, enabled bool) error {
	if taskID == "" {
		return nil
	}
	task, err := getTask(ctx, q, taskID)
	if err != nil {
		return err
	}
	if err = task.checkSubscription(enabled); err != nil {
		return err
	}
	subs, err := q.ListAutomationTaskSubscriptions(ctx, taskID)
	if err != nil {
		return err
	}
	found := false
	for _, sub := range subs {
		if sub.SourceID == source && sub.ThreadKey == thread {
			found = true
			break
		}
	}
	if enabled && !found && len(subs) >= 32 {
		return problem("invalid_work_item", "The active collaboration already retains 32 conversation routes. Review its subscriptions before following another.")
	}
	_, err = q.SetTaskSubscription(ctx, sqlgen.SetTaskSubscriptionParams{ID: newID(), TaskID: taskID, SourceID: source, ThreadKey: thread, Enabled: boolInt(enabled)})
	return err
}

func inheritWorkWatches(ctx context.Context, q *sqlgen.Queries, w orchestration.WorkItem, t CollaborationTask) error {
	watches, err := q.WorkWatches(ctx, w.ID)
	if err != nil {
		return err
	}
	for _, watch := range watches {
		if watch.Enabled != 0 {
			if err = setWorkTaskWatch(ctx, q, t.ID, watch.SourceID, watch.ThreadKey, true); err != nil {
				return err
			}
		}
	}
	return nil
}
