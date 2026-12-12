package httpapi

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"github.com/cofy-x/camp/apps/server/internal/orchestration"
	"github.com/cofy-x/camp/apps/server/internal/remoteruns"
	"github.com/cofy-x/camp/apps/server/internal/runfiles"
	"github.com/cofy-x/camp/apps/server/internal/storage"
	"github.com/cofy-x/camp/apps/server/internal/storage/storagetest"
)

func TestRunSummaryAndReplyKeepOriginalDetailsExplicit(t *testing.T) {
	h, store, room := roomAPI(t)
	sent := roomRequest(t, h, "POST", "/api/rooms/"+room.ID+"/messages", `{"requestId":"single-summary","content":"@assistant Work"}`)
	requireHTTP(t, sent, http.StatusOK)
	var result storage.SendResult
	if err := json.Unmarshal(sent.Body.Bytes(), &result); err != nil || len(result.Runs) != 1 {
		t.Fatal(err)
	}
	run, attempt := storagetest.StartAttempt(t, store, result.Runs[0])
	prefix := "/api/runs/" + run.ID
	response := roomRequest(t, h, "GET", prefix+"/reply", "")
	requireHTTP(t, response, http.StatusOK)
	if strings.TrimSpace(response.Body.String()) != `{"message":null}` {
		t.Fatal("unanswered Run invented a reply", response.Body)
	}
	run.Output = strings.Repeat("PRIVATE_OUTPUT", 18000)
	run.Files = []runfiles.File{{Path: "app.txt", Status: "added", After: strings.Repeat("PRIVATE_FILE", 50000)}}
	run.Status = "succeeded"
	_, err := store.FinishRemoteRun(t.Context(), attempt.ID, run.RunnerID, "completion", strings.Repeat("d", 64), run, "Saved original reply.", false, true)
	if err != nil {
		t.Fatal(err)
	}
	summary := roomRequest(t, h, "GET", prefix+"?view=summary", "")
	requireHTTP(t, summary, http.StatusOK)
	var body struct{ Run storage.RunTimeline }
	if err = json.Unmarshal(summary.Body.Bytes(), &body); err != nil || body.Run.ID != run.ID || body.Run.FileCount != 1 || body.Run.Files[0].Path != "app.txt" || summary.Body.Len() > 2048 {
		t.Fatal(summary.Body, err)
	}
	for _, field := range []string{"PRIVATE_", `"output":`, `"before":`, `"after":`, `"instructions":`, `"references":`, `"model":`} {
		if strings.Contains(summary.Body.String(), field) {
			t.Fatal("original details leaked into summary", field)
		}
	}
	full := roomRequest(t, h, "GET", prefix, "")
	requireHTTP(t, full, http.StatusOK)
	if !strings.Contains(full.Body.String(), "PRIVATE_OUTPUT") || !strings.Contains(full.Body.String(), "PRIVATE_FILE") {
		t.Fatal("default full response changed")
	}
	for _, query := range []string{"?view=wrong", "?view=", "?view=summary&view=summary", "?view=summary&other=x"} {
		requireHTTP(t, roomRequest(t, h, "GET", prefix+query, ""), http.StatusBadRequest)
	}
	response = roomRequest(t, h, "GET", prefix+"/reply", "")
	requireHTTP(t, response, http.StatusOK)
	var reply struct{ Message storage.Message }
	if err = json.Unmarshal(response.Body.Bytes(), &reply); err != nil || reply.Message.RunID != run.ID || reply.Message.Content != "Saved original reply." || reply.Message.AuthorKind != "agent" {
		t.Fatal(response.Body, err)
	}
	for _, path := range []string{"/api/runs/missing?view=summary", "/api/runs/missing/reply", "/api/runs/missing/events"} {
		requireHTTP(t, roomRequest(t, h, "GET", path, ""), http.StatusNotFound)
	}
}

func TestRunReadRoutesIncludeSchedulerState(t *testing.T) {
	f := routedTeamFixture(t)
	response := teamRequest(t, f, f.adminCookie, "POST", "/api/rooms/"+f.room.ID+"/messages", map[string]any{
		"requestId": "queued", "content": "@assistant Work",
	})
	requireHTTP(t, response, http.StatusOK)
	var sent storage.SendResult
	if err := json.Unmarshal(response.Body.Bytes(), &sent); err != nil || len(sent.Runs) != 1 {
		t.Fatal("expected one queued Run", response.Body, err)
	}
	dir := t.TempDir()
	manager, err := remoteruns.New(t.Context(), f.store, remoteruns.Config{DataDir: dir, AllowFixture: true}, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = manager.Shutdown(context.Background()) })
	f.api = New(f.store, nil, nil, manager)
	f.api.EnableTeam(f.auth, nil)
	t.Cleanup(f.api.StopStreams)

	run := "/api/runs/" + sent.Runs[0].ID
	list := "/api/rooms/" + f.room.ID + "/runs"
	for _, path := range []string{run, run + "?view=summary", list, list + "?view=timeline", list + "?view=conversation&messageIds=" + sent.Message.ID} {
		result := teamRequest(t, f, f.memberCookie, "GET", path, nil)
		requireHTTP(t, result, http.StatusOK)
		if !strings.Contains(result.Body.String(), `"waitingReason":"Waiting for the assigned runner to connect."`) {
			t.Errorf("%s omitted the scheduler's current queue reason: %s", path, result.Body)
		}
	}
}

func TestRunSummaryAndReplyRequireCurrentEnabledMember(t *testing.T) {
	f := routedTeamFixture(t)
	sent, err := f.store.SendMessage(storage.WithUser(context.Background(), f.admin), f.room.ID, storage.SendMessageInput{RequestID: "summary-auth", Content: "Work", RecipientAgentIDs: []string{f.room.DefaultAgentID}}, storage.RoomExecution{Budget: orchestration.ExecutionBudget{MaxTokens: 32, MaxSteps: 2, TimeoutSeconds: 2}, AllowFixture: true})
	if err != nil || len(sent.Runs) != 1 {
		t.Fatal(err)
	}
	paths := []string{"/api/runs/" + sent.Runs[0].ID + "?view=summary", "/api/runs/" + sent.Runs[0].ID + "/reply"}
	for _, path := range paths {
		requireHTTP(t, teamRequest(t, f, nil, "GET", path, nil), http.StatusUnauthorized)
		requireHTTP(t, teamRequest(t, f, f.memberCookie, "GET", path, nil), http.StatusOK)
	}
	disabled := false
	if _, err = f.store.UpdateUserAccess(storage.WithUser(context.Background(), f.admin), f.member.ID, nil, &disabled); err != nil {
		t.Fatal(err)
	}
	for _, path := range paths {
		requireHTTP(t, teamRequest(t, f, f.memberCookie, "GET", path, nil), http.StatusUnauthorized)
	}
}
