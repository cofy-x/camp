-- name: ListResources :many
SELECT * FROM resources WHERE NOT EXISTS(SELECT 1 FROM room_uploads u WHERE u.resource_id=resources.id) ORDER BY created_at,id;
-- name: GetResource :one
SELECT * FROM resources WHERE id=?;
-- name: CreateResource :exec
INSERT INTO resources(id,name,source_path,current_commit,environment,created_at,updated_at) VALUES(?,?,?,?,?,?,?);
-- name: UpdateResource :execrows
UPDATE resources SET name=@name,environment=@environment,updated_at=@updated_at,revision=revision+1
WHERE id=@id AND revision=@expected_revision;
-- name: PublishResource :execrows
UPDATE resources SET current_commit=?,updated_at=? WHERE id=? AND current_commit=?;
-- name: ListAgents :many
SELECT * FROM agents ORDER BY created_at,id;
-- name: GetAgent :one
SELECT * FROM agents WHERE id=?;
-- name: GetAgentByHandle :one
SELECT * FROM agents WHERE handle=?;
-- name: CreateAgent :exec
INSERT INTO agents(id,name,handle,icon,instructions,access,enabled,revision,created_at,updated_at,avatar) VALUES(?,?,?,?,?,?,?,?,?,?,?);
-- name: UpdateAgent :execrows
UPDATE agents SET name=?,handle=?,icon=?,instructions=?,access=?,enabled=?,avatar=?,revision=revision+1,updated_at=? WHERE id=? AND revision=?;
-- name: BackfillAgentAvatar :exec
UPDATE agents SET avatar=? WHERE id=? AND avatar='';
-- name: ListAgentAvatarCounts :many
SELECT avatar,count(*) AS uses FROM agents WHERE avatar<>'' GROUP BY avatar;
-- name: ListMissingAgentAvatars :many
SELECT id FROM agents WHERE avatar='' ORDER BY created_at,id;
-- name: HasRooms :one
SELECT EXISTS(SELECT 1 FROM rooms);
-- name: FirstRoom :one
SELECT * FROM rooms ORDER BY created_at,id LIMIT 1;
-- name: ListRooms :many
SELECT * FROM rooms ORDER BY created_at,id;
-- name: ListRoomNames :many
SELECT id,name FROM rooms;
-- name: GetRoom :one
SELECT * FROM rooms WHERE id=?;
-- name: CreateRoom :exec
INSERT INTO rooms(id,name,description,resource_id,default_agent_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?);
-- name: UpdateRoom :exec
UPDATE rooms SET name=?,description=?,resource_id=?,default_agent_id=?,updated_at=? WHERE id=?;
-- name: TouchRoom :exec
UPDATE rooms SET activity_seq=?,updated_at=? WHERE id=?;
-- name: ClearDefaultAgent :exec
UPDATE rooms SET default_agent_id=NULL WHERE id=? AND default_agent_id=?;
-- name: ListMembers :many
SELECT a.* FROM agents a JOIN memberships m ON m.agent_id=a.id WHERE m.room_id=? ORDER BY m.created_at,a.id;
-- name: SuggestedWorkAgent :one
-- Match the personal Agent first. The Room default and membership order
-- break ties when the caller has no enabled Agent with a preferred Runner.
SELECT a.id FROM memberships m
JOIN rooms r ON r.id=m.room_id
JOIN agents a ON a.id=m.agent_id
JOIN users u ON u.id=sqlc.arg(actor_id)
WHERE m.room_id=sqlc.arg(room_id) AND a.enabled=1
ORDER BY CASE
 WHEN a.owner_user_id=u.id AND coalesce(a.preferred_runner_id,'')<>'' THEN 0
 WHEN a.id=r.default_agent_id THEN 1
 ELSE 2 END, m.created_at,a.id
LIMIT 1;
-- name: ListAgentRooms :many
SELECT r.id FROM rooms r JOIN memberships m ON m.room_id=r.id WHERE m.agent_id=? ORDER BY r.created_at,r.id;
-- name: GetMembership :one
SELECT * FROM memberships WHERE room_id=? AND agent_id=?;
-- name: JoinRoom :exec
INSERT INTO memberships(room_id,agent_id,created_at) VALUES(?,?,?) ON CONFLICT DO NOTHING;
-- name: LeaveRoom :exec
DELETE FROM memberships WHERE room_id=? AND agent_id=?;
-- name: GetMessage :one
SELECT * FROM messages WHERE id=?;
-- name: FindMessageRequest :one
SELECT * FROM messages WHERE room_id=? AND author_user_id=? AND request_id=?;
-- name: NextMessageSequence :one
SELECT CAST(COALESCE(MAX(seq),0)+1 AS INTEGER) FROM messages WHERE room_id=?;
-- name: CreateMessage :exec
INSERT INTO messages(id,room_id,thread_root_id,seq,author_kind,agent_id,run_id,content,request_id,fingerprint,created_at,updated_at,references_json,author_user_id,author_name,review_id,task_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?);
-- name: ListMessages :many
SELECT * FROM messages WHERE room_id=@room_id AND (COALESCE(thread_root_id,'')=@thread_root_id OR id=@thread_root_id) AND seq>@after_seq ORDER BY seq LIMIT 500;
-- name: ContextMessages :many
SELECT * FROM messages WHERE room_id=@room_id AND (COALESCE(thread_root_id,'')=@thread_root_id OR id=@thread_root_id) AND seq>@after_seq AND seq<=@through_seq ORDER BY seq DESC LIMIT 100;
-- name: GetRun :one
SELECT snapshot FROM run_records WHERE id=?;
-- name: CreateRun :exec
INSERT INTO runs(id,room_id,thread_root_id,origin_message_id,agent_id,resource_id,status,snapshot,created_at,updated_at,requested_by_user_id) VALUES(?,?,?,?,?,?,?,?,?,?,?);
-- name: SaveRun :exec
UPDATE runs SET status=?,snapshot=?,updated_at=? WHERE id=?;
-- name: ListQueuedRuns :many
SELECT r.snapshot, CAST(coalesce(json_extract(w.value,'$.dispatchPaused'),0) AS INTEGER) AS paused,
 EXISTS(SELECT 1 FROM runs a WHERE a.agent_id=r.agent_id
        AND a.status IN ('preparing','running','checking','cancelling')) AS agent_busy
FROM run_records r
LEFT JOIN work_item_tasks wt ON wt.task_id=json_extract(r.snapshot,'$.taskId')
LEFT JOIN work_items w ON w.id=wt.work_item_id
WHERE r.status='queued' ORDER BY r.created_at,r.id;
-- name: ListUnfinishedRuns :many
SELECT snapshot FROM run_records WHERE status IN ('queued','preparing','running','checking','cancelling')
ORDER BY CASE WHEN status='queued' THEN 0 ELSE 1 END,created_at,id;
-- name: ListRoomRuns :many
SELECT snapshot FROM run_records WHERE room_id=? ORDER BY created_at,id;
-- name: ListMessageRuns :many
SELECT snapshot FROM run_records WHERE origin_message_id=? ORDER BY created_at,id;
-- name: ResourceRevisionKnown :one
SELECT EXISTS(SELECT 1 FROM resources r WHERE r.id=@resource_id AND r.current_commit=@commit_id)
    OR EXISTS(SELECT 1 FROM runs w WHERE w.resource_id=@resource_id
        AND (json_extract(w.snapshot,'$.baselineCommit')=@commit_id OR json_extract(w.snapshot,'$.resultCommit')=@commit_id))
    OR EXISTS(SELECT 1 FROM resource_publications p WHERE p.resource_id=@resource_id AND (p.commit_id=@commit_id OR p.previous_commit=@commit_id))
    OR EXISTS(SELECT 1 FROM review_events e JOIN reviews v ON v.id=e.review_id WHERE v.resource_id=@resource_id AND e.commit_id=@commit_id)
    OR EXISTS(SELECT 1 FROM work_item_files f WHERE f.resource_id=@resource_id AND f.commit_id=@commit_id)
    OR EXISTS(SELECT 1 FROM memory_revisions m WHERE json_extract(m.value,'$.provenance.kind')='file'
        AND json_extract(m.value,'$.provenance.resourceId')=@resource_id AND json_extract(m.value,'$.provenance.commit')=@commit_id);
-- name: RoomHasResource :one
SELECT EXISTS(SELECT 1 FROM rooms r WHERE r.id=@room_id AND r.resource_id=@resource_id)
    OR EXISTS(SELECT 1 FROM runs w WHERE w.room_id=@room_id AND w.resource_id=@resource_id)
    OR EXISTS(SELECT 1 FROM room_uploads u WHERE u.room_id=@room_id AND u.resource_id=@resource_id);
-- name: ResourceResultRun :one
SELECT v.snapshot FROM run_records v WHERE v.id=(SELECT r.id FROM runs r
 WHERE r.room_id=@room_id AND r.resource_id=@resource_id
 AND json_extract(r.snapshot,'$.resultCommit')=@commit_id ORDER BY r.created_at DESC,r.id DESC LIMIT 1);
-- name: ActiveAgentRun :one
SELECT id FROM runs WHERE agent_id=? AND status IN ('preparing','running','checking','cancelling') LIMIT 1;
-- name: FirstQueuedAgentRun :one
SELECT id FROM runs WHERE agent_id=? AND status='queued'
    AND COALESCE(json_extract(snapshot,'$.cancellationReason'),'')=''
    AND NOT EXISTS (SELECT 1 FROM work_item_tasks l JOIN work_items w ON w.id=l.work_item_id
        WHERE l.task_id=json_extract(runs.snapshot,'$.taskId') AND json_extract(w.value,'$.dispatchPaused')=1)
    ORDER BY created_at,id LIMIT 1;
-- name: NextRunEventSequence :one
SELECT CAST(COALESCE(MAX(seq),0)+1 AS INTEGER) FROM run_events WHERE run_id=?;
-- name: CreateRunEvent :exec
INSERT INTO run_events(run_id,seq,type,text,created_at) VALUES(?,?,?,?,?);
-- name: ListRunEvents :many
SELECT * FROM run_events WHERE run_id=? AND seq>? ORDER BY seq LIMIT 500;
-- name: GetConversation :one
SELECT * FROM agent_conversations WHERE agent_id=? AND room_id=? AND thread_root_id=?;
-- name: SaveConversation :exec
INSERT INTO agent_conversations(id,agent_id,room_id,thread_root_id,resource_id,agent_revision,runtime_key,generation,session_id,context_seq,resumable) VALUES(?,?,?,?,?,?,?,?,?,?,?)
ON CONFLICT(agent_id,room_id,thread_root_id) DO UPDATE SET resource_id=excluded.resource_id,agent_revision=excluded.agent_revision,runtime_key=excluded.runtime_key,generation=excluded.generation,session_id=excluded.session_id,context_seq=excluded.context_seq,resumable=excluded.resumable;
-- name: FinishConversation :exec
UPDATE agent_conversations SET context_seq=?,resumable=? WHERE agent_id=? AND room_id=? AND thread_root_id=? AND generation=? AND session_id=?;
-- name: CreateWorkspaceEvent :one
INSERT INTO workspace_events(type,room_id,entity_id,created_at) VALUES(?,?,?,?) RETURNING id;
-- name: ListWorkspaceEvents :many
SELECT e.*, CAST(CASE WHEN e.type='task.updated' THEN COALESCE((
 SELECT t.work_item_id FROM work_item_tasks t WHERE t.task_id=e.entity_id
),'') ELSE '' END AS TEXT) AS work_item_id
FROM workspace_events e WHERE e.id>? ORDER BY e.id LIMIT 500;
-- name: WorkspaceEventCursor :one
SELECT CAST(COALESCE(MAX(id),0) AS INTEGER) FROM workspace_events;

-- name: GetRunNotice :one
SELECT id FROM messages WHERE run_id=? AND author_kind='system';

-- name: SetRoomMessageSequence :exec
UPDATE rooms SET last_message_seq=? WHERE id=?;

-- name: TaskContextMessages :many
SELECT m.* FROM messages m
WHERE m.room_id=@room_id AND (COALESCE(m.thread_root_id,'')=@thread_root_id OR m.id=@thread_root_id)
AND m.seq>@after_seq AND m.seq<=@through_seq
-- An automated task gets source messages through its frozen input batch.
-- Only include its own transcript here. In particular a denied second
-- request must not reach the next turn as ambient Room history.
AND (m.task_id=@task_id OR NOT EXISTS (
 SELECT 1 FROM collaboration_tasks t WHERE t.id=@task_id AND (
  coalesce(json_extract(t.snapshot,'$.automationPolicyId'),'')<>'' OR json_type(t.snapshot,'$.schedule')='object'
 )
))
AND NOT EXISTS (SELECT 1 FROM task_inputs i WHERE i.message_id=m.id AND i.task_id=@task_id AND i.seq>@input_through)
AND NOT EXISTS (
 SELECT 1 FROM task_inputs copy JOIN task_inputs pending
 ON pending.task_id=@task_id AND pending.source_event_id=copy.source_event_id
 AND pending.part_index=copy.part_index AND pending.seq>@input_through
 WHERE copy.message_id=m.id AND copy.source_event_id<>''
)
ORDER BY m.seq DESC LIMIT 100;
-- name: RoomRunTimelineFrontier :one
SELECT created_at,id FROM runs WHERE room_id=? ORDER BY created_at DESC,id DESC LIMIT 1;
-- name: RoomRunTimelinePage :many
SELECT r.metadata,
 CAST(coalesce(json_extract(base.snapshot,'$.tokenUsage'),'') AS TEXT) AS token_usage
FROM run_summary_metadata r
JOIN runs base ON base.id=r.id
WHERE r.room_id=sqlc.arg(room_id)
 AND (r.created_at>sqlc.arg(after_created_at) OR (r.created_at=sqlc.arg(after_created_at) AND r.id>sqlc.arg(after_id)))
 AND (r.created_at<sqlc.arg(through_created_at) OR (r.created_at=sqlc.arg(through_created_at) AND r.id<=sqlc.arg(through_id)))
ORDER BY r.created_at,r.id LIMIT sqlc.arg(page_limit);

-- name: GetRunSummary :one
SELECT r.metadata,
 CAST(coalesce(link.work_item_id,'') AS TEXT) AS work_item_id,
 CAST(coalesce(json_extract(base.snapshot,'$.tokenUsage'),'') AS TEXT) AS token_usage
FROM run_summary_metadata r
JOIN runs base ON base.id=r.id
LEFT JOIN work_item_tasks link ON link.task_id=json_extract(r.metadata,'$.taskId')
WHERE r.id=?;

-- name: GetRunIdentity :one
SELECT id,room_id FROM runs WHERE id=?;

-- name: ListRunStates :many
SELECT id,agent_id,status FROM runs
WHERE status IN ('queued','preparing','running','checking','cancelling')
ORDER BY CASE WHEN status='queued' THEN 0 ELSE 1 END,created_at,id;

-- name: GetRunReply :one
SELECT m.* FROM messages m JOIN runs r ON r.id=m.run_id AND r.room_id=m.room_id
WHERE r.id=? AND m.author_kind='agent' AND m.run_id<>'';
