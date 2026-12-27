package storage

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/cofy-x/camp/apps/server/internal/orchestration"
	"github.com/cofy-x/camp/apps/server/internal/runfiles"
)

func TestDesktopOverviewRanksLiveTasksAcrossAllWork(t *testing.T) {
	s, actor, other, room, writer, reviewer := taskFixture(t)
	launch := orchestration.WorkItemOperation{Kind: "execute", ParticipantAgentIDs: []string{writer.ID}, FirstAgentID: writer.ID}
	start := func() orchestration.WorkItem {
		return decideTestWork(t, s, actor, createTestWork(t, s, actor, room), launch)
	}
	waiting := start()
	task, err := s.GetTask(actor, waiting.ActiveTaskID)
	if err != nil {
		t.Fatal(err)
	}
	finishTaskTestRound(t, s, task, strings.Repeat("b", 40), orchestration.CoordinationIntent{CallID: newID(), Kind: "ask_person", Question: "Which scope?", ArtifactPaths: []string{"checkpoint.md"}})

	first, err := s.CreateWorkItem(actor, room.ID, orchestration.WorkItemInput{RequestID: newID(), Goal: strings.Repeat("文", 160) + "HIDDEN_TAIL"}, orchestration.ExecutionBudget{})
	if err != nil {
		t.Fatal(err)
	}
	first = decideTestWork(t, s, actor, first, launch)
	var latest orchestration.WorkItem
	for range 7 {
		latest = start()
	}
	for range 21 {
		createTestWork(t, s, actor, room)
	}
	otherWork := decideTestWork(t, s, other, createTestWork(t, s, other, room), orchestration.WorkItemOperation{Kind: "execute", ParticipantAgentIDs: []string{reviewer.ID}, FirstAgentID: reviewer.ID})
	run, err := s.GetRun(actor, first.Execution.ActiveRunID)
	if err != nil {
		t.Fatal(err)
	}
	prepareTestAttempt(t, s, run)

	cursor, err := s.queries().WorkspaceEventCursor(actor)
	if err != nil {
		t.Fatal(err)
	}
	overview, err := s.DesktopOverview(actor)
	if err != nil {
		t.Fatal(err)
	}
	if overview.RunningCount != 8 || len(overview.Running) != 6 || len(overview.RecentResults) != 0 {
		t.Fatalf("execution count or private checkpoint: %+v", overview)
	}
	current := overview.Running[0]
	if current.ID != first.ID || current.AgentName != writer.Name || current.Status != "running" ||
		current.Goal != strings.Repeat("文", 160) || current.RoomID != room.ID || current.RoomName != room.Name ||
		overview.Running[1].ID != latest.ID || overview.Running[1].Status != "queued" {
		t.Fatalf("latest task activity: %+v", overview)
	}
	member, err := s.DesktopOverview(other)
	if err != nil || member.RunningCount != 1 || len(member.Running) != 1 || member.Running[0].ID != otherWork.ID {
		t.Fatal(member, err)
	}
	if after, err := s.queries().WorkspaceEventCursor(actor); err != nil || after != cursor {
		t.Fatal("overview emitted an event", after, cursor, err)
	}
}

func TestDesktopOverviewReadsOnlyPublishedFileMetadata(t *testing.T) {
	s, actor, other, room, writer, _ := taskFixture(t)
	w := decideTestWork(t, s, actor, createTestWork(t, s, actor, room), orchestration.WorkItemOperation{Kind: "execute", ParticipantAgentIDs: []string{writer.ID}, FirstAgentID: writer.ID})
	run, err := s.GetRun(actor, w.Execution.ActiveRunID)
	if err != nil {
		t.Fatal(err)
	}
	run, attempt := prepareTestAttempt(t, s, run)
	run.Status, run.ResultCommit, run.Output = "succeeded", strings.Repeat("b", 40), "PRIVATE_OUTPUT"
	run.Intent = &orchestration.CoordinationIntent{CallID: newID(), Kind: "finish", Summary: "Complete.", ArtifactPaths: []string{"release.md", "release.md", "verified.md"}}
	run.Files = []runfiles.File{
		{Path: "release.md", Status: "added", After: "PRIVATE_CONTENT"},
		{Path: "changed.md", Status: "modified", Before: "PRIVATE_BEFORE"},
		{Path: "removed.md", Status: "deleted", Before: "PRIVATE_REMOVED"},
	}
	_, err = s.FinishRemoteRun(ctx, attempt.ID, run.RunnerID, "finished", strings.Repeat("f", 64), run, "Complete.", true, true)
	if err != nil {
		t.Fatal(err)
	}
	before, err := s.DesktopOverview(actor)
	if err != nil || len(before.RecentResults) != 0 || len(before.Running) != 1 || before.Running[0].Status != "publishing" {
		t.Fatal("unpublished checkpoint appeared as a file", before, err)
	}
	if err = s.ReconcileTask(ctx, w.ActiveTaskID); err != nil {
		t.Fatal(err)
	}
	published, err := s.DesktopOverview(actor)
	if err != nil || len(published.RecentResults) != 2 || published.RunningCount != 0 {
		t.Fatal(published, err)
	}
	for i, path := range []string{"release.md", "changed.md"} {
		file := published.RecentResults[i]
		if file.Path != path || file.WorkItemID != w.ID || file.ResourceID != room.ResourceID || file.Commit != run.ResultCommit || file.Source != "agent" || file.CreatedAt == "" {
			t.Fatalf("file %d: %+v", i, file)
		}
	}
	encoded, err := json.Marshal(published)
	if err != nil || strings.Contains(string(encoded), "PRIVATE_") {
		t.Fatal("run contents escaped the metadata projection", err)
	}

	// Identical versions linked to multiple matters should not crowd out earlier results.
	var newest string
	for range 7 {
		item := createTestWork(t, s, actor, room)
		newest = item.ID
		_, err = s.AttachWorkFile(actor, item.ID, orchestration.AttachWorkFileInput{
			RequestID: newID(), Revision: item.Revision, File: *published.RecentResults[1].WorkFileVersion,
		}, workFileTree{paths: []string{"changed.md"}})
		if err != nil {
			t.Fatal(err)
		}
	}
	latest, err := s.DesktopOverview(actor)
	if err != nil || len(latest.RecentResults) != 2 || latest.RecentResults[0].Source != "attachment" ||
		latest.RecentResults[0].WorkItemID != newest || *latest.RecentResults[1].WorkFileVersion != *published.RecentResults[0].WorkFileVersion {
		t.Fatal(latest, err)
	}
	member, err := s.DesktopOverview(other)
	if err != nil || len(member.RecentResults) != 0 {
		t.Fatal("files from another owner's Work appeared", member, err)
	}
}

func TestDesktopOverviewKeepsOnlyTheCurrentPublishedReport(t *testing.T) {
	s, actor, _, room, writer, reader := taskFixture(t)
	item := createTestWork(t, s, actor, room)
	start := func(agent Agent) CollaborationTask {
		item = decideTestWork(t, s, actor, item, orchestration.WorkItemOperation{Kind: "execute", ParticipantAgentIDs: []string{agent.ID}, FirstAgentID: agent.ID})
		task, err := s.GetTask(actor, item.ActiveTaskID)
		if err != nil {
			t.Fatal(err)
		}
		return task
	}
	report := strings.Repeat("文", 160)
	task := start(reader)
	finishTaskTestRound(t, s, task, "", orchestration.CoordinationIntent{CallID: newID(), Kind: "finish", Summary: report + "tail", ArtifactPaths: []string{"unchanged.md"}})
	pending, err := s.DesktopOverview(actor)
	if err != nil || len(pending.RecentResults) != 0 {
		t.Fatal("report was not published", pending, err)
	}
	if err = s.ReconcileTask(ctx, task.ID); err != nil {
		t.Fatal(err)
	}
	item, err = s.GetCurrentWorkItem(actor, item.ID)
	if err != nil || item.Result == nil || !item.Result.Published || item.Result.Summary != report+"tail" {
		t.Fatal(item.Result, err)
	}
	published, err := s.DesktopOverview(actor)
	if err != nil || len(published.RecentResults) != 1 {
		t.Fatal(published, err)
	}
	result := published.RecentResults[0]
	if result.Source != "report" || result.Summary != report || result.WorkItemID != item.ID || result.WorkFileVersion != nil || result.CreatedAt == "" {
		t.Fatal(result)
	}
	encoded, err := json.Marshal(result)
	if err != nil || strings.Contains(string(encoded), "tail") || strings.Contains(string(encoded), "resourceId") || strings.Contains(string(encoded), "commit") || strings.Contains(string(encoded), "path") {
		t.Fatal(string(encoded), err)
	}

	other := createTestWork(t, s, actor, room)
	_, err = s.AttachWorkFile(actor, other.ID, orchestration.AttachWorkFileInput{
		RequestID: newID(), Revision: other.Revision,
		File: orchestration.WorkFileVersion{ResourceID: room.ResourceID, Commit: item.Result.Commit, Path: "guide.md"},
	}, workFileTree{paths: []string{"guide.md"}})
	if err != nil {
		t.Fatal(err)
	}
	mixed, err := s.DesktopOverview(actor)
	if err != nil || len(mixed.RecentResults) != 2 || mixed.RecentResults[0].Source != "attachment" || mixed.RecentResults[1] != result {
		t.Fatal("file and report timeline", mixed, err)
	}
	// Work now displays a newer saved checkpoint. Neither the old report nor
	// the unpublished replacement is a valid desktop destination.
	next := start(writer)
	finishTaskTestRound(t, s, next, strings.Repeat("c", 40), orchestration.CoordinationIntent{CallID: newID(), Kind: "ask_person", Question: "Should we send it?"})
	replaced, err := s.DesktopOverview(actor)
	if err != nil || len(replaced.RecentResults) != 1 || replaced.RecentResults[0].WorkItemID != other.ID {
		t.Fatal("report no longer visible on Work", replaced, err)
	}
}

func TestWorkAndDesktopUseNetChangesInsteadOfAgentDeclarations(t *testing.T) {
	s, owner, _, room, writer, reader := taskFixture(t)
	w := decideTestWork(t, s, owner, createTestWork(t, s, owner, room), orchestration.WorkItemOperation{Kind: "execute", FirstAgentID: writer.ID, ParticipantAgentIDs: []string{writer.ID, reader.ID}})
	task, err := s.GetTask(owner, w.ActiveTaskID)
	if err != nil {
		t.Fatal(err)
	}
	finishTaskTestRound(t, s, task, strings.Repeat("b", 40), orchestration.CoordinationIntent{CallID: newID(), Kind: "handoff", TargetAgentID: reader.ID, Instruction: "Check the patch."})
	task, _ = s.GetTask(owner, task.ID)
	finishTaskTestRound(t, s, task, "", orchestration.CoordinationIntent{CallID: newID(), Kind: "handoff", TargetAgentID: writer.ID, Instruction: "Publish."})
	task, _ = s.GetTask(owner, task.ID)
	run, err := s.GetRun(owner, task.ActiveRunID)
	if err != nil {
		t.Fatal(err)
	}
	run, attempt := prepareTestAttempt(t, s, run)
	if run.TaskBaseCommit != task.BaseSharedCommit || run.TaskBaseCommit == run.BaselineCommit {
		t.Fatal("lost the initial tree at handoff")
	}
	run.Status, run.ResultCommit = "succeeded", strings.Repeat("c", 40)
	run.Intent = &orchestration.CoordinationIntent{CallID: newID(), Kind: "finish", Summary: "Checked.", ArtifactPaths: []string{"README.md", "receipt.js"}}
	run.TaskChanges = &[]runfiles.Change{{Path: "receipt.js", Status: "modified"}, {Path: "receipt.test.js", Status: "added"}}
	if _, err = s.FinishRemoteRun(ctx, attempt.ID, run.RunnerID, newID(), strings.Repeat("f", 64), run, "Checked.", true, true); err != nil {
		t.Fatal(err)
	}
	if err = s.ReconcileTask(ctx, task.ID); err != nil {
		t.Fatal(err)
	}
	work, err := s.GetCurrentWorkItem(owner, w.ID)
	if err != nil || work.Result == nil || len(work.Result.Files) != 3 || work.Result.Files[0].Status != "modified" || work.Result.Files[1].Status != "added" || work.Result.Files[2].Status != "saved" {
		t.Fatal(work.Result, err)
	}
	d, err := s.DesktopOverview(owner)
	if err != nil || len(d.RecentResults) != 2 || d.RecentResults[0].Path != "receipt.js" || d.RecentResults[1].Path != "receipt.test.js" {
		t.Fatal(d, err)
	}
}
