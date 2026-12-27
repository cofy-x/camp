-- +goose Up
-- Slot admission counts only work occupying this Runner. Keep status in
-- the index so a covering scan of all historical Attempts cannot win.
CREATE INDEX runner_active_attempts ON run_attempts(runner_id,created_at,id,status)
WHERE status<>'finished';
-- A queued import has no slot until capture begins.
CREATE INDEX runner_active_imports ON source_imports(runner_id,status)
WHERE status IN ('capturing','uploading','cancelling');

-- +goose Down
DROP INDEX runner_active_imports;
DROP INDEX runner_active_attempts;
