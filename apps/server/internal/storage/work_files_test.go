package storage

import (
	"context"
	"fmt"
	"slices"
	"strings"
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

func TestWorkStartBindsReviewedFilesAndCurrentWorkspaceSeparately(t *testing.T) {
	s, owner, _, room, writer, reviewer := taskFixture(t)
	w := createTestWork(t, s, owner, room)
	r, err := s.GetResource(owner, room.ResourceID)
	if err != nil {
		t.Fatal(err)
	}
	a := orchestration.WorkFileVersion{ResourceID: r.ID, Commit: r.CurrentCommit, Path: "January-plan.md"}
	w, err = s.AttachWorkFile(owner, w.ID, orchestration.AttachWorkFileInput{RequestID: newID(), Revision: w.Revision, File: a}, workFileTree{paths: []string{a.Path}})
	if err != nil {
		t.Fatal(err)
	}
	b := strings.Repeat("d", 40)
	_, err = publishTestVersion(t, s, owner, PublishInput{ResourceID: r.ID, ExpectedCommit: a.Commit, Commit: b, Kind: "edit", RequestID: newID(), RequestHash: strings.Repeat("e", 64)})
	if err != nil {
		t.Fatal(err)
	}
	op := orchestration.WorkItemOperation{RequestID: newID(), Revision: w.Revision, Kind: "execute", FirstAgentID: writer.ID, ParticipantAgentIDs: []string{writer.ID, reviewer.ID}}
	_, err = s.OperateWorkItem(owner, w.ID, op, roomBudget)
	requireCode(t, err, "revision_conflict")
	op.InputFiles = &[]orchestration.WorkFileVersion{a}
	op.BaselineCommit = a.Commit
	_, err = s.OperateWorkItem(owner, w.ID, op, roomBudget)
	requireCode(t, err, "revision_conflict")
	op.BaselineCommit = b
	other := a
	other.Path = "unattached.md"
	for _, files := range [][]orchestration.WorkFileVersion{{a, a}, {other}} {
		bad := op
		bad.InputFiles = &files
		_, err = s.OperateWorkItem(owner, w.ID, bad, roomBudget)
		requireCode(t, err, "invalid_reference")
	}
	assertScalar(t, s, "SELECT count(*) FROM collaboration_tasks", 0)
	started, err := s.OperateWorkItem(owner, w.ID, op, roomBudget)
	if err != nil || started.Execution == nil || started.Execution.BaselineCommit != b || !slices.Equal(started.Execution.InputFiles, *op.InputFiles) {
		t.Fatal("missing input receipt", started.Execution, err)
	}
	task, err := s.GetTask(owner, started.ActiveTaskID)
	if err != nil || task.BaseSharedCommit != b {
		t.Fatal("wrong workspace", err)
	}
	check := func(commit string) {
		t.Helper()
		run, err := s.GetRun(owner, task.ActiveRunID)
		if err != nil || run.InputCommit != commit || len(run.References) != 1 || run.References[0].Path != a.Path || run.References[0].Commit != a.Commit {
			t.Fatal("wrong execution inputs", err)
		}
	}
	check(b)
	draft := strings.Repeat("b", 40)
	finishTaskTestRound(t, s, task, draft, orchestration.CoordinationIntent{CallID: newID(), Kind: "handoff", TargetAgentID: reviewer.ID, Instruction: "Check against the attached plan."})
	task, err = s.GetTask(owner, task.ID)
	if err != nil {
		t.Fatal(err)
	}
	check(draft)
	finishTaskTestRound(t, s, task, "", orchestration.CoordinationIntent{CallID: newID(), Kind: "handoff", TargetAgentID: writer.ID, Instruction: "Finish."})
	task, err = s.GetTask(owner, task.ID)
	if err != nil {
		t.Fatal(err)
	}
	final := strings.Repeat("f", 40)
	finishTaskTestRound(t, s, task, final, orchestration.CoordinationIntent{CallID: newID(), Kind: "finish", Summary: "Ready."})
	if err = s.ReconcileTask(owner, task.ID); err != nil {
		t.Fatal(err)
	}
	replay, err := s.OperateWorkItem(owner, w.ID, op, roomBudget)
	if err != nil || replay.ActiveTaskID != started.ActiveTaskID || replay.Execution.BaselineCommit != b {
		t.Fatal("receipt changed", err)
	}
	op.InputFiles = &[]orchestration.WorkFileVersion{}
	_, err = s.OperateWorkItem(owner, w.ID, op, roomBudget)
	requireCode(t, err, "request_conflict")
	w, err = s.GetWorkItem(owner, w.ID)
	if err != nil {
		t.Fatal(err)
	}
	op.BaselineCommit = final
	op.Comment = "Revise using only the latest shared files."
	next := decideTestWork(t, s, owner, w, op)
	if next.Execution.BaselineCommit != final || len(next.Execution.InputFiles) > 0 {
		t.Fatal("old evidence silently transferred", next.Execution)
	}
}

func TestRelatedWorkFreezesReadOnlyReviewWithoutInheritingAuthorization(t *testing.T) {
	s, owner, _, room, writer, reviewer := taskFixture(t)
	source := decideTestWork(t, s, owner, createTestWork(t, s, owner, room), orchestration.WorkItemOperation{Kind: "stop"})
	in := orchestration.WorkItemInput{RequestID: newID(), Goal: "Check the published file.", RelatedWorkID: source.ID, Start: true, ReadOnly: true, MaxTurns: 1, ParticipantAgentIDs: []string{writer.ID}, Budget: orchestration.WorkBudget{MaxTasks: 1, MaxModelRequests: 8, MaxEvaluations: 1, MaxActions: 1}}
	_, err := s.CreateWorkItem(owner, room.ID, in, roomBudget)
	requireCode(t, err, "agent_unavailable")
	in.ParticipantAgentIDs = []string{reviewer.ID}
	in.RelatedWorkID = newID()
	_, err = s.CreateWorkItem(owner, room.ID, in, roomBudget)
	requireCode(t, err, "invalid_reference")
	in.RelatedWorkID = source.ID
	r, err := s.CreateWorkItem(owner, room.ID, in, roomBudget)
	if err != nil || r.ActiveTaskID == "" || r.RelatedWorkID != source.ID || r.PolicyID != "" || r.ID == source.ID {
		t.Fatal("bad related Work", err)
	}
	task, err := s.GetTask(owner, r.ActiveTaskID)
	if err != nil || task.MaxTurns != 1 || task.MaxModelRequests != 8 || len(task.Participants) != 1 || task.Participants[0].Agent.Access != "read" {
		t.Fatal("wrong review grant", err)
	}
	after, err := s.GetWorkItem(owner, source.ID)
	if err != nil || after.Revision != source.Revision || after.Status != "cancelled" {
		t.Fatal("reopened original", err)
	}
}
