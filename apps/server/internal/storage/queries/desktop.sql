-- name: DesktopRunning :many
-- Work can still be "running" while its active Task needs a person.
-- Keep held sessions reachable without describing them as executing.
WITH active AS (
 SELECT w.id,w.seq,t.id AS task_id,
  CASE WHEN coalesce(json_extract(w.value,'$.dispatchPaused'),0)=0 THEN t.status
       WHEN t.status='running' THEN 'pausing' ELSE 'paused' END AS phase,
  CASE WHEN rtrim(t.updated_at,'Z')>rtrim(w.updated_at,'Z') THEN t.updated_at ELSE w.updated_at END AS changed_at,
  count(*) OVER () AS total
 FROM work_items w JOIN collaboration_tasks t ON t.id=json_extract(w.value,'$.activeTaskId')
 WHERE w.owner_user_id=sqlc.arg(actor_id) AND w.status='running' AND t.status IN ('queued','running','publishing')
  AND coalesce(json_extract(w.value,'$.stopRequested'),0)=0
 ORDER BY (phase IN ('queued','paused')),rtrim(changed_at,'Z') DESC,w.seq DESC LIMIT 6
)
SELECT w.id,w.room_id,r.name AS room_name,CAST(substr(json_extract(w.value,'$.goal'),1,160) AS TEXT) AS goal,
 CAST(a.phase AS TEXT) AS status,CAST(a.changed_at AS TEXT) AS updated_at,CAST(a.total AS INTEGER) AS total,
 CAST(coalesce((SELECT json_extract(p.value,'$.agent.name')
  FROM json_each(t.snapshot,'$.participants') p
  WHERE json_extract(p.value,'$.agent.id')=json_extract(t.snapshot,'$.currentAgentId') LIMIT 1),'') AS TEXT) AS agent_name
FROM active a JOIN work_items w ON w.id=a.id JOIN rooms r ON r.id=w.room_id JOIN collaboration_tasks t ON t.id=a.task_id
ORDER BY (a.phase IN ('queued','paused')),rtrim(a.changed_at,'Z') DESC,a.seq DESC;

-- name: DesktopResultEvents :many
-- A text-only finish publishes the existing baseline without creating a file
-- publication. Only load Run metadata for completed Tasks on the selected page.
WITH events AS (
 SELECT f.work_item_id,f.resource_id,f.commit_id,f.created_at,f.seq,f.path,'' AS task_id,'attachment' AS source
 FROM work_item_files f JOIN work_items w ON w.id=f.work_item_id WHERE w.owner_user_id=sqlc.arg(actor_id) AND json_extract(w.value,'$.archivedAt') IS NULL
 UNION ALL
 SELECT l.work_item_id,'','',t.updated_at,l.seq,'',t.id,'agent'
 FROM work_item_tasks l JOIN work_items w ON w.id=l.work_item_id JOIN collaboration_tasks t ON t.id=l.task_id
 WHERE w.owner_user_id=sqlc.arg(actor_id) AND json_extract(w.value,'$.archivedAt') IS NULL AND t.status='completed'
 AND NOT EXISTS(SELECT 1 FROM work_item_tasks next JOIN collaboration_tasks newer ON newer.id=next.task_id
  WHERE next.work_item_id=l.work_item_id AND next.seq>l.seq AND newer.status='completed')
), recent AS (
 SELECT * FROM events ORDER BY rtrim(created_at,'Z') DESC,source DESC,seq DESC LIMIT 6 OFFSET sqlc.arg(skip)
)
SELECT w.id AS work_item_id,w.room_id,r.name AS room_name,CAST(substr(json_extract(w.value,'$.goal'),1,160) AS TEXT) AS goal,
 CAST(coalesce(json_extract(t.snapshot,'$.resourceId'),e.resource_id) AS TEXT) AS resource_id,
 CAST(coalesce(json_extract(t.snapshot,'$.publishedCommit'),e.commit_id) AS TEXT) AS commit_id,
 e.created_at,CAST(e.source AS TEXT) AS source,CAST(e.task_id AS TEXT) AS task_id,
 CAST(CASE WHEN e.source='attachment' THEN json_array(e.path) ELSE (
  SELECT json_group_array(path) FROM (
   SELECT json_extract(f.value,'$.path') AS path
   FROM json_each(coalesce(json_extract(run.snapshot,'$.taskChanges'),json_extract(run.snapshot,'$.files'))) f
   WHERE json_extract(f.value,'$.status') IN ('added','modified')
   ORDER BY EXISTS (SELECT 1 FROM json_each(run.snapshot,'$.intent.artifactPaths') a WHERE a.value=json_extract(f.value,'$.path')) DESC,path LIMIT 6
  )
 ) END AS TEXT) AS paths
FROM recent e JOIN work_items w ON w.id=e.work_item_id JOIN rooms r ON r.id=w.room_id
LEFT JOIN collaboration_tasks t ON t.id=e.task_id
LEFT JOIN runs run ON run.id=json_extract(t.snapshot,'$.publicationRunId') AND run.status='succeeded'
 AND json_extract(run.snapshot,'$.taskId')=t.id AND run.resource_id=json_extract(t.snapshot,'$.resourceId')
 AND coalesce(nullif(json_extract(run.snapshot,'$.resultCommit'),''),json_extract(run.snapshot,'$.baselineCommit'))=json_extract(t.snapshot,'$.publishedCommit')
ORDER BY rtrim(e.created_at,'Z') DESC,e.source DESC,e.seq DESC;
