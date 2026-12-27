package httpapi

import (
	"context"
	"encoding/json"
	"github.com/cofy-x/camp/apps/server/internal/orchestration"
	"github.com/cofy-x/camp/apps/server/internal/runfiles"
	"github.com/cofy-x/camp/apps/server/internal/storage"
	"github.com/cofy-x/camp/apps/server/internal/storage/storagetest"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func admittedSession(t *testing.T, f teamFixture, created *httptest.ResponseRecorder) storage.CollaborationTask {
	t.Helper()
	var result struct{ Item orchestration.WorkItem }
	if err := json.Unmarshal(created.Body.Bytes(), &result); err != nil || result.Item.ActiveTaskID == "" {
		t.Fatal(err, created.Body.String())
	}
	session, err := f.store.GetTask(context.Background(), result.Item.ActiveTaskID)
	if err != nil || session.WorkItemID == "" || session.WorkItemID != result.Item.ID {
		t.Fatal(err, session.ID)
	}
	return session
}

func TestTaskSummaryExposesOnlyCurrentCapturedRecoveryCandidate(t *testing.T) {
	f, runner := remoteTeamFixture(t)
	requireHTTP(t, teamRequest(t, f, f.adminCookie, "PATCH", "/api/runners/"+runner.ID, map[string]any{"teamShared": true}), 200)
	requireHTTP(t, teamRequest(t, f, f.adminCookie, "PATCH", "/api/execution-defaults", map[string]any{"scope": "team", "runnerId": runner.ID, "revision": 0}), 200)
	created := teamRequest(t, f, f.adminCookie, "POST", "/api/rooms/"+f.room.ID+"/work-items", map[string]any{"start": true, "requestId": "recoverable-task", "goal": "Build notes.", "participantAgentIds": []string{f.room.DefaultAgentID}, "firstAgentId": f.room.DefaultAgentID})
	requireHTTP(t, created, 200)
	var data struct {
		Task     storage.CollaborationTask `json:"task"`
		Recovery *storage.TaskRecoveryRun  `json:"recoveryRun"`
	}
	data.Task = admittedSession(t, f, created)
	ctx := context.Background()
	queued, err := f.store.GetRun(ctx, data.Task.ActiveRunID)
	if err != nil {
		t.Fatal(err)
	}
	run, attempt := storagetest.StartAttempt(t, f.store, queued)
	run.Status, run.ResultCommit = "failed", strings.Repeat("b", 40)
	run.Files = []runfiles.File{{Path: "index.html", Status: "added"}}
	if _, err = f.store.FinishRemoteRun(ctx, attempt.ID, runner.ID, "captured", strings.Repeat("c", 64), run, "Captured partial files.", false, true); err != nil {
		t.Fatal(err)
	}
	response := teamRequest(t, f, f.memberCookie, "GET", "/api/tasks/"+data.Task.ID+"?view=summary", nil)
	requireHTTP(t, response, 200)
	if err = json.Unmarshal(response.Body.Bytes(), &data); err != nil || data.Recovery == nil || data.Recovery.RunID != run.ID || data.Recovery.Commit != run.ResultCommit || data.Recovery.FileCount != 1 || data.Recovery.ReviewPath != "index.html" || data.Task.CheckpointCommit == run.ResultCommit {
		t.Fatal("summary did not distinguish partial work from the accepted task draft", response.Body.String(), err)
	}
	var fields map[string]json.RawMessage
	if err = json.Unmarshal(response.Body.Bytes(), &fields); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(fields["recoveryRun"]), "resultCommit") || strings.Contains(string(fields["recoveryRun"]), "private") {
		t.Fatal("candidate exposed private execution metadata", string(fields["recoveryRun"]))
	}
	conflict := teamRequest(t, f, f.adminCookie, "POST", "/api/tasks/"+data.Task.ID+"/continue?view=summary", map[string]any{
		"requestId": "choose-two-baselines", "revision": data.Task.Revision, "fromRunId": run.ID, "fromLatest": true,
	})
	requireHTTP(t, conflict, http.StatusConflict)
	var failure struct{ Code string }
	if err := json.Unmarshal(conflict.Body.Bytes(), &failure); err != nil || failure.Code != "invalid_task_recovery" {
		t.Fatal("the continuation must return a typed starting-files conflict", conflict.Body.String(), err)
	}
}

func TestTaskHTTPAdmissionReplayAndMemberOperations(t *testing.T) {
	f, runner := remoteTeamFixture(t)
	requireHTTP(t, teamRequest(t, f, f.adminCookie, "PATCH", "/api/runners/"+runner.ID, map[string]any{"teamShared": true}), 200)
	requireHTTP(t, teamRequest(t, f, f.adminCookie, "PATCH", "/api/execution-defaults", map[string]any{"scope": "team", "runnerId": runner.ID, "revision": 0}), 200)
	body := map[string]any{"start": true, "requestId": "task-create", "goal": "Write and verify a document.", "participantAgentIds": []string{f.room.DefaultAgentID}, "firstAgentId": f.room.DefaultAgentID}
	route := "/api/rooms/" + f.room.ID + "/work-items"
	requireHTTP(t, teamRequest(t, f, nil, "POST", route, body), http.StatusUnauthorized)
	created := teamRequest(t, f, f.memberCookie, "POST", route, body)
	requireHTTP(t, created, 200)
	var response struct {
		Task storage.CollaborationTask `json:"task"`
	}
	task := admittedSession(t, f, created)
	if task.ID == "" || task.MaxTurns != orchestration.DefaultWorkTurns || task.MaxModelRequests != orchestration.DefaultWorkRequests || len(task.Participants) != 1 {
		t.Fatal(task)
	}
	// A retry remains the same accepted request even after a route change.
	requireHTTP(t, teamRequest(t, f, f.adminCookie, "PATCH", "/api/execution-defaults", map[string]any{"scope": "team", "runnerId": "", "revision": 1}), 200)
	replay := teamRequest(t, f, f.memberCookie, "POST", route, body)
	requireHTTP(t, replay, 200)
	if admittedSession(t, f, replay).ID != task.ID {
		t.Fatal("retry changed session")
	}
	body["goal"] = "Different content"
	requireHTTP(t, teamRequest(t, f, f.memberCookie, "POST", route, body), 409)
	requireHTTP(t, teamRequest(t, f, f.adminCookie, "POST", "/api/tasks/"+task.ID+"/inputs", map[string]any{"requestId": "input", "content": "Use a short title."}), 200)
	got := teamRequest(t, f, f.memberCookie, "GET", "/api/tasks/"+task.ID, nil)
	requireHTTP(t, got, 200)
	if err := json.Unmarshal(got.Body.Bytes(), &response); err != nil {
		t.Fatal(err)
	}
	work, err := f.store.GetWorkItem(context.Background(), task.WorkItemID)
	if err != nil || response.Task.WorkItemID != work.ID {
		t.Fatal("missing owning Work", err)
	}
	requireHTTP(t, teamRequest(t, f, f.memberCookie, "POST", "/api/work-items/"+work.ID+"/actions/stop", map[string]any{"requestId": "cancel", "revision": work.Revision}), 200)
	list := teamRequest(t, f, f.adminCookie, "GET", "/api/work-items?scope=team&view=all&roomId="+f.room.ID, nil)
	requireHTTP(t, list, http.StatusOK)
	var page storage.WorkListPage
	if err := json.Unmarshal(list.Body.Bytes(), &page); err != nil || len(page.Items) != 1 || page.Items[0].ID != work.ID {
		t.Fatal("stopping a session lost its owning Work", page, err)
	}
}
func TestTaskSummaryAndBoundedHistoryHTTP(t *testing.T) {
	f, runner := remoteTeamFixture(t)
	requireHTTP(t, teamRequest(t, f, f.adminCookie, "PATCH", "/api/runners/"+runner.ID, map[string]any{"teamShared": true}), 200)
	requireHTTP(t, teamRequest(t, f, f.adminCookie, "PATCH", "/api/execution-defaults", map[string]any{"scope": "team", "runnerId": runner.ID, "revision": 0}), 200)
	route := "/api/rooms/" + f.room.ID + "/work-items"
	body := map[string]any{"start": true, "requestId": "paged-create", "goal": "Preserve the input originals.", "participantAgentIds": []string{f.room.DefaultAgentID}, "firstAgentId": f.room.DefaultAgentID}
	created := teamRequest(t, f, f.adminCookie, "POST", route, body)
	requireHTTP(t, created, 200)
	id := admittedSession(t, f, created).ID
	for _, content := range []string{"First input.", "Later input."} {
		requireHTTP(t, teamRequest(t, f, f.memberCookie, "POST", "/api/tasks/"+id+"/inputs?view=summary", map[string]any{"requestId": content, "content": content}), 200)
	}
	path := "/api/tasks/" + id
	for _, suffix := range []string{"?view=summary", "/inputs", "/runs"} {
		requireHTTP(t, teamRequest(t, f, nil, "GET", path+suffix, nil), 401)
		requireHTTP(t, teamRequest(t, f, f.memberCookie, "GET", path+suffix, nil), 200)
	}
	detail := teamRequest(t, f, f.memberCookie, "GET", path+"?view=summary", nil)
	var detailRaw map[string]json.RawMessage
	if err := json.Unmarshal(detail.Body.Bytes(), &detailRaw); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(detailRaw["task"]), `"inputs":`) {
		t.Fatal("summary contains input history")
	}
	if _, present := detailRaw["runs"]; present {
		t.Fatal("summary contains round history")
	}
	paged := teamRequest(t, f, f.memberCookie, "GET", path+"/inputs?after=0&through=1&limit=1", nil)
	requireHTTP(t, paged, 200)
	var page storage.TaskInputPage
	if err := json.Unmarshal(paged.Body.Bytes(), &page); err != nil || len(page.Items) != 1 || page.Items[0].Content != "First input." || page.Through != 1 || page.HasMore {
		t.Fatal(page, err)
	}
	for _, query := range []string{"after=-1", "after=no", "after=1&after=2", "through=3", "through=", "after=2&through=1", "limit=21", "limit=9223372036854775807"} {
		requireHTTP(t, teamRequest(t, f, f.adminCookie, "GET", path+"/inputs?"+query, nil), 400)
	}
	for _, query := range []string{"cursor=broken", "cursor=a&cursor=b", "limit=21"} {
		requireHTTP(t, teamRequest(t, f, f.adminCookie, "GET", path+"/runs?"+query, nil), 400)
	}
	requireHTTP(t, teamRequest(t, f, f.adminCookie, "GET", path+"?view=unknown", nil), 400)
	summary := teamRequest(t, f, f.memberCookie, "GET", path, nil)
	requireHTTP(t, summary, 200)
	if err := json.Unmarshal(summary.Body.Bytes(), &detailRaw); err != nil || detailRaw["runs"] != nil {
		t.Fatal("unbounded runs in default response", err)
	}
}
