-- name: AttachWorkFile :execrows
INSERT INTO work_item_files(work_item_id, resource_id, commit_id, path, attached_by_user_id, attached_by_name, created_at)
SELECT sqlc.arg(work_item_id), sqlc.arg(resource_id), sqlc.arg(commit_id), sqlc.arg(path), id, name, sqlc.arg(created_at)
FROM users WHERE id = sqlc.arg(user_id)
ON CONFLICT (work_item_id, resource_id, commit_id, path) DO NOTHING;

-- name: ListWorkFiles :many
SELECT * FROM work_item_files WHERE work_item_id = sqlc.arg(work_item_id) AND seq < sqlc.arg(before_seq)
ORDER BY seq DESC LIMIT 21;

-- name: HasWorkFiles :one
SELECT EXISTS(SELECT 1 FROM work_item_files WHERE work_item_id=?);

-- name: IsWorkFile :one
SELECT EXISTS(SELECT 1 FROM work_item_files
 WHERE work_item_id=? AND resource_id=? AND commit_id=? AND path=?);
