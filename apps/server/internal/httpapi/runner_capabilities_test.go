package httpapi

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/cofy-x/camp/apps/server/internal/storage"
)

func TestBrowserRunnerRetainsReadinessAndFiltersPrivateFields(t *testing.T) {
	runner := storage.Runner{ID: "runner", Capabilities: json.RawMessage(`{"executor":"native","ready":true,"fingerprint":"private-runtime-identity","apiKey":"private-test-key"}`)}
	view := runnerForBrowser(runner, true)
	if !view.Capabilities.Ready {
		t.Fatal("readiness missing")
	}
	raw, err := json.Marshal(view)
	if err != nil || strings.Contains(string(raw), "private-") || strings.Contains(string(raw), "apiKey") || strings.Contains(string(raw), "fingerprint") {
		t.Fatal("Private fields escaped the capability view", string(raw), err)
	}
}
