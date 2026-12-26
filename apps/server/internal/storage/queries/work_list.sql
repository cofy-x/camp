-- name: WorkListFrontier :one
SELECT CAST(coalesce(max(seq),0) AS INTEGER) FROM work_items;

-- name: WorkListPage :many
-- UTC RFC3339Nano timestamps have variable fractional precision. Removing Z
-- orders an exact second before its fractions without rounding nanoseconds.
WITH attention(seq,id,room_id,owner_user_id,policy_id,status,revision,value,created_at,updated_at,room_name,needs_you,sort_time) AS (
 SELECT w.seq,w.id,w.room_id,w.owner_user_id,w.policy_id,w.status,w.revision,w.value,w.created_at,w.updated_at,r.name AS room_name,
 CAST(EXISTS(SELECT 1 FROM personal_attention a WHERE a.source='work_item' AND a.entity_id=w.id AND a.responsible_user_id=sqlc.arg(actor_id)) AS INTEGER) AS needs_you,
 CAST(CASE WHEN sqlc.arg(view)='done' THEN rtrim(w.updated_at,'Z') ELSE '' END AS TEXT) AS sort_time
 FROM work_items w JOIN rooms r ON r.id=w.room_id
 WHERE w.seq<=sqlc.arg(through_seq)
  AND (sqlc.arg(scope)='team' OR w.owner_user_id=sqlc.arg(actor_id))
  AND (sqlc.arg(room_id)='' OR w.room_id=sqlc.arg(room_id))
  AND (sqlc.arg(search_text)='' OR instr(lower(json_extract(w.value,'$.goal')),lower(sqlc.arg(search_text)))>0)
)
SELECT * FROM attention
WHERE (sqlc.arg(view)='all'
  OR (sqlc.arg(view)='active' AND status NOT IN ('completed','cancelled'))
  OR (sqlc.arg(view)='followable' AND status NOT IN ('completed','cancelled')
      AND coalesce(json_extract(value,'$.stopRequested'),0)=0
      AND EXISTS (
        SELECT 1 FROM collaboration_tasks t
        WHERE t.id=json_extract(attention.value,'$.activeTaskId') AND t.room_id=attention.room_id
          AND t.status NOT IN ('completed','cancelled','interrupted','cancelling')
          AND (t.requested_by_user_id=sqlc.arg(actor_id)
            OR EXISTS (SELECT 1 FROM users WHERE id=sqlc.arg(actor_id) AND role='admin'))
      ))
  OR (sqlc.arg(view)='done' AND status IN ('completed','cancelled'))
  OR (sqlc.arg(view)='needs_you' AND needs_you=1))
AND (sqlc.arg(before_seq)=0 OR (sort_time,needs_you,seq) <
 (rtrim(sqlc.arg(before_time),'Z'),CAST(sqlc.arg(before_priority) AS INTEGER),sqlc.arg(before_seq)))
ORDER BY sort_time DESC,needs_you DESC,seq DESC LIMIT sqlc.arg(page_limit);
