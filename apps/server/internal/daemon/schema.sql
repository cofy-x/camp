CREATE TABLE commands (
 id TEXT PRIMARY KEY,
 operation_id TEXT NOT NULL UNIQUE,
 digest TEXT NOT NULL,
 body BLOB NOT NULL,
 state TEXT NOT NULL CHECK (state IN ('accepted','running','uploading','terminal')),
 result BLOB,
 archive_path TEXT NOT NULL DEFAULT '',
 cancelled INTEGER NOT NULL DEFAULT 0,
 receipt BLOB,
 created_at TEXT NOT NULL
);
CREATE TABLE events (
 operation_id TEXT NOT NULL REFERENCES commands(operation_id),
 sequence INTEGER NOT NULL,
 kind TEXT NOT NULL,
 text TEXT NOT NULL,
 acknowledged INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY(operation_id,sequence)
);
CREATE TABLE metadata (key TEXT PRIMARY KEY,value TEXT NOT NULL);

CREATE TABLE coordination_intents (
 operation_id TEXT PRIMARY KEY REFERENCES commands(operation_id),
 body BLOB NOT NULL
);

CREATE TABLE event_usage (
 operation_id TEXT PRIMARY KEY REFERENCES commands(operation_id),
 event_count INTEGER NOT NULL,
 text_bytes INTEGER NOT NULL
);
CREATE TRIGGER count_journal_event AFTER INSERT ON events
BEGIN
 INSERT INTO event_usage(operation_id,event_count,text_bytes)
 VALUES(NEW.operation_id,1,length(CAST(NEW.text AS BLOB)))
 ON CONFLICT(operation_id) DO UPDATE SET
  event_count=event_usage.event_count+1,
  text_bytes=event_usage.text_bytes+excluded.text_bytes;
END;
CREATE TRIGGER retire_event_usage AFTER UPDATE OF state ON commands
WHEN NEW.state='terminal' AND OLD.state<>'terminal'
BEGIN
 DELETE FROM event_usage WHERE operation_id=NEW.operation_id;
END;
CREATE INDEX pending_journal_events ON events(operation_id,sequence)
WHERE acknowledged=0;
PRAGMA user_version=1;
