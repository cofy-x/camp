package storage

import (
	"context"
	"database/sql"
	"errors"
	"time"

	"github.com/cofy-x/camp/apps/server/internal/storage/internal/sqlgen"
)

type ResourceLease struct {
	ResourceID string `json:"resourceId"`
	Owner      string `json:"owner"`
	Fence      int64  `json:"fence"`
	ExpiresAt  string `json:"expiresAt"`
}

func resourceLeaseRow(r sqlgen.ResourceWriterLease) ResourceLease {
	return ResourceLease{ResourceID: r.ResourceID, Owner: r.Owner, Fence: r.Fence, ExpiresAt: r.ExpiresAt}
}
func acquireResourceLease(ctx context.Context, q *sqlgen.Queries, resource, owner string, expires time.Time) (ResourceLease, error) {
	if !validText(owner, 240, false) || !expires.After(time.Now()) {
		return ResourceLease{}, problem("invalid_lease", "A writer identity and future expiry are required.")
	}
	if err := requireWorkingResource(ctx, q, resource); err != nil {
		return ResourceLease{}, err
	}
	old, err := q.GetResourceLease(ctx, resource)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return ResourceLease{}, err
	}
	if err == nil && old.Owner != "" && !remoteExpired(old.ExpiresAt) {
		if old.Owner == owner {
			return resourceLeaseRow(old), nil
		}
		return ResourceLease{}, problem("resource_busy", "The shared files have an active writer.")
	}
	lease := ResourceLease{ResourceID: resource, Owner: owner, Fence: old.Fence + 1, ExpiresAt: remoteStamp(expires)}
	err = q.SetResourceLease(ctx, sqlgen.SetResourceLeaseParams{ResourceID: resource, Owner: owner, Fence: lease.Fence, ExpiresAt: lease.ExpiresAt})
	return lease, err
}

// AcquirePublicationLease fences one human file save against Run, task and other human writers.
func (s *Store) AcquirePublicationLease(ctx context.Context, resource string) (out ResourceLease, err error) {
	owner, expires := "human:"+newID(), time.Now().Add(time.Minute)
	err = s.transaction(ctx, func(tx *sql.Tx) error {
		var err error
		out, err = acquireResourceLease(ctx, sqlgen.New(tx), resource, owner, expires)
		return err
	})
	return
}
func (s *Store) GetResourceLease(ctx context.Context, resource string) (ResourceLease, error) {
	r, err := s.queries().GetResourceLease(ctx, resource)
	return resourceLeaseRow(r), missing(err, "The writer lease")
}
func (s *Store) ReleaseResourceLease(ctx context.Context, lease ResourceLease) error {
	_, err := s.queries().ReleaseResourceLease(ctx, sqlgen.ReleaseResourceLeaseParams{ResourceID: lease.ResourceID, Owner: lease.Owner, Fence: lease.Fence})
	return err
}
func validateResourceLease(ctx context.Context, q *sqlgen.Queries, lease ResourceLease) error {
	current, err := q.GetResourceLease(ctx, lease.ResourceID)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	if err != nil || current.Owner != lease.Owner || current.Fence != lease.Fence || remoteExpired(current.ExpiresAt) {
		return problem("stale_lease", "The writer lease is no longer current.")
	}
	return nil
}
