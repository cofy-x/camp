-- +goose Up
-- Store the transition, not every sample. This lets list, detail, timer scans
-- and claims agree after a restart without writing to each waiting Work.
CREATE TABLE server_storage (
 id INTEGER PRIMARY KEY CHECK(id=1),
 held INTEGER NOT NULL CHECK(held IN (0,1))
);
INSERT INTO server_storage VALUES(1,0);

-- A retained-size warning alone does not prevent new work. An explicit
-- unavailable observation cannot clear a low-space hold.
CREATE VIEW runner_storage_holds AS
SELECT id FROM runners
WHERE json_type(capabilities,'$.storage')='object'
 AND (json_extract(capabilities,'$.storage.freeBytes') IS NULL
   OR json_extract(capabilities,'$.storage.freeBytes') < json_extract(capabilities,'$.storage.minFreeBytes')
   OR EXISTS (SELECT 1 FROM json_each(capabilities,'$.storage.warnings') WHERE value='disk-free-low'));

-- Older grants have a route digest but no explicit Runner ID. Resolve their
-- legacy fallback for this display/queue check only. Revalidate the full
-- grant and live authority in the admission transaction as usual.
CREATE VIEW schedule_storage_holds AS
SELECT w.id AS work_item_id, CASE WHEN disk.held=1 THEN 'server' ELSE 'runner' END AS location
FROM work_items w
JOIN server_storage disk ON disk.id=1
LEFT JOIN agents a ON a.id=json_extract(w.value,'$.schedule.agentId')
LEFT JOIN rooms r ON r.id=w.room_id
LEFT JOIN runner_storage_holds low ON low.id=coalesce(json_extract(w.value,'$.schedule.runnerId'),
 a.preferred_runner_id, CASE WHEN a.owner_user_id IS NULL THEN coalesce(r.runner_id,
 (SELECT runner_id FROM team_runner_defaults WHERE id='default')) END)
WHERE w.status='waiting' AND json_type(w.value,'$.schedule')='object'
 AND (disk.held=1 OR low.id IS NOT NULL);

-- +goose Down
DROP VIEW schedule_storage_holds;
DROP VIEW runner_storage_holds;
DROP TABLE server_storage;
