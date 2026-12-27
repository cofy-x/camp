-- name: WorkListFrontier :one
SELECT CAST(coalesce(max(seq),0) AS INTEGER) FROM work_items;

-- name: ClosedWorkListPage :many
-- A stopped delivery can still need receipt reconciliation. Consult the
-- attention projection only for a matter with a delivery.
-- Removing Z orders an exact second before its fractions without rounding.
SELECT w.seq,w.id,w.room_id,w.owner_user_id,w.policy_id,w.status,w.revision,w.value,w.created_at,w.updated_at,r.name AS room_name,
 CAST(CASE WHEN EXISTS(SELECT 1 FROM github_publications g WHERE g.work_item_id=w.id)
 THEN EXISTS(SELECT 1 FROM personal_attention a WHERE a.source='work_item' AND a.entity_id=w.id AND a.responsible_user_id=sqlc.arg(actor_id)) ELSE 0 END AS INTEGER) AS needs_you
FROM work_items w JOIN rooms r ON r.id=w.room_id
WHERE w.status IN ('completed','cancelled')
 AND (json_extract(w.value,'$.archivedAt') IS NOT NULL)= +CAST(sqlc.arg(archived) AS INTEGER)
 AND w.seq<=sqlc.arg(through_seq)
 AND (sqlc.arg(scope)='team' OR w.owner_user_id=sqlc.arg(actor_id))
 AND (sqlc.arg(room_id)='' OR w.room_id=sqlc.arg(room_id))
 AND (sqlc.arg(search_text)='' OR instr(lower(json_extract(w.value,'$.goal')),lower(sqlc.arg(search_text)))>0)
 AND (sqlc.arg(before_seq)=0 OR (rtrim(w.updated_at,'Z'),w.seq)<(rtrim(sqlc.arg(before_time),'Z'),sqlc.arg(before_seq)))
ORDER BY rtrim(w.updated_at,'Z') DESC,w.seq DESC LIMIT sqlc.arg(page_limit);

-- name: WorkListPage :many
-- The second branch only participates in All work. All other views can
-- walk the small open index even after years of completed schedules.
WITH included(seq) AS (
 SELECT h.seq FROM work_items h WHERE h.status NOT IN ('completed','cancelled') AND h.seq<=sqlc.arg(through_seq)
 UNION ALL
 SELECT h.seq FROM work_items h WHERE sqlc.arg(view)='all' AND h.status IN ('completed','cancelled')
  AND (json_extract(h.value,'$.archivedAt') IS NOT NULL)=0 AND h.seq<=sqlc.arg(through_seq)
 UNION ALL
 SELECT h.seq FROM github_publications g JOIN work_items h ON h.id=g.work_item_id
 WHERE sqlc.arg(view)='needs_you' AND h.status IN ('completed','cancelled') AND h.seq<=sqlc.arg(through_seq)
), attention(seq,id,room_id,owner_user_id,policy_id,status,revision,value,created_at,updated_at,room_name,needs_you) AS (
 SELECT w.seq,w.id,w.room_id,w.owner_user_id,w.policy_id,w.status,w.revision,w.value,w.created_at,w.updated_at,r.name AS room_name,
 CAST(w.id IN (SELECT a.entity_id FROM personal_attention a WHERE a.source='work_item' AND a.responsible_user_id=sqlc.arg(actor_id)) AS INTEGER) AS needs_you
 FROM included i JOIN work_items w ON w.seq=i.seq JOIN rooms r ON r.id=w.room_id
 WHERE (sqlc.arg(scope)='team' OR w.owner_user_id=sqlc.arg(actor_id))
  AND (sqlc.arg(room_id)='' OR w.room_id=sqlc.arg(room_id))
  AND (sqlc.arg(search_text)='' OR instr(lower(json_extract(w.value,'$.goal')),lower(sqlc.arg(search_text)))>0)
)
SELECT * FROM attention
WHERE (sqlc.arg(view)='all' OR sqlc.arg(view)='active'
  OR (sqlc.arg(view)='scheduled' AND json_type(value,'$.schedule')='object')
  OR (sqlc.arg(view)='followable'
      AND coalesce(json_extract(value,'$.stopRequested'),0)=0
      AND EXISTS (
        SELECT 1 FROM collaboration_tasks t
        WHERE t.id=json_extract(attention.value,'$.activeTaskId') AND t.room_id=attention.room_id
          AND t.status NOT IN ('completed','cancelled','interrupted','cancelling')
          AND (t.requested_by_user_id=sqlc.arg(actor_id)
            OR EXISTS (SELECT 1 FROM users WHERE id=sqlc.arg(actor_id) AND role='admin'))
      ))
  OR (sqlc.arg(view)='needs_you' AND needs_you=1))
AND (sqlc.arg(before_seq)=0 OR (needs_you,seq)<(CAST(sqlc.arg(before_priority) AS INTEGER),sqlc.arg(before_seq)))
ORDER BY needs_you DESC,seq DESC LIMIT sqlc.arg(page_limit);
