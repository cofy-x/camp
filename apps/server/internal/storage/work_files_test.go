package storage

import (
	"context"
	"fmt"
	"testing"

	"github.com/cofy-x/camp/apps/server/internal/orchestration"
)

type workFileTree struct {
	paths  []string
	onRead func()
}

func (tree workFileTree) ResourceFiles(_ context.Context, _ string, commit string) ([]string, string, error) {
	if tree.onRead != nil {
		tree.onRead()
	}
	return tree.paths, commit, nil
}

func TestWorkFileAdmissionRechecksStateAndReceipts(t *testing.T) {
	s, admin, member, room, _, _ := taskFixture(t)
	w := createTestWork(t, s, member, room)
	r, err := s.GetResource(member, room.ResourceID)
	if err != nil {
		t.Fatal(err)
	}
	in := orchestration.AttachWorkFileInput{RequestID: newID(), Revision: w.Revision, File: orchestration.WorkFileVersion{ResourceID: r.ID, Commit: r.CurrentCommit, Path: "release.md"}}
	tree := workFileTree{paths: []string{in.File.Path}, onRead: func() {
		cancelled, err := s.CancelWorkItemRequest(member, in.RequestID)
		if err != nil || !cancelled {
			t.Fatal(cancelled, err)
		}
	}}
	_, err = s.AttachWorkFile(member, w.ID, in, tree)
	requireCode(t, err, "request_cancelled")
	in.RequestID = newID()
	tree.onRead = func() {
		w = decideTestWork(t, s, member, w, orchestration.WorkItemOperation{Kind: "request_judgment", Question: "Ready?"})
	}
	_, err = s.AttachWorkFile(admin, w.ID, in, tree)
	requireCode(t, err, "revision_conflict")
	assertScalar(t, s, "SELECT count(*) FROM work_item_files", 0)
	if _, err = s.WorkItemRequest(admin, in.RequestID); err == nil {
		t.Fatal("rejected attachment retained a receipt")
	}
	in.Revision = w.Revision
	tree.onRead = nil
	linked, err := s.AttachWorkFile(admin, w.ID, in, tree)
	if err != nil || len(linked.ManualFiles) != 1 || linked.ManualFiles[0].AttachedByUserID != actorID(admin) || linked.Question != "Ready?" {
		t.Fatal(linked, err)
	}
	if replay, err := s.AttachWorkFile(admin, w.ID, in, nil); err != nil || replay.Revision != linked.Revision {
		t.Fatal(replay, err)
	}
	for _, query := range []string{"UPDATE work_item_files SET path='different.md'", "DELETE FROM work_item_files"} {
		if _, err = s.db.Exec(query); err == nil {
			t.Fatal("attached version was mutable")
		}
	}
}

func TestWorkFilePagesIncludeAllVersions(t *testing.T) {
	s, admin, _, room, _, _ := taskFixture(t)
	w := createTestWork(t, s, admin, room)
	r, err := s.GetResource(admin, room.ResourceID)
	if err != nil {
		t.Fatal(err)
	}
	for i := range 21 {
		file := orchestration.WorkFileVersion{ResourceID: r.ID, Commit: r.CurrentCommit, Path: fmt.Sprintf("%02d.md", i)}
		w, err = s.AttachWorkFile(admin, w.ID, orchestration.AttachWorkFileInput{RequestID: newID(), Revision: w.Revision, File: file}, workFileTree{paths: []string{file.Path}})
		if err != nil {
			t.Fatal(err)
		}
	}
	if len(w.ManualFiles) != 20 || w.ManualFiles[0].Path != "20.md" || w.ManualFiles[19].Path != "01.md" || w.ManualFilesBefore <= 0 {
		t.Fatal("unbounded or unordered files", w.WorkFilePage)
	}
	older, err := s.WorkFiles(admin, w.ID, w.ManualFilesBefore)
	if err != nil || len(older.ManualFiles) != 1 || older.ManualFiles[0].Path != "00.md" || older.ManualFilesBefore != 0 {
		t.Fatal(older, err)
	}
	desktop, err := s.DesktopOverview(admin)
	if err != nil || len(desktop.RecentResults) != 6 || desktop.RecentResults[0].Path != "20.md" || desktop.RecentResults[5].Path != "15.md" {
		t.Fatal("desktop should retain the newest six distinct versions", desktop, err)
	}
}
