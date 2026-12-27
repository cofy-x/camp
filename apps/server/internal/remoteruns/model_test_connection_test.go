package remoteruns

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/cofy-x/camp/apps/server/internal/configuration"
)

func TestModelConnectionProbe(t *testing.T) {
	ctx := context.Background()
	t.Run("unconfigured api key returns error", func(t *testing.T) {
		h := newRemoteHarness(t, configuration.ModelInput{})
		m := h.manager.Load()
		_, err := m.TestModelConnection(ctx)
		var problem *configuration.Error
		if !errors.As(err, &problem) || problem.Code != "model_unconfigured" {
			t.Fatalf("expected model_unconfigured, got %v", err)
		}
	})

	t.Run("200 records ready and refreshes readiness", func(t *testing.T) {
		var sawKey, sawVersion, sawThinking string
		var sawMaxTokens int
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Path != "/v1/messages" || r.Method != http.MethodPost {
				http.NotFound(w, r)
				return
			}
			sawKey = r.Header.Get("X-Api-Key")
			sawVersion = r.Header.Get("Anthropic-Version")
			var payload struct {
				MaxTokens int `json:"max_tokens"`
				Thinking  struct {
					Type string `json:"type"`
				} `json:"thinking"`
			}
			if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
				t.Errorf("decode payload: %v", err)
			}
			sawMaxTokens = payload.MaxTokens
			sawThinking = payload.Thinking.Type
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"id":"msg_test_1","content":[{"type":"text","text":"ok"}]}`))
		}))
		defer srv.Close()

		key := "test-private-probe-key-123"
		h := newRemoteHarness(t, configuration.ModelInput{APIKey: key, BaseURL: srv.URL})
		m := h.manager.Load()
		diag, err := m.TestModelConnection(ctx)
		if err != nil {
			t.Fatal(err)
		}
		if diag.Status != "ready" {
			t.Fatalf("expected ready diagnostic, got %+v", diag)
		}
		if sawKey != key || sawVersion != "2023-06-01" || sawMaxTokens != 16 || sawThinking != "disabled" {
			t.Fatalf("unexpected request: keyMatch=%v version=%q maxTokens=%d thinking=%q", sawKey == key, sawVersion, sawMaxTokens, sawThinking)
		}
		readiness, err := m.Readiness(h.actor)
		if err != nil {
			t.Fatal(err)
		}
		var found bool
		for _, c := range readiness.Components {
			if c.ID == "connection" {
				found = true
				if c.Status != "ready" {
					t.Fatalf("expected readiness connection ready, got %+v", c)
				}
			}
		}
		if !found {
			t.Fatal("missing connection component in readiness")
		}
	})

	cases := []struct {
		name      string
		status    int
		body      string
		location  string
		wantSub   string
		secretRef string
	}{
		{"unauthorized", http.StatusUnauthorized, `{"error":"bad secret-upstream-value"}`, "", "rejected authentication", "secret-upstream-value"},
		{"not found", http.StatusNotFound, `{"error":"secret-path"}`, "", "not found", "secret-path"},
		{"server error", http.StatusInternalServerError, `boom-raw-body`, "", "HTTP 500", "boom-raw-body"},
		{"redirect rejected", http.StatusFound, `redirect`, "https://example.invalid/steal", "redirected", "example.invalid"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if tc.location != "" {
					w.Header().Set("Location", tc.location)
				}
				w.WriteHeader(tc.status)
				_, _ = w.Write([]byte(tc.body))
			}))
			defer srv.Close()

			key := "test-private-probe-key-456"
			h := newRemoteHarness(t, configuration.ModelInput{APIKey: key, BaseURL: srv.URL})
			m := h.manager.Load()
			diag, err := m.TestModelConnection(ctx)
			if err != nil {
				t.Fatal(err)
			}
			if diag.Status != "error" || !strings.Contains(diag.Detail, tc.wantSub) {
				t.Fatalf("expected error containing %q, got %+v", tc.wantSub, diag)
			}
			if strings.Contains(diag.Detail, tc.secretRef) || strings.Contains(diag.Detail, key) {
				t.Fatalf("diagnostic leaked upstream secret/body: %q", diag.Detail)
			}
		})
	}
}
