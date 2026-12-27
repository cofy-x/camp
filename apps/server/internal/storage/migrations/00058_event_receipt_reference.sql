-- +goose Up
-- Use an existing immutable event only after verifying its operation, kind,
-- sequence and exact bytes. Historical and source-import receipts stay inline.
ALTER TABLE runner_event_receipts ADD COLUMN event_run_id TEXT REFERENCES runs(id);

-- +goose Down
UPDATE runner_event_receipts SET text=(SELECT e.text FROM run_events e
 WHERE e.run_id=runner_event_receipts.event_run_id AND e.seq=runner_event_receipts.sequence
 AND e.type=runner_event_receipts.kind) WHERE event_run_id IS NOT NULL;
ALTER TABLE runner_event_receipts DROP COLUMN event_run_id;
