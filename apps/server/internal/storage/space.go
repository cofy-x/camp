package storage

import (
	"context"
	"database/sql"

	"github.com/cofy-x/camp/apps/server/internal/storage/internal/sqlgen"
)

func (s *Store) serverHeld() bool { return s.spaceHeld != nil && s.spaceHeld() }

// Observe once per timer scan. Write and notify only on a transition. A hold
// neither consumes the timer nor replaces normal authorization expiry.
func (s *Store) observeSpace(ctx context.Context) error {
	held := boolInt(s.serverHeld())
	old, err := s.queries().ServerSpaceHeld(ctx)
	if err != nil || old == held {
		return err
	}
	return s.transaction(ctx, func(tx *sql.Tx) error {
		q := sqlgen.New(tx)
		n, err := q.SetServerSpaceHeld(ctx, held)
		if err != nil || n == 0 {
			return err
		}
		return event(ctx, q, "storage.updated", "", "server")
	})
}
