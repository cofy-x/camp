package daemon

import (
	"context"
	"crypto/sha256"
	"database/sql"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/url"
	"os"
	"path/filepath"
	"time"

	p "github.com/cofy-x/camp/apps/server/internal/runnerprotocol"
	_ "modernc.org/sqlite"
)

//go:embed schema.sql
var journalSchema string

//go:embed schema_v2.sql
var journalActiveQueue string

// Entries run in order and each sets user_version to its one-based position.
var journalMigrations = [...]string{journalSchema, journalActiveQueue}

// The control reader can close an operation while its worker is winding down.
// Reject late output without mistaking a durable decision for a storage fault.
var errOperationClosed = errors.New("This operation no longer accepts output")

type journal struct{ db *sql.DB }
type operation struct {
	Command     p.Command
	State       string
	Result      *p.Result
	ArchivePath string
	Cancelled   bool
}

func openJournal(directory string) (*journal, error) {
	if err := os.MkdirAll(directory, 0700); err != nil {
		return nil, err
	}
	name, err := filepath.Abs(filepath.Join(directory, "journal.sqlite"))
	if err != nil {
		return nil, err
	}
	f, err := os.OpenFile(name, os.O_CREATE|os.O_RDWR, 0600)
	if err != nil {
		return nil, err
	}
	if err = f.Close(); err != nil {
		return nil, err
	}
	// Connection settings belong in the DSN so database/sql also applies them
	// after replacing a connection. Encode the path as data, not URI options.
	params := url.Values{"_pragma": {"busy_timeout(5000)", "foreign_keys(1)", "journal_mode(WAL)", "synchronous(FULL)"}, "_txlock": {"immediate"}}
	target := url.URL{Scheme: "file", Path: filepath.ToSlash(name), RawQuery: params.Encode()}
	db, err := sql.Open("sqlite", target.String())
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	// A current journal needs no writer transaction. Only an empty database
	// may be initialized without a known schema version.
	var version int
	var populated bool
	if err := db.QueryRow("SELECT user_version, EXISTS(SELECT 1 FROM sqlite_schema) FROM pragma_user_version").Scan(&version, &populated); err != nil {
		db.Close()
		return nil, err
	}
	if version == len(journalMigrations) {
		return &journal{db}, nil
	}
	if version < 0 || version > len(journalMigrations) || (version == 0 && populated) {
		db.Close()
		return nil, errors.New("Unsupported Runner journal. Use a fresh data directory for a new Runner")
	}
	tx, err := db.Begin()
	if err != nil {
		db.Close()
		return nil, err
	}
	for _, migration := range journalMigrations[version:] {
		if _, err = tx.Exec(migration); err != nil {
			tx.Rollback()
			db.Close()
			return nil, err
		}
	}
	if err = tx.Commit(); err != nil {
		db.Close()
		return nil, err
	}
	return &journal{db}, nil
}

func (j *journal) withTx(ctx context.Context, fn func(*sql.Tx) error) error {
	tx, err := j.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err = fn(tx); err != nil {
		return err
	}
	return tx.Commit()
}

func openReadOnlyJournal(directory string) (*journal, error) {
	name, err := filepath.Abs(filepath.Join(directory, "journal.sqlite"))
	if err != nil {
		return nil, err
	}
	target := url.URL{Scheme: "file", Path: filepath.ToSlash(name), RawQuery: "mode=ro"}
	db, err := sql.Open("sqlite", target.String())
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	return &journal{db}, nil
}

func (j *journal) close() error { return j.db.Close() }

func (j *journal) hasPendingWork(ctx context.Context) (bool, error) {
	var pending bool
	err := j.db.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM commands WHERE state<>'terminal')
	 OR EXISTS(SELECT 1 FROM events WHERE acknowledged=0) OR EXISTS(SELECT 1 FROM coordination_intents)`).Scan(&pending)
	return pending, err
}

type sessionRecord struct {
	key string
	id  string
}

func (j *journal) listSessionMetadata(ctx context.Context) ([]sessionRecord, error) {
	rows, err := j.db.QueryContext(ctx, "SELECT substr(key,9),value FROM metadata WHERE key GLOB 'session:*'")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []sessionRecord{}
	for rows.Next() {
		var rec sessionRecord
		if err := rows.Scan(&rec.key, &rec.id); err != nil {
			return nil, err
		}
		out = append(out, rec)
	}
	return out, rows.Err()
}

func (j *journal) getMetadata(ctx context.Context, key string) (string, bool, error) {
	var value string
	err := j.db.QueryRowContext(ctx, "SELECT value FROM metadata WHERE key=?", key).Scan(&value)
	if errors.Is(err, sql.ErrNoRows) {
		return "", false, nil
	}
	if err != nil {
		return "", false, err
	}
	return value, true, nil
}

func (j *journal) deleteMetadata(ctx context.Context, key string) error {
	_, err := j.db.ExecContext(ctx, "DELETE FROM metadata WHERE key=?", key)
	return err
}

func (j *journal) accept(ctx context.Context, command p.Command) (bool, error) {
	encoded, err := json.Marshal(command)
	if err != nil {
		return false, err
	}
	sum := sha256.Sum256(encoded)
	digest := hex.EncodeToString(sum[:])
	inserted := false
	err = j.withTx(ctx, func(tx *sql.Tx) error {
		var previous string
		e := tx.QueryRowContext(ctx, "SELECT digest FROM commands WHERE id=?", command.ID).Scan(&previous)
		if e == nil {
			if previous != digest {
				return errors.New("A command ID was reused with different content")
			}
			return nil
		}
		if !errors.Is(e, sql.ErrNoRows) {
			return e
		}
		_, e = tx.ExecContext(ctx, "INSERT INTO commands(id,operation_id,digest,body,state,created_at) VALUES(?,?,?,?,'accepted',?)", command.ID, command.OperationID, digest, encoded, time.Now().UTC().Format(time.RFC3339Nano))
		inserted = e == nil
		return e
	})
	return inserted, err
}

const activeOperationsSQL = "SELECT body,state,result,archive_path,cancelled FROM commands WHERE state<>'terminal' ORDER BY created_at,id"

func (j *journal) operations(ctx context.Context) ([]operation, error) {
	rows, err := j.db.QueryContext(ctx, activeOperationsSQL)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := []operation{}
	for rows.Next() {
		var op operation
		var body, terminal []byte
		if err = rows.Scan(&body, &op.State, &terminal, &op.ArchivePath, &op.Cancelled); err != nil {
			return nil, err
		}
		if err = json.Unmarshal(body, &op.Command); err != nil {
			return nil, err
		}
		if len(terminal) > 0 {
			op.Result = &p.Result{}
			if err = json.Unmarshal(terminal, op.Result); err != nil {
				return nil, err
			}
		}
		result = append(result, op)
	}
	return result, rows.Err()
}

func (j *journal) begin(ctx context.Context, id string) (bool, error) {
	result, err := j.db.ExecContext(ctx, "UPDATE commands SET state='running' WHERE operation_id=? AND state='accepted' AND cancelled=0", id)
	if err != nil {
		return false, err
	}
	n, err := result.RowsAffected()
	return n == 1, err
}
func (j *journal) cancel(ctx context.Context, id string) error {
	_, err := j.db.ExecContext(ctx, "UPDATE commands SET cancelled=1 WHERE operation_id=? AND state<>'terminal'", id)
	return err
}
func (j *journal) finish(ctx context.Context, id string, result p.Result, archive string) error {
	encoded, err := json.Marshal(result)
	if err != nil {
		return err
	}
	_, err = j.db.ExecContext(ctx, "UPDATE commands SET state='uploading',result=?,archive_path=? WHERE operation_id=? AND state IN ('accepted','running')", encoded, archive, id)
	return err
}
func (j *journal) receipt(ctx context.Context, id string, receipt p.Receipt) error {
	encoded, err := json.Marshal(receipt)
	if err != nil {
		return err
	}
	return j.withTx(ctx, func(tx *sql.Tx) error {
		var state string
		var body, resultBytes []byte
		err := tx.QueryRowContext(ctx, "SELECT state,body,result FROM commands WHERE operation_id=?", id).Scan(&state, &body, &resultBytes)
		if errors.Is(err, sql.ErrNoRows) || state == "terminal" {
			return nil
		}
		if err != nil {
			return err
		}
		if receipt.Disposition == "committed" && receipt.Status == "succeeded" && len(resultBytes) > 0 {
			var command p.Command
			var result p.Result
			if err = json.Unmarshal(body, &command); err != nil {
				return err
			}
			if err = json.Unmarshal(resultBytes, &result); err != nil {
				return err
			}
			if command.Spec != nil && result.Resumable {
				if _, err = tx.ExecContext(ctx, "INSERT INTO metadata(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", "session:"+sessionKey(command.Spec), command.Spec.SessionID); err != nil {
					return err
				}
			}
		}
		// Receipt and native session eligibility are one durable fact. A restart
		// cannot discard a completed outbox entry before preserving its session.
		if _, err = tx.ExecContext(ctx, "UPDATE commands SET state='terminal',receipt=?,body=X'',result=NULL,archive_path='' WHERE operation_id=?", encoded, id); err != nil {
			return err
		}
		if _, err = tx.ExecContext(ctx, "DELETE FROM coordination_intents WHERE operation_id=?", id); err != nil {
			return err
		}
		// Server owns retained progress and publication after its final receipt.
		// Keep the identity and digest forever for deduplication, not copied prompts,
		// expired capabilities, manifests and potentially large event payloads.
		_, err = tx.ExecContext(ctx, "DELETE FROM events WHERE operation_id=?", id)
		return err
	})
}
func (j *journal) appendEvent(ctx context.Context, id, kind, text string) error {
	return j.withTx(ctx, func(tx *sql.Tx) error {
		var count, total int64
		var state string
		err := tx.QueryRowContext(ctx, `
			SELECT commands.state, COALESCE(event_usage.event_count,0), COALESCE(event_usage.text_bytes,0)
			FROM commands LEFT JOIN event_usage USING(operation_id)
			WHERE commands.operation_id=?`, id).Scan(&state, &count, &total)
		if err != nil {
			return err
		}
		if state == "terminal" {
			return errOperationClosed
		}
		// Log pressure stops the execution instead of losing lifecycle observations.
		if count >= 100000 || total+int64(len(text)) > 32<<20 {
			return errors.New("The durable event journal reached its limit")
		}
		_, err = tx.ExecContext(ctx, "INSERT INTO events(operation_id,sequence,kind,text) VALUES(?,COALESCE((SELECT MAX(sequence) FROM events WHERE operation_id=?),0)+1,?,?)", id, id, kind, text)
		return err
	})
}
func (j *journal) events(ctx context.Context) ([]p.Event, error) {
	rows, err := j.db.QueryContext(ctx, "SELECT e.operation_id,e.sequence,e.kind,e.text FROM events e JOIN commands c ON c.operation_id=e.operation_id WHERE e.acknowledged=0 AND c.state<>'terminal' ORDER BY c.created_at,e.sequence LIMIT 128")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := []p.Event{}
	for rows.Next() {
		var event p.Event
		if err = rows.Scan(&event.OperationID, &event.Sequence, &event.Kind, &event.Text); err != nil {
			return nil, err
		}
		result = append(result, event)
	}
	return result, rows.Err()
}
func (j *journal) acknowledge(ctx context.Context, id string, sequence int64) error {
	_, err := j.db.ExecContext(ctx, "UPDATE events SET acknowledged=1 WHERE operation_id=? AND sequence=?", id, sequence)
	return err
}
func (j *journal) pendingEvents(ctx context.Context, id string) (bool, error) {
	var pending bool
	err := j.db.QueryRowContext(ctx, "SELECT EXISTS(SELECT 1 FROM events WHERE operation_id=? AND acknowledged=0)", id).Scan(&pending)
	return pending, err
}

// saveIntent is called before the runtime tool acknowledges a scheduling choice.
// An intent without a fully retained result is interrupted on restart, not replayed.
func (j *journal) saveIntent(ctx context.Context, id string, intent p.CoordinationIntent) error {
	body, err := json.Marshal(intent)
	if err != nil {
		return err
	}
	return j.withTx(ctx, func(tx *sql.Tx) error {
		var state string
		var cancelled bool
		if err := tx.QueryRowContext(ctx, "SELECT state,cancelled FROM commands WHERE operation_id=?", id).Scan(&state, &cancelled); err != nil {
			return err
		}
		if state == "terminal" || cancelled {
			return errOperationClosed
		}
		if state != "running" {
			return errors.New("This operation cannot accept a coordination decision")
		}
		var previous []byte
		err := tx.QueryRowContext(ctx, "SELECT body FROM coordination_intents WHERE operation_id=?", id).Scan(&previous)
		if err == nil {
			if string(previous) != string(body) {
				return errors.New("A different coordination decision was already saved")
			}
			return nil
		}
		if !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		_, err = tx.ExecContext(ctx, "INSERT INTO coordination_intents(operation_id,body) VALUES(?,?)", id, body)
		return err
	})
}
