package configuration

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestNewMessagesRequest(t *testing.T) {
	model := Model{BaseURL: "https://provider.example///", APIKey: "sk-test-secret"}
	req, err := NewMessagesRequest(context.Background(), model, []byte(`{"model":"m"}`))
	if err != nil {
		t.Fatal(err)
	}
	if req.Method != http.MethodPost || req.URL.String() != "https://provider.example/v1/messages" {
		t.Fatalf("unexpected request target: %s %s", req.Method, req.URL.String())
	}
	if req.Header.Get("Content-Type") != "application/json" {
		t.Fatalf("unexpected Content-Type: %q", req.Header.Get("Content-Type"))
	}
	if req.Header.Get("X-Api-Key") != "sk-test-secret" {
		t.Fatalf("unexpected X-Api-Key: %q", req.Header.Get("X-Api-Key"))
	}
	if req.Header.Get("Anthropic-Version") != AnthropicVersion {
		t.Fatalf("unexpected Anthropic-Version: %q", req.Header.Get("Anthropic-Version"))
	}
}

func TestNewMessagesClientRefusesRedirects(t *testing.T) {
	redirected := false
	target := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		redirected = true
		w.WriteHeader(http.StatusOK)
	}))
	defer target.Close()
	source := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, target.URL, http.StatusFound)
	}))
	defer source.Close()

	client, cleanup := NewMessagesClient()
	defer cleanup()
	req, err := http.NewRequestWithContext(context.Background(), http.MethodPost, source.URL, nil)
	if err != nil {
		t.Fatal(err)
	}
	resp, err := client.Do(req)
	if err != nil && !errors.Is(err, http.ErrUseLastResponse) {
		t.Fatal(err)
	}
	if resp != nil {
		resp.Body.Close()
	}
	if redirected {
		t.Fatal("client followed a redirect")
	}
	if resp == nil || resp.StatusCode != http.StatusFound {
		t.Fatalf("expected 302 response without following redirect, got %+v", resp)
	}
}
