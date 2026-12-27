-- +goose Up
-- Keep each scheduler poll ordered by creation time while excluding retained
-- history. Predicates match the scheduler queries in tasks.sql and remote.sql.
CREATE INDEX task_reconciliation ON collaboration_tasks(created_at,id)
WHERE status NOT IN ('completed','cancelled','interrupted','cancelling');

CREATE INDEX attempts_active ON run_attempts(created_at,id)
WHERE status<>'finished';

CREATE INDEX imports_active ON source_imports(created_at,id)
WHERE status IN ('queued','capturing','uploading','cancelling');

-- +goose Down
DROP INDEX imports_active;
DROP INDEX attempts_active;
DROP INDEX task_reconciliation;
