-- name: AttentionCounts :one
SELECT CAST(count(*) AS INTEGER) AS total,
 CAST(coalesce(sum(kind='judgment'),0) AS INTEGER) AS judgment,
 CAST(coalesce(sum(kind='review'),0) AS INTEGER) AS review,
 CAST(coalesce(sum(kind='exception'),0) AS INTEGER) AS exception
FROM personal_attention
WHERE responsible_user_id=sqlc.arg(actor_id)
 AND (sqlc.arg(room_id)='' OR room_id=sqlc.arg(room_id));

-- name: AttentionPage :many
WITH page AS (
 SELECT queue.* FROM personal_attention queue
 WHERE queue.responsible_user_id=sqlc.arg(actor_id)
  AND (sqlc.arg(room_id)='' OR queue.room_id=sqlc.arg(room_id))
  AND (sqlc.arg(kind)='all' OR queue.kind=sqlc.arg(kind))
  AND (sqlc.arg(after_id)='' OR queue.priority>sqlc.arg(after_priority)
   OR (queue.priority=sqlc.arg(after_priority) AND queue.created_at<sqlc.arg(after_created_at))
   OR (queue.priority=sqlc.arg(after_priority) AND queue.created_at=sqlc.arg(after_created_at) AND queue.id>sqlc.arg(after_id)))
 ORDER BY queue.priority,queue.created_at DESC,queue.id LIMIT sqlc.arg(page_limit)
)
SELECT CAST(page.id AS TEXT) AS id,page.source,page.entity_id,page.room_id,page.room_name,page.kind,page.priority,page.title,page.summary,page.status,page.reason,
 page.created_at,CAST(page.updated_at AS TEXT) AS updated_at,page.target_app,page.work_item_id,page.review_id,page.task_id,
 CAST(coalesce(json_extract(w.value,'$.workRecovery'),'') AS TEXT) AS work_recovery,
 CAST(coalesce(json_extract(w.value,'$.question'),'') AS TEXT) AS work_question,
 CAST(coalesce(json_extract(w.value,'$.expiresAt'),'') AS TEXT) AS work_deadline,
 CAST(coalesce(json_extract(j.value,'$.question'),'') AS TEXT) AS decision_question,
 CAST(coalesce(json_extract(j.value,'$.questionKind'),'') AS TEXT) AS decision_question_kind,
 CAST(coalesce(json_extract(j.value,'$.activeTaskId'),'') AS TEXT) AS decision_active_task_id,
 CAST(CASE WHEN current_task.id IS NULL THEN '' ELSE json_object(
  'taskId',current_task.id,'status',current_task.status,'revision',current_task.revision,
  'activeRunId',coalesce(json_extract(current_task.snapshot,'$.activeRunId'),''),
  'question',json_extract(current_task.snapshot,'$.question')
 ) END AS TEXT) AS decision_execution
FROM page
LEFT JOIN work_items j ON page.source='work_item' AND page.kind='judgment' AND page.entity_id=j.id
LEFT JOIN collaboration_tasks current_task ON current_task.id=json_extract(j.value,'$.activeTaskId')
LEFT JOIN work_items w ON page.source='work_item' AND page.kind='exception' AND page.entity_id=w.id
 AND w.status='needs_attention' AND coalesce(json_extract(w.value,'$.activeTaskId'),'')=''
 AND coalesce(json_extract(w.value,'$.stopRequested'),0)=0
 AND NOT EXISTS(SELECT 1 FROM github_publications g WHERE g.work_item_id=w.id
  AND (g.status IN ('unknown','blocked') OR coalesce(json_extract(g.value,'$.reconcile'),0)=1))
ORDER BY page.priority,page.created_at DESC,page.id;
