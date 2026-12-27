-- +goose Up
-- Keep ordinary Work navigation independent of closed history. Completed
-- and Archived share an index ordered by the same UTC key as their cursor.
CREATE INDEX work_open_page ON work_items(seq DESC)
 WHERE status NOT IN ('completed','cancelled');
CREATE INDEX work_filed_page ON work_items(
 (json_extract(value,'$.archivedAt') IS NOT NULL),rtrim(updated_at,'Z') DESC,seq DESC
) WHERE status IN ('completed','cancelled');

-- +goose Down
DROP INDEX work_filed_page;
DROP INDEX work_open_page;
