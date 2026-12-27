// Package storage owns Camp's durable business records and SQLite transactions.
package storage

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net/url"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/cofy-x/camp/apps/server/internal/diskspace"
	"github.com/cofy-x/camp/apps/server/internal/storage/internal/sqlgen"
	"github.com/gofrs/flock"
	_ "modernc.org/sqlite"
)

type Store struct {
	spaceHeld     func() bool
	db            *sql.DB
	eventsMu      sync.Mutex
	eventsChanged chan struct{}
}

func Open(filename string) (*Store, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	return OpenContext(ctx, filename)
}

// OpenContext configures and migrates the database before making it available.
// The lock file remains in place so openers always lock the same inode.
func OpenContext(ctx context.Context, filename string) (result *Store, err error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if filename == "" {
		return nil, errors.New("database filename must not be empty")
	}
	if filename != ":memory:" {
		filename, err = filepath.Abs(filename)
		if err != nil {
			return nil, fmt.Errorf("resolve database filename: %w", err)
		}
		if resolved, resolveErr := filepath.EvalSymlinks(filename); resolveErr == nil {
			filename = resolved
		} else if dir, resolveErr := filepath.EvalSymlinks(filepath.Dir(filename)); resolveErr == nil {
			filename = filepath.Join(dir, filepath.Base(filename))
		}
		lock := flock.New(filename + ".migrate.lock")
		defer func() {
			if unlockErr := lock.Close(); unlockErr != nil {
				if result != nil {
					unlockErr = errors.Join(unlockErr, result.Close())
					result = nil
				}
				err = errors.Join(err, unlockErr)
			}
		}()
		locked, lockErr := lock.TryLockContext(ctx, 25*time.Millisecond)
		if lockErr != nil {
			return nil, fmt.Errorf("lock database initialization: %w", lockErr)
		}
		if !locked {
			return nil, errors.New("database initialization lock was not acquired")
		}
	}
	db, err := sql.Open("sqlite", databaseDSN(filename))
	if err != nil {
		return nil, err
	}
	// Serializing this local application's operations is intentional. BEGIN
	// IMMEDIATE also serializes write transactions across application instances.
	db.SetMaxOpenConns(1)
	s := &Store{db: db}
	if filename != ":memory:" {
		directory := filepath.Dir(filename)
		s.spaceHeld = func() bool { return diskspace.Held(directory) }
	}
	if err = db.PingContext(ctx); err != nil {
		db.Close()
		return nil, fmt.Errorf("configure database: %w", err)
	}
	if err = s.migrate(ctx); err != nil {
		db.Close()
		return nil, err
	}
	return s, nil
}

func databaseDSN(filename string) string {
	// A short SQLite busy wait keeps context cancellation responsive. Write
	// transactions retry lock acquisition within the context and a 5 s ceiling.
	params := url.Values{"_pragma": {"busy_timeout(100)", "foreign_keys(1)", "journal_mode(WAL)", "synchronous(FULL)"}, "_txlock": {"immediate"}}
	if filename == ":memory:" {
		return filename + "?" + params.Encode()
	}
	name := filepath.ToSlash(filename)
	if !strings.HasPrefix(name, "/") {
		name = "/" + name
	}
	return (&url.URL{Scheme: "file", Path: name, RawQuery: params.Encode()}).String()
}

func (s *Store) Close() error { return s.db.Close() }

// DrainAndClose shuts down a Server-owned Store after its callers have exited.
// A cancelled waiter can leave database/sql opening a replacement connection.
// Acquiring the pool's single slot waits for that open or rollback. Holding it
// while closing the pool prevents another open before the data lock is released.
func (s *Store) DrainAndClose() error {
	if s.db.Stats().OpenConnections == 0 {
		return s.Close()
	}
	conn, err := s.db.Conn(context.Background())
	if err != nil {
		return errors.Join(err, s.Close())
	}
	return errors.Join(s.Close(), conn.Close())
}

func (s *Store) Ping(ctx context.Context) error { return s.db.PingContext(ctx) }

func (s *Store) transaction(ctx context.Context, fn func(*sql.Tx) error) error {
	return s.withTransaction(ctx, nil, fn)
}

func (s *Store) readTransaction(ctx context.Context, fn func(*sql.Tx) error) error {
	return s.withTransaction(ctx, &sql.TxOptions{ReadOnly: true}, fn)
}

func (s *Store) withTransaction(ctx context.Context, opts *sql.TxOptions, fn func(*sql.Tx) error) error {
	deadline := time.Now().Add(5 * time.Second)
	var tx *sql.Tx
	var err error
	for {
		tx, err = s.db.BeginTx(ctx, opts)
		if err == nil || !sqliteBusy(err) || time.Now().After(deadline) {
			break
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(10 * time.Millisecond):
		}
	}
	if err != nil {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		return err
	}
	defer tx.Rollback()
	if err = fn(tx); err == nil {
		err = tx.Commit()
	}
	if err != nil {
		// database/sql can roll back a cancelled transaction before this
		// goroutine tries its next operation or commit.
		if errors.Is(err, sql.ErrTxDone) && ctx.Err() != nil {
			return ctx.Err()
		}
		return err
	}
	if opts == nil || !opts.ReadOnly {
		s.notifyCommitted()
	}
	return nil
}

// WorkspaceEventsChanged is a process-local wakeup, never an event source.
// Capture it before reading the durable log so a concurrent commit cannot be
// missed between the read and the subscription's wait.
func (s *Store) WorkspaceEventsChanged() <-chan struct{} {
	s.eventsMu.Lock()
	defer s.eventsMu.Unlock()
	if s.eventsChanged == nil {
		s.eventsChanged = make(chan struct{})
	}
	return s.eventsChanged
}

func (s *Store) notifyCommitted() {
	s.eventsMu.Lock()
	defer s.eventsMu.Unlock()
	if s.eventsChanged != nil {
		close(s.eventsChanged)
		s.eventsChanged = make(chan struct{})
	}
}

func sqliteBusy(err error) bool {
	var coded interface{ Code() int }
	return errors.As(err, &coded) && coded.Code()&0xff == 5
}

func (s *Store) queries() *sqlgen.Queries { return sqlgen.New(s.db) }
