package httpapi

import (
	"context"
	"encoding/json"
	"maps"
	"net/http"
	"os"
	"strings"
	"testing"

	"github.com/cofy-x/camp/apps/server/internal/configuration"
	"github.com/cofy-x/camp/apps/server/internal/remoteruns"
	"github.com/cofy-x/camp/apps/server/internal/resources"
)

func TestCredentialWriteHTTPErrors(t *testing.T) {
	f := newTeamFixture(t)
	source := enableTestGitHub(t, f)
	f.api.EnableGitHub(nil)
	room := "/api/rooms/" + f.room.ID
	cases := []struct {
		method, path, field, valid, code string
		input                            map[string]any
	}{
		{"POST", room + "/github-sources", "secret", githubTestSecret, "invalid_source", map[string]any{"requestId": "github", "repository": "acme/second"}},
		{"POST", room + "/feishu-sources", "verificationToken", feishuTestToken, "invalid_source", map[string]any{"requestId": "feishu", "appId": "cli_app", "tenantKey": "tenant", "chatId": "oc_chat", "encryptKey": feishuTestKey}},
		{"PUT", "/api/github-sources/" + source.ID + "/comment-credential", "token", "github_pat_private_test_only", "invalid_credential", map[string]any{"requestId": "comment", "revision": 1, "actorId": 123}},
	}
	for _, tc := range cases {
		requireHTTP(t, teamRequest(t, f, f.adminCookie, tc.method, tc.path, tc.input), http.StatusServiceUnavailable)
	}
	directory := t.TempDir()
	webhooks, err := configuration.OpenWebhookSecrets(directory)
	if err != nil {
		t.Fatal(err)
	}
	feishu, err := configuration.OpenFeishuCredentials(directory)
	if err != nil {
		t.Fatal(err)
	}
	comments, err := configuration.OpenGitHubCredentials(directory)
	if err != nil {
		t.Fatal(err)
	}
	f.api.EnableGitHub(webhooks)
	f.api.EnableFeishu(feishu)
	f.api.EnableAutomation(comments)
	// A missing credential directory makes valid writes fail at the filesystem.
	if err := os.Remove(directory); err != nil {
		t.Fatal(err)
	}
	for _, tc := range cases {
		t.Run(tc.field, func(t *testing.T) {
			tc.input[tc.field] = "short"
			response := teamRequest(t, f, f.adminCookie, tc.method, tc.path, tc.input)
			requireHTTP(t, response, http.StatusBadRequest)
			var body map[string]string
			if err := json.Unmarshal(response.Body.Bytes(), &body); err != nil || len(body) != 2 || body["code"] != tc.code || body["error"] == "" {
				t.Fatalf("invalid credential response: %s", response.Body)
			}
			tc.input[tc.field] = tc.valid
			response = teamRequest(t, f, f.adminCookie, tc.method, tc.path, tc.input)
			requireHTTP(t, response, http.StatusInternalServerError)
			want := map[string]string{"code": "internal_error", "error": "The operation could not be saved. Please try again."}
			if err := json.Unmarshal(response.Body.Bytes(), &body); err != nil || !maps.Equal(body, want) {
				t.Fatalf("private credential write response: %s", response.Body)
			}
		})
	}
}

func TestSettingsAreAdminOnlyWriteOnlyAndAudited(t *testing.T) {
	f := newTeamFixture(t)
	manager, err := remoteruns.New(context.Background(), f.store, remoteruns.Config{DataDir: t.TempDir()}, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = manager.Shutdown(context.Background()) })
	f.api.EnableSettings(manager, configuration.ImportPolicy{Roots: []string{}})
	for _, route := range []string{"models", "environments", "storage", "readiness"} {
		requireHTTP(t, teamRequest(t, f, nil, "GET", "/api/settings/"+route, nil), http.StatusUnauthorized)
		requireHTTP(t, teamRequest(t, f, f.memberCookie, "GET", "/api/settings/"+route, nil), http.StatusForbidden)
	}
	environment := teamRequest(t, f, f.adminCookie, "GET", "/api/settings/environments", nil)
	requireHTTP(t, environment, http.StatusOK)
	var settings configuration.EnvironmentSettings
	wantLimits := map[string]int{
		"maxFiles": resources.MaxFiles, "maxFileBytes": resources.MaxFileBytes, "maxProjectBytes": resources.MaxProjectBytes,
	}
	if err := json.Unmarshal(environment.Body.Bytes(), &settings); err != nil || !maps.Equal(settings.Limits, wantLimits) {
		t.Fatalf("reported environment limits differ from resource ingestion: %v, %v", settings.Limits, err)
	}
	requireHTTP(t, teamRequest(t, f, f.memberCookie, "PATCH", "/api/settings/models", map[string]any{"apiKey": "denied-private-key"}), http.StatusForbidden)
	response := teamRequest(t, f, f.adminCookie, "PATCH", "/api/settings/models", map[string]any{"apiKey": "managed-private-key", "maxTokens": 2048})
	requireHTTP(t, response, http.StatusOK)
	var view map[string]any
	_ = json.Unmarshal(response.Body.Bytes(), &view)
	if view["apiKey"] != nil || view["apiKeyConfigured"] != true || strings.Contains(response.Body.String(), "managed-private-key") {
		t.Fatal("model key was returned")
	}
	response = teamRequest(t, f, f.adminCookie, "GET", "/api/settings/models", nil)
	requireHTTP(t, response, http.StatusOK)
	if strings.Contains(response.Body.String(), "managed-private-key") {
		t.Fatal("model key was readable")
	}
	events, err := f.store.ListWorkspaceEvents(context.Background(), 0)
	if err != nil {
		t.Fatal(err)
	}
	count := 0
	for _, event := range events {
		if event.Type == "management.updated" {
			count++
		}
	}
	if count != 1 {
		t.Fatalf("model update was not audited: %+v", events)
	}
	requireHTTP(t, teamRequest(t, f, f.adminCookie, "GET", "/api/settings/readiness", nil), http.StatusOK)
	requireHTTP(t, teamRequest(t, f, f.adminCookie, "POST", "/api/settings/readiness/recheck", map[string]any{}), http.StatusNotFound)
	response = teamRequest(t, f, f.adminCookie, "POST", "/api/resources", map[string]any{"name": "Private server files", "path": "/tmp"})
	requireHTTP(t, response, http.StatusForbidden)
	if !strings.Contains(response.Body.String(), "import_disabled") {
		t.Fatal("server import was not explicitly disabled")
	}
}
