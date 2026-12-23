package storage

import (
	"context"
	"database/sql"
	"errors"
	"time"

	"github.com/cofy-x/camp/apps/server/internal/orchestration"
	"github.com/cofy-x/camp/apps/server/internal/storage/internal/sqlgen"
)

func markWorkFailure(ctx context.Context, q *sqlgen.Queries, w *orchestration.WorkItem, reason, limit string) error {
	recovery := w.FailureRecovery(reason, time.Now())
	if w.PolicyID != "" && recovery.NeedsPolicySource() {
		p, err := q.GetAutomationPolicyID(ctx, w.PolicyID)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		if err == nil && p.RoomID == w.RoomID && p.OwnerUserID == w.OwnerUserID {
			recovery.SourceID = p.SourceID
		}
	}
	w.MarkRecovery(recovery, limit)
	return nil
}
