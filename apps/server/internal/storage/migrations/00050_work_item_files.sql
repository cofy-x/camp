-- +goose Up
CREATE TABLE work_item_files (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    work_item_id TEXT NOT NULL REFERENCES work_items(id),
    resource_id TEXT NOT NULL REFERENCES resources(id),
    commit_id TEXT NOT NULL,
    path TEXT NOT NULL,
    attached_by_user_id TEXT NOT NULL REFERENCES users(id),
    attached_by_name TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE(work_item_id, resource_id, commit_id, path)
);
CREATE INDEX work_file_page ON work_item_files(work_item_id, seq);
CREATE INDEX work_file_revision ON work_item_files(resource_id, commit_id);

-- +goose StatementBegin
CREATE TRIGGER work_file_immutable_update BEFORE UPDATE ON work_item_files BEGIN SELECT RAISE(ABORT, 'work files are immutable'); END;
CREATE TRIGGER work_file_immutable_delete BEFORE DELETE ON work_item_files BEGIN SELECT RAISE(ABORT, 'work files are immutable'); END;
-- +goose StatementEnd

-- +goose Down
DROP TABLE work_item_files;
