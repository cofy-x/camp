package remoteruns

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/cofy-x/camp/apps/server/internal/orchestration"
)

func TestModelStreamCompletionParsesUsage(t *testing.T) {
	large := strings.Repeat("a", 70<<10)
	chunks := []string{
		"event: message_start\ndata: {\"type\":\"message_start\",\"message\":{\"usage\":{\"input_tokens\":1250,\"output_tokens\":1,\"cache_read_input_tokens\":800,\"cache_creation_input_tokens\":200}}}\n\n",
		"event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"delta\":{\"type\":\"text_delta\",\"text\":\"" + large + "\"}}\n\n",
		"event: message_delta\ndata: {\"type\":\"message_delta\",\"usage\":{\"output_tokens\":120}}\n\n",
		"event: message_delta\ndata: {\"type\":\"message_delta\",\"usage\":{\"output_tokens\":340,\"input_tokens\":-5}}\n\n",
		"event: message_stop\ndata: {\"type\":\"message_stop\"}\n\n",
	}
	var parser modelStreamCompletion
	complete := false
	for _, chunk := range chunks {
		if _, ok := parser.feed([]byte(chunk)); ok {
			complete = true
		}
	}
	if !complete {
		t.Fatal("expected message_stop completion")
	}
	want := orchestration.TokenUsage{
		InputTokens:         1250,
		OutputTokens:        340,
		CacheReadTokens:     800,
		CacheCreationTokens: 200,
	}
	if got := parser.Usage(); got != want {
		t.Fatalf("expected usage %+v, got %+v", want, got)
	}
}

func TestModelProxyRecordsSSETokenUsageOnRunAndWorkItem(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = io.WriteString(w, "event: message_start\ndata: {\"type\":\"message_start\",\"message\":{\"usage\":{\"input_tokens\":1000,\"output_tokens\":2,\"cache_read_input_tokens\":400}}}\n\n")
		_, _ = io.WriteString(w, "event: message_delta\ndata: {\"type\":\"message_delta\",\"usage\":{\"output_tokens\":250}}\n\n")
		_, _ = io.WriteString(w, "event: message_stop\ndata: {\"type\":\"message_stop\"}\n\n")
	}))
	defer upstream.Close()
	manager, store, actor, priorAttempt, _ := proxyFixture(t, upstream.URL)
	task, run, attempt, command := prepareTaskProxy(t, manager, actor, priorAttempt)
	before, err := store.GetWorkItem(actor, task.WorkItemID)
	if err != nil {
		t.Fatal(err)
	}
	server := httptest.NewTLSServer(manager.Handler())
	defer server.Close()
	const body = `{"model":"test-model","max_tokens":20,"stream":true}`
	response := proxyRequest(t, server, attempt, command.Spec.ModelToken, body)
	_, _ = io.Copy(io.Discard, response.Body)
	response.Body.Close()
	if response.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 from proxy, got %d", response.StatusCode)
	}
	gotRun, err := store.GetRun(actor, run.ID)
	if err != nil {
		t.Fatal(err)
	}
	want := orchestration.TokenUsage{InputTokens: 1000, OutputTokens: 250, CacheReadTokens: 400}
	if gotRun.TokenUsage == nil || *gotRun.TokenUsage != want {
		t.Fatalf("expected run token usage %+v, got %+v", want, gotRun.TokenUsage)
	}
	summary, err := store.GetRunSummary(actor, run.ID)
	if err != nil {
		t.Fatal(err)
	}
	if summary.TokenUsage == nil || *summary.TokenUsage != want {
		t.Fatalf("expected summary token usage %+v, got %+v", want, summary.TokenUsage)
	}
	after, err := store.GetWorkItem(actor, task.WorkItemID)
	if err != nil {
		t.Fatal(err)
	}
	// BeginAttemptModel charges the request (+1 revision); EndAttemptModelWithUsage
	// records token counts without bumping revision a second time.
	if after.Revision != before.Revision+1 {
		t.Fatalf("token accounting must not bump WorkItem revision beyond BeginAttemptModel charge: before=%d after=%d", before.Revision, after.Revision)
	}
	if after.Usage.InputTokens != 1000 || after.Usage.OutputTokens != 250 || after.Usage.CacheReadTokens != 400 {
		t.Fatalf("unexpected WorkItem token usage: %+v", after.Usage)
	}
}

func TestModelProxyRecordsNonStreamingLargeResponseTokenUsage(t *testing.T) {
	largeText := strings.Repeat("b", 270<<10)
	payload := `{"id":"msg_large","type":"message","role":"assistant","content":[{"type":"text","text":"` + largeText + `"}],"usage":{"input_tokens":500,"output_tokens":900,"cache_read_input_tokens":100}}`
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, payload)
	}))
	defer upstream.Close()
	manager, store, actor, priorAttempt, _ := proxyFixture(t, upstream.URL)
	_, run, attempt, command := prepareTaskProxy(t, manager, actor, priorAttempt)
	server := httptest.NewTLSServer(manager.Handler())
	defer server.Close()
	const body = `{"model":"test-model","max_tokens":20,"stream":false}`
	response := proxyRequest(t, server, attempt, command.Spec.ModelToken, body)
	_, _ = io.Copy(io.Discard, response.Body)
	response.Body.Close()
	if response.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 from proxy, got %d", response.StatusCode)
	}
	want := orchestration.TokenUsage{InputTokens: 500, OutputTokens: 900, CacheReadTokens: 100}
	gotRun, err := store.GetRun(actor, run.ID)
	if err != nil {
		t.Fatal(err)
	}
	if gotRun.TokenUsage == nil || *gotRun.TokenUsage != want {
		t.Fatalf("expected run token usage %+v, got %+v", want, gotRun.TokenUsage)
	}
	timeline, err := store.RoomRunTimeline(actor, run.RoomID, "", 10)
	if err != nil {
		t.Fatal(err)
	}
	var found *orchestration.TokenUsage
	for _, item := range timeline.Items {
		if item.ID == run.ID {
			found = item.TokenUsage
		}
	}
	if found == nil || *found != want {
		t.Fatalf("expected timeline token usage %+v, got %+v", want, found)
	}
	conv, err := store.ConversationRuns(actor, run.RoomID, []string{run.OriginMessageID})
	if err != nil {
		t.Fatal(err)
	}
	found = nil
	for _, item := range conv.Items {
		if item.ID == run.ID {
			found = item.TokenUsage
		}
	}
	if found == nil || *found != want {
		t.Fatalf("expected conversation token usage %+v, got %+v", want, found)
	}
}
