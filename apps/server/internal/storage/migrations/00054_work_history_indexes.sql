-- +goose Up
-- Scope sequence cursors and latest-result lookups to a single Work item.
CREATE INDEX work_item_task_history ON work_item_tasks(work_item_id,seq);
CREATE INDEX work_item_timer_history ON work_item_timers(work_item_id,seq);
CREATE INDEX work_item_action_history ON work_item_actions(work_item_id,seq);

-- +goose Down
DROP INDEX work_item_action_history;
DROP INDEX work_item_timer_history;
DROP INDEX work_item_task_history;
