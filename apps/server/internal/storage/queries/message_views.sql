-- name: MessageViews :many
-- Count replies via message_thread for just the visible roots, independently
-- of the current thread page, Run activity and Work membership.
SELECT m.id, CAST(coalesce(w.id,'') AS TEXT) AS work_item_id,
 CAST(CASE WHEN m.thread_root_id IS NULL THEN
  (SELECT count(*) FROM messages reply WHERE reply.room_id=m.room_id AND reply.thread_root_id=m.id)
 ELSE 0 END AS INTEGER) AS reply_count
FROM messages m
LEFT JOIN collaboration_tasks t ON t.id=m.task_id AND t.room_id=m.room_id
 AND m.id=CAST(json_extract(t.snapshot,'$.originMessageId') AS TEXT)
LEFT JOIN work_item_tasks link ON link.task_id=t.id
LEFT JOIN work_items w ON w.id=link.work_item_id AND w.room_id=m.room_id
 AND w.id=CAST(json_extract(t.snapshot,'$.workItemId') AS TEXT)
WHERE m.id IN (SELECT CAST(value AS TEXT) FROM json_each(sqlc.arg(message_ids)));
