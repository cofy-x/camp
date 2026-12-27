-- +goose Up
-- Keep the wait before snapshot selection. No lease or budget reservation is
-- needed while a previous scheduled writer still has a publishable session.
CREATE INDEX scheduled_writer_resource ON collaboration_tasks(json_extract(snapshot,'$.resourceId'))
WHERE status IN ('queued','running','publishing')
 AND json_type(snapshot,'$.schedule')='object'
 AND json_extract(snapshot,'$.participants[0].agent.access')='write';

CREATE VIEW waiting_schedule_writers AS
SELECT w.id AS work_item_id
FROM work_items w JOIN rooms r ON r.id=w.room_id
WHERE w.status='waiting' AND json_extract(w.value,'$.schedule.access')='write'
 AND EXISTS (
   SELECT 1 FROM collaboration_tasks t JOIN work_items owner ON owner.id=json_extract(t.snapshot,'$.workItemId')
   WHERE t.status IN ('queued','running','publishing')
    AND json_type(t.snapshot,'$.schedule')='object'
    AND json_extract(t.snapshot,'$.participants[0].agent.access')='write'
    AND json_extract(t.snapshot,'$.resourceId')=r.resource_id
    AND coalesce(json_extract(owner.value,'$.dispatchPaused'),0)=0
 );

-- +goose Down
DROP VIEW waiting_schedule_writers;
DROP INDEX scheduled_writer_resource;
