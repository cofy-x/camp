package collaboration

import (
	"archive/zip"
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/cofy-x/camp/apps/server/internal/orchestration"
	"github.com/cofy-x/camp/apps/server/internal/remoteruns"
	"github.com/cofy-x/camp/apps/server/internal/resources"
	"github.com/cofy-x/camp/apps/server/internal/storage"
	"github.com/cofy-x/camp/apps/server/internal/storage/storagetest"
)

func TestDefaultRoomAndFailedCreationDoNotLeaveResources(t *testing.T) {
	ctx := context.Background()
	dir := t.TempDir()
	store, err := storage.Open(filepath.Join(dir, "desktop.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	manager, err := remoteruns.New(ctx, store, remoteruns.Config{DataDir: dir}, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer manager.Shutdown(ctx)
	service, err := New(ctx, store, manager, dir)
	if err != nil {
		t.Fatal(err)
	}
	rooms, err := store.ListRooms(ctx)
	if err != nil || len(rooms) != 1 || rooms[0].Name != "general" || rooms[0].DefaultAgentID == "" {
		t.Fatalf("seed: %+v %v", rooms, err)
	}
	if _, err := service.CreateRoom(ctx, storage.RoomCreateInput{Name: "Invalid\nRoom"}); err == nil {
		t.Fatal("Invalid room accepted")
	}
	files, err := os.ReadDir(filepath.Join(dir, "resources"))
	if err != nil || len(files) != 1 {
		t.Fatalf("Failed creation left resources: %v %v", files, err)
	}
	result, err := service.Send(ctx, rooms[0].ID, storage.SendMessageInput{RequestID: "note", Content: "A useful note", PostOnly: true})
	if err != nil || len(result.Runs) != 0 {
		t.Fatalf("Post-only unavailable without credentials: %+v %v", result, err)
	}
	if _, err := New(ctx, store, manager, dir); err != nil {
		t.Fatal(err)
	}
	agents, _ := store.ListAgents(ctx)
	if len(agents) != 1 {
		t.Fatal("Restart duplicated default agent")
	}
}

// Hold publication until both initializers have provisioned their own empty Resource.
func TestConcurrentDefaultRoomKeepsOnlyTheCommittedResource(t *testing.T) {
	ctx := t.Context()
	dir := t.TempDir()
	filename := filepath.Join(dir, "desktop.sqlite")
	var stores []*storage.Store
	for range 2 {
		store, err := storage.Open(filename)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { store.Close() })
		stores = append(stores, store)
	}
	db, err := sql.Open("sqlite", filename+"?_txlock=immediate")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	gate, err := db.BeginTx(ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer gate.Rollback()
	done := make(chan error, len(stores))
	for _, store := range stores {
		go func() { _, err := New(ctx, store, nil, dir); done <- err }()
	}
	resourcesDir := filepath.Join(dir, "resources")
	var candidates []os.DirEntry
	for deadline := time.Now().Add(4 * time.Second); time.Now().Before(deadline); {
		candidates, err = os.ReadDir(resourcesDir)
		if err != nil && !os.IsNotExist(err) {
			break
		}
		if len(candidates) == len(stores) {
			break
		}
		time.Sleep(5 * time.Millisecond)
	}
	if err := gate.Rollback(); err != nil {
		t.Fatal(err)
	}
	for range stores {
		if err := <-done; err != nil {
			t.Error(err)
		}
	}
	if len(candidates) != len(stores) {
		t.Fatalf("expected both candidates before publication, got %d: %v", len(candidates), err)
	}
	rooms, err := stores[0].ListRooms(ctx)
	if err != nil || len(rooms) != 1 {
		t.Fatalf("rooms: %+v %v", rooms, err)
	}
	entries, err := os.ReadDir(resourcesDir)
	if err != nil || len(entries) != 1 || entries[0].Name() != rooms[0].ResourceID {
		t.Fatalf("only the committed Room's files should remain, found %v: %v", entries, err)
	}
}

func TestEnvironmentNormalizationAndCommandValidation(t *testing.T) {
	for _, value := range []string{"", "null", "{}", "{ }", "\n{}\n"} {
		got, profile, err := normalizedEnvironment(json.RawMessage(value))
		if err != nil || string(got) != "{}" || profile.Kind != "" {
			t.Fatalf("%q: %s %v", value, got, err)
		}
	}
	for _, value := range []string{`[]`, `{"kind":"command","checks":[{"name":"test","arguments":[]}]}`, `{"kind":"command","checks":[{"name":"test","arguments":["python3"],"directory":"../escape"}]}`} {
		if _, _, err := normalizedEnvironment(json.RawMessage(value)); err == nil {
			t.Fatalf("Invalid environment accepted: %s", value)
		}
	}
	if _, _, err := normalizedEnvironment(json.RawMessage(`{"kind":"command","checks":[{"name":"test","arguments":["python3","-m","unittest"]}]}`)); err != nil {
		t.Fatal(err)
	}
}

func TestPinnedFileReadsRetainReviewedVersionAfterPublication(t *testing.T) {
	ctx := context.Background()
	dir := t.TempDir()
	store, err := storage.Open(filepath.Join(dir, "desktop.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	service := &Service{store: store, files: resources.New(filepath.Join(dir, "resources"))}
	source := t.TempDir()
	if err := os.WriteFile(filepath.Join(source, "brief.md"), []byte("Version originally reviewed."), 0600); err != nil {
		t.Fatal(err)
	}
	resource, err := service.ImportResource(ctx, "Research", source, nil)
	if err != nil {
		t.Fatal(err)
	}
	room, err := store.SeedRoom(ctx, resource)
	if err != nil {
		t.Fatal(err)
	}
	files, listingCommit, err := service.ResourceFiles(ctx, resource.ID, "")
	if err != nil || len(files) != 1 || listingCommit != resource.CurrentCommit {
		t.Fatalf("listing %#v %s %v", files, listingCommit, err)
	}
	storagetest.SetTeamRunner(t, store)
	turn, err := store.SendMessage(ctx, room.ID, storage.SendMessageInput{RequestID: "work", Content: "@assistant Revise brief."}, storage.RoomExecution{Budget: orchestration.ExecutionBudget{MaxTokens: 100, MaxSteps: 1, TimeoutSeconds: 10}, AllowFixture: true})
	if err != nil {
		t.Fatal(err)
	}
	run, attempt := storagetest.StartAttempt(t, store, turn.Runs[0])
	working := filepath.Join(dir, "working")
	if err := service.files.Prepare(ctx, resource.ID, listingCommit, working); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(working, "project", "brief.md"), []byte("New shared version."), 0600); err != nil {
		t.Fatal(err)
	}
	run.ResultCommit, run.Files, err = service.files.Capture(ctx, resource.ID, listingCommit, working)
	if err != nil {
		t.Fatal(err)
	}
	run.Status = "succeeded"
	if _, err := store.FinishRemoteRun(ctx, attempt.ID, run.RunnerID, "completion", strings.Repeat("d", 64), run, "Revised brief.", false, true); err != nil {
		t.Fatal(err)
	}
	for commit, want := range map[string]string{listingCommit: "Version originally reviewed.", "": "New shared version."} {
		content, err := service.ResourceFile(ctx, resource.ID, "brief.md", commit)
		if err != nil || string(content) != want {
			t.Fatalf("read %s: %q %v", commit, content, err)
		}
	}
	archive, err := service.ResourceArchive(ctx, resource.ID, listingCommit)
	if err != nil {
		t.Fatal(err)
	}
	zipReader, err := zip.NewReader(bytes.NewReader(archive), int64(len(archive)))
	if err != nil || len(zipReader.File) != 1 || zipReader.File[0].Name != "brief.md" {
		t.Fatal("Pinned archive lost its file", err)
	}
	reader, err := zipReader.File[0].Open()
	if err != nil {
		t.Fatal(err)
	}
	var originalArchive bytes.Buffer
	_, readErr := originalArchive.ReadFrom(reader)
	_ = reader.Close()
	if readErr != nil || originalArchive.String() != "Version originally reviewed." {
		t.Fatal("Pinned archive followed a newer shared version", readErr)
	}
	if err := os.WriteFile(filepath.Join(working, "project", "brief.md"), []byte("Unregistered Git object."), 0600); err != nil {
		t.Fatal(err)
	}
	unregistered, _, err := service.files.Capture(ctx, resource.ID, run.ResultCommit, working)
	if err != nil {
		t.Fatal(err)
	}
	for _, commit := range []string{"HEAD", strings.Repeat("d", 40), unregistered} {
		if _, err := service.ResourceFile(ctx, resource.ID, "brief.md", commit); err == nil {
			t.Fatalf("unretained revision accepted: %s", commit)
		}
		if _, _, err := service.ResourceFiles(ctx, resource.ID, commit); err == nil {
			t.Fatalf("unretained revision listed: %s", commit)
		}
		if _, err := service.ResourceArchive(ctx, resource.ID, commit); err == nil {
			t.Fatalf("unretained revision archived: %s", commit)
		}
	}
	if _, err := service.ResourceArchive(ctx, resource.ID, ""); err == nil {
		t.Fatal("Archive without an exact revision was accepted")
	}
	original, err := os.ReadFile(filepath.Join(source, "brief.md"))
	if err != nil || string(original) != "Version originally reviewed." {
		t.Fatalf("import source changed: %q %v", original, err)
	}
}
