package storage

import (
	"context"
	"database/sql"
	"math"
	"slices"

	"github.com/cofy-x/camp/apps/server/internal/orchestration"
	"github.com/cofy-x/camp/apps/server/internal/storage/internal/sqlgen"
)

type workFileReader interface {
	ResourceFiles(context.Context, string, string) ([]string, string, error)
}

// AttachWorkFile checks immutable tree membership outside SQLite. Resolve a
// retained receipt before touching the tree, then repeat all live checks in
// the same transaction as the link, revision, audit decision and receipt.
func (s *Store) AttachWorkFile(ctx context.Context, id string, in orchestration.AttachWorkFileInput, reader workFileReader) (item orchestration.WorkItem, err error) {
	var replay bool
	var hash string
	file := in.File
	prepare := func(tx *sql.Tx) error {
		q := sqlgen.New(tx)
		if e := requireActor(ctx, q, false); e != nil {
			return e
		}
		var e error
		item, replay, hash, e = workReceipt(ctx, q, in.RequestID, []any{"attach_file", id, in})
		if e != nil || replay {
			return e
		}
		if item, e = getWorkItem(ctx, q, id); e != nil {
			return e
		}
		if e = workManager(ctx, q, item); e != nil {
			return e
		}
		if item.Schedule != nil {
			return problem("invalid_work_item", "End the schedule before attaching files.")
		}
		if e = item.CheckChange(in.Revision); e != nil {
			return e
		}
		if e = validateReferenceInput(ReferenceInput{Kind: "file", ResourceID: file.ResourceID, Commit: file.Commit, Path: file.Path}); e != nil {
			return e
		}
		room, e := q.GetRoom(ctx, item.RoomID)
		if e != nil {
			return missing(e, "The Room")
		}
		if room.ResourceID != file.ResourceID {
			return problem("invalid_reference", "Choose a shared file from this work item's Room.")
		}
		if e = requireWorkingResource(ctx, q, file.ResourceID); e != nil {
			return e
		}
		resource, e := q.GetResource(ctx, file.ResourceID)
		if e != nil {
			return missing(e, "The resource")
		}
		if resource.CurrentCommit != file.Commit {
			return problem("revision_conflict", "Room files changed. Choose the version to attach again.")
		}
		return nil
	}
	if err = s.readTransaction(ctx, prepare); err != nil || replay {
		return
	}
	if reader == nil {
		return item, problem("unavailable", "Room files are unavailable.")
	}
	paths, commit, err := reader.ResourceFiles(ctx, file.ResourceID, file.Commit)
	if err != nil {
		return item, err
	}
	if commit != file.Commit || !slices.Contains(paths, file.Path) {
		return item, problem("invalid_reference", "Choose a file published in this Room.")
	}
	err = s.transaction(ctx, func(tx *sql.Tx) error {
		if e := prepare(tx); e != nil || replay {
			return e
		}
		q := sqlgen.New(tx)
		n, e := q.AttachWorkFile(ctx, sqlgen.AttachWorkFileParams{WorkItemID: id, ResourceID: file.ResourceID, CommitID: file.Commit, Path: file.Path, UserID: actorID(ctx), CreatedAt: now()})
		if e != nil {
			return e
		}
		if n == 1 {
			d := orchestration.WorkDecision{Kind: "attach_file", Reason: "Attached " + file.Path + " to this work item.", ReasonSource: "system", ActorKind: "user", ActorID: actorID(ctx)}
			if e = commitWorkDecision(ctx, q, &item, d, ""); e != nil {
				return e
			}
		}
		item, e = workItemDetails(ctx, q, item)
		if e != nil {
			return e
		}
		return saveWorkReceipt(ctx, q, in.RequestID, hash, item)
	})
	return
}

func listWorkFiles(ctx context.Context, q *sqlgen.Queries, id string, before int64) (page orchestration.WorkFilePage, err error) {
	if before == 0 {
		before = math.MaxInt64
	}
	rows, err := q.ListWorkFiles(ctx, sqlgen.ListWorkFilesParams{WorkItemID: id, BeforeSeq: before})
	if err != nil {
		return page, err
	}
	if len(rows) > 20 {
		page.ManualFilesBefore = rows[19].Seq
		rows = rows[:20]
	}
	for _, v := range rows {
		page.ManualFiles = append(page.ManualFiles, orchestration.WorkFile{WorkFileVersion: orchestration.WorkFileVersion{ResourceID: v.ResourceID, Commit: v.CommitID, Path: v.Path}, AttachedByUserID: v.AttachedByUserID, AttachedByName: v.AttachedByName, CreatedAt: v.CreatedAt})
	}
	return page, nil
}

func (s *Store) WorkFiles(ctx context.Context, id string, before int64) (page orchestration.WorkFilePage, err error) {
	err = s.readTransaction(ctx, func(tx *sql.Tx) error {
		q := sqlgen.New(tx)
		if e := requireActor(ctx, q, false); e != nil {
			return e
		}
		if _, e := q.GetWorkItem(ctx, id); e != nil {
			return missing(e, "The work item")
		}
		var e error
		page, e = listWorkFiles(ctx, q, id, before)
		return e
	})
	return
}

// PreflightWorkFiles verifies ownership and exact attachment membership before
// reading immutable bytes outside the write transaction. Admission repeats
// these checks so a changed Room head cannot silently replace a reviewed one.
func (s *Store) PreflightWorkFiles(ctx context.Context, id string, in orchestration.WorkItemOperation) (refs []ReferenceInput, err error) {
	err = s.readTransaction(ctx, func(tx *sql.Tx) error {
		q := sqlgen.New(tx)
		w, e := getWorkItem(ctx, q, id)
		if e != nil {
			return e
		}
		if e = workManager(ctx, q, w); e != nil {
			return e
		}
		if e = w.CheckChange(in.Revision); e != nil {
			return e
		}
		refs, e = workExecutionFiles(ctx, q, w, in)
		return e
	})
	return
}

func workExecutionFiles(ctx context.Context, q *sqlgen.Queries, w orchestration.WorkItem, in orchestration.WorkItemOperation) ([]ReferenceInput, error) {
	if in.InputFiles == nil && in.BaselineCommit == "" {
		has, err := q.HasWorkFiles(ctx, w.ID)
		if err != nil || !has {
			return nil, err
		}
	}
	if in.InputFiles == nil || in.BaselineCommit == "" {
		return nil, problem("revision_conflict", "Review the attached versions and current Room files before starting.")
	}
	room, err := q.GetRoom(ctx, w.RoomID)
	if err != nil {
		return nil, missing(err, "The Room")
	}
	resource, err := q.GetResource(ctx, room.ResourceID)
	if err != nil {
		return nil, missing(err, "The resource")
	}
	if resource.CurrentCommit != in.BaselineCommit {
		return nil, problem("revision_conflict", "Room files changed. Review the current version and the selected inputs again.")
	}
	refs := make([]ReferenceInput, 0, len(*in.InputFiles))
	for _, file := range *in.InputFiles {
		refs = append(refs, ReferenceInput{Kind: "file", ResourceID: file.ResourceID, Commit: file.Commit, Path: file.Path})
	}
	if err = validateReferencesInput(refs); err != nil {
		return nil, err
	}
	for _, ref := range refs {
		ok, e := q.IsWorkFile(ctx, sqlgen.IsWorkFileParams{WorkItemID: w.ID, ResourceID: ref.ResourceID, CommitID: ref.Commit, Path: ref.Path})
		if e != nil {
			return nil, e
		}
		if !ok || ref.ResourceID != room.ResourceID {
			return nil, problem("invalid_reference", "Choose an attached version from this Work and Room.")
		}
	}
	return refs, nil
}
