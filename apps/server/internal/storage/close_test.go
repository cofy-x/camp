package storage

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"path/filepath"
	"runtime"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"modernc.org/sqlite"
)

type heldReplacement struct {
	driver.Connector
	opens   atomic.Int32
	started chan struct{}
	resume  chan struct{}
	openErr error
}

func (c *heldReplacement) Connect(ctx context.Context) (driver.Conn, error) {
	if c.opens.Add(1) == 2 {
		close(c.started)
		<-c.resume
		if c.openErr != nil {
			return nil, c.openErr
		}
	}
	return c.Connector.Connect(ctx)
}

func TestDrainAndCloseWaitsForAbandonedSQLiteOpen(t *testing.T) {
	for _, test := range []struct {
		name    string
		openErr error
	}{{"opened", nil}, {"open failed", errors.New("replacement open failed")}} {
		t.Run(test.name, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
			defer cancel()
			sqliteConnector, err := sqlite.NewConnector(databaseDSN(filepath.Join(t.TempDir(), "desktop.sqlite")))
			if err != nil {
				t.Fatal(err)
			}
			connector := &heldReplacement{Connector: sqliteConnector, started: make(chan struct{}), resume: make(chan struct{}), openErr: test.openErr}
			release := sync.OnceFunc(func() { close(connector.resume) })
			defer release()
			store := &Store{db: sql.OpenDB(connector)}
			store.db.SetMaxOpenConns(1)
			defer store.Close()
			first, err := store.db.Conn(ctx)
			if err != nil {
				t.Fatal(err)
			}
			defer first.Close()

			// Discard the single connection while another request is queued, then
			// abandon that request after database/sql starts its replacement opener.
			request, abandon := context.WithCancel(ctx)
			defer abandon()
			waiter := make(chan error, 1)
			go func() { waiter <- store.Ping(request) }()
			for store.db.Stats().WaitCount == 0 {
				if err := ctx.Err(); err != nil {
					t.Fatal(err)
				}
				runtime.Gosched()
			}
			if err := first.Raw(func(any) error { return driver.ErrBadConn }); !errors.Is(err, driver.ErrBadConn) {
				t.Fatal(err)
			}
			select {
			case <-connector.started:
			case <-ctx.Done():
				t.Fatal(ctx.Err())
			}
			abandon()
			select {
			case err := <-waiter:
				if !errors.Is(err, context.Canceled) {
					t.Fatal(err)
				}
			case <-ctx.Done():
				t.Fatal("abandoned waiter did not exit", ctx.Err())
			}

			closed := make(chan error, 1)
			go func() { closed <- store.DrainAndClose() }()
			for store.db.Stats().WaitCount == 1 {
				select {
				case err := <-closed:
					t.Fatalf("shutdown returned while SQLite was still opening: %v", err)
				case <-ctx.Done():
					t.Fatal(ctx.Err())
				default:
					runtime.Gosched()
				}
			}
			release()
			select {
			case err := <-closed:
				if !errors.Is(err, test.openErr) {
					t.Fatal(err)
				}
			case <-ctx.Done():
				t.Fatal("shutdown did not finish after releasing the opener", ctx.Err())
			}
			if err := store.Ping(ctx); err == nil {
				t.Fatal("closed store accepted new work")
			}
			if err := store.Close(); err != nil {
				t.Fatal("repeat close", err)
			}
		})
	}
}
