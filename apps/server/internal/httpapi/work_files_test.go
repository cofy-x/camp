package httpapi

import (
	"encoding/json"
	"net/http"
	"path/filepath"
	"strings"
	"testing"

	"github.com/cofy-x/camp/apps/server/internal/collaboration"
	"github.com/cofy-x/camp/apps/server/internal/library"
	"github.com/cofy-x/camp/apps/server/internal/orchestration"
	"github.com/cofy-x/camp/apps/server/internal/resources"
	"github.com/cofy-x/camp/apps/server/internal/storage"
)

func TestWorkFilePinsSharedBytesWithoutStartingWork(t *testing.T) {
	f := newTeamFixture(t)
	owner := storage.WithUser(t.Context(), f.admin)
	writer := storage.WithUser(t.Context(), f.member)
	files := resources.New(filepath.Join(f.directory, "resources"))
	id := strings.Repeat("c", 32)
	tree, err := files.Create(owner, id)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = f.store.CreateResource(owner, storage.Resource{ID: id, Name: "Release notes", CurrentCommit: tree.Commit}); err != nil {
		t.Fatal(err)
	}
	other := f.room.ResourceID
	f.room.ResourceID = id
	if f.room, err = f.store.UpdateRoom(owner, f.room); err != nil {
		t.Fatal(err)
	}
	if f.api.rooms, err = collaboration.New(owner, f.store, nil, f.directory); err != nil {
		t.Fatal(err)
	}

	lib := library.New(f.store, files)
	const path = "docs/release.md"
	original, err := lib.Edit(writer, id, library.Edit{RequestID: "first", ExpectedCommit: tree.Commit, Path: path, Content: "Shared draft"})
	if err != nil {
		t.Fatal(err)
	}
	commit := original.Publication.Commit
	item, err := f.store.CreateWorkItem(owner, f.room.ID, orchestration.WorkItemInput{RequestID: "create", Goal: "Record the release notes."}, orchestration.ExecutionBudget{})
	if err != nil {
		t.Fatal(err)
	}
	base := "/api/work-items/" + item.ID
	action := base + "/actions/attach_file"
	input := orchestration.AttachWorkFileInput{RequestID: "pin", Revision: item.Revision, File: orchestration.WorkFileVersion{ResourceID: id, Commit: commit, Path: path}}
	requireHTTP(t, teamRequest(t, f, nil, "POST", action, input), http.StatusUnauthorized)
	requireHTTP(t, teamRequest(t, f, f.memberCookie, "POST", action, input), http.StatusForbidden)
	upload, err := f.store.RegisterRoomUpload(owner, f.room.ID, "source", strings.Repeat("b", 32), strings.Repeat("b", 40), "original.md", 3, strings.Repeat("d", 64))
	if err != nil {
		t.Fatal(err)
	}
	private := map[string]any{"resourceId": id, "path": "private.md", "baseCommit": commit, "content": "Private notes"}
	requireHTTP(t, teamRequest(t, f, f.adminCookie, "PUT", "/api/me/drafts/document", map[string]any{"key": id + ":private.md", "value": private, "revision": 0}), 200)
	for _, file := range []orchestration.WorkFileVersion{
		{ResourceID: other, Commit: strings.Repeat("a", 40), Path: path},
		{ResourceID: upload.Reference.ResourceID, Commit: upload.Reference.Commit, Path: upload.Reference.Path},
		{ResourceID: id, Commit: commit, Path: "private.md"},
		{ResourceID: id, Commit: commit, Path: "../release.md"},
		{ResourceID: id, Commit: "HEAD", Path: path},
	} {
		invalid := input
		invalid.File = file
		requireHTTP(t, teamRequest(t, f, f.adminCookie, "POST", action, invalid), 400)
	}
	saved := teamRequest(t, f, f.adminCookie, "POST", action, input)
	requireHTTP(t, saved, 200)
	var result struct{ Item orchestration.WorkItem }
	if err = json.Unmarshal(saved.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	w := result.Item
	if w.Revision != item.Revision+1 || w.Status != "open" || w.Result != nil || w.Execution != nil || len(w.Tasks)+len(w.Actions)+len(w.Evidence) != 0 || w.Usage != item.Usage || w.Decisions[0].Kind != "attach_file" || len(w.ManualFiles) != 1 {
		t.Fatal("attachment changed work state or invented a task", saved.Body.String())
	}
	link := w.ManualFiles[0]
	if link.WorkFileVersion != input.File || link.AttachedByUserID != f.admin.ID || link.AttachedByName != f.admin.Name || link.CreatedAt == "" {
		t.Fatalf("wrong linked version: %+v", link)
	}
	if strings.Contains(saved.Body.String(), "Private notes") || strings.Contains(saved.Body.String(), "Shared draft") {
		t.Fatal("work detail must contain only file metadata")
	}
	changed := input
	changed.File.Path = "other.md"
	requireHTTP(t, teamRequest(t, f, f.adminCookie, "POST", action, changed), 409)
	changed = input
	changed.RequestID = "again"
	requireHTTP(t, teamRequest(t, f, f.adminCookie, "POST", action, changed), 409)
	changed.Revision = w.Revision
	requireHTTP(t, teamRequest(t, f, f.adminCookie, "POST", action, changed), 200)
	// A second identity cannot append the same version twice or consume a revision.
	if _, err = lib.Edit(writer, id, library.Edit{RequestID: "later", ExpectedCommit: commit, Path: path, Content: "New version"}); err != nil {
		t.Fatal(err)
	}
	changed.RequestID = "stale"
	requireHTTP(t, teamRequest(t, f, f.adminCookie, "POST", action, changed), 409)
	requireHTTP(t, teamRequest(t, f, f.adminCookie, "POST", base+"/actions/complete", map[string]any{"requestId": "close", "revision": w.Revision}), 200)
	requireHTTP(t, teamRequest(t, f, f.memberCookie, "GET", "/api/work-item-requests/pin", nil), 404)
	for _, replay := range []string{
		teamRequest(t, f, f.adminCookie, "GET", "/api/work-item-requests/pin", nil).Body.String(),
		teamRequest(t, f, f.adminCookie, "POST", action, input).Body.String(),
	} {
		if replay != saved.Body.String() {
			t.Fatal("replay changed the frozen receipt", replay)
		}
	}
	detail := teamRequest(t, f, f.memberCookie, "GET", base+"?view=current", nil)
	requireHTTP(t, detail, 200)
	var complete struct{ Item orchestration.WorkItem }
	if err = json.Unmarshal(detail.Body.Bytes(), &complete); err != nil || complete.Item.Status != "completed" || len(complete.Item.ManualFiles) != 1 || complete.Item.ManualFiles[0] != link || complete.Item.Result != nil {
		t.Fatal("completion lost the independently attached file", detail.Body.String(), err)
	}
	changed.Revision = complete.Item.Revision
	requireHTTP(t, teamRequest(t, f, f.adminCookie, "POST", action, changed), 409)
	download := teamRequest(t, f, f.memberCookie, "GET", "/api/resources/"+id+"/file?path="+path+"&commit="+link.Commit, nil)
	requireHTTP(t, download, 200)
	if download.Body.String() != "Shared draft" {
		t.Fatal("wrong file version")
	}
	// The desktop must retain the attachment after completion and a later
	// publication, without substituting that edit or the person's private draft.
	overview := teamRequest(t, f, f.adminCookie, "GET", "/api/desktop/overview", nil)
	requireHTTP(t, overview, 200)
	var desktop storage.DesktopOverview
	if err := json.Unmarshal(overview.Body.Bytes(), &desktop); err != nil || len(desktop.RecentResults) != 1 {
		t.Fatal(overview.Body.String(), err)
	}
	file := desktop.RecentResults[0]
	if file.WorkFileVersion == nil || *file.WorkFileVersion != link.WorkFileVersion || file.WorkItemID != item.ID || file.RoomID != f.room.ID ||
		file.Source != "attachment" || file.CreatedAt != link.CreatedAt || file.Goal != item.Goal {
		t.Fatal("incorrect desktop file", file)
	}
}

func TestDesktopOverviewHTTPCurrentMemberOnly(t *testing.T) {
	f := newTeamFixture(t)
	const path = "/api/desktop/overview"
	requireHTTP(t, teamRequest(t, f, nil, "GET", path, nil), http.StatusUnauthorized)
	requireHTTP(t, teamRequest(t, f, f.memberCookie, "GET", path+"?scope=team", nil), http.StatusBadRequest)
	response := teamRequest(t, f, f.memberCookie, "GET", path, nil)
	requireHTTP(t, response, 200)
	var overview storage.DesktopOverview
	if err := json.Unmarshal(response.Body.Bytes(), &overview); err != nil || overview.RunningCount != 0 ||
		overview.Running == nil || overview.RecentResults == nil || len(overview.Running)+len(overview.RecentResults) != 0 {
		t.Fatal("expected empty lists and a zero count", response.Body.String(), err)
	}
	disabled := false
	if _, err := f.store.UpdateUserAccess(storage.WithUser(t.Context(), f.admin), f.member.ID, nil, &disabled); err != nil {
		t.Fatal(err)
	}
	requireHTTP(t, teamRequest(t, f, f.memberCookie, "GET", path, nil), http.StatusUnauthorized)
}
