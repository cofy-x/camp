package remoteruns

import (
	"bytes"
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"strings"
	"time"

	"github.com/cofy-x/camp/apps/server/internal/configuration"
	"github.com/cofy-x/camp/apps/server/internal/orchestration"
	"github.com/cofy-x/camp/apps/server/internal/storage"
)

// modelProxy streams the Messages API without following redirects or retrying
// a request. Only the frozen server configuration chooses the upstream address.
func (m *Manager) modelProxy(w http.ResponseWriter, r *http.Request) {
	a, run, model, deadline, ok := m.authorizeModelProxy(w, r)
	if !ok {
		return
	}
	data, ok := readModelProxyBody(w, r, run, model)
	if !ok {
		return
	}
	id := a.ID
	ctx, cancel := context.WithDeadline(r.Context(), deadline)
	defer cancel()
	started := time.Now()
	modelStarted, released := false, false
	interrupt := func(stage, cause, reason string) {
		// Provider errors can contain keys, URLs, or generated content. Record
		// only our own classifications and identifiers for stream diagnostics.
		if cause == "request_cancelled" {
			switch {
			case m.ctx.Err() != nil:
				cause = "server_shutdown"
			case r.Context().Err() != nil:
				cause = "runner_disconnected"
			default:
				cause = "execution_stopped"
			}
		}
		m.logger.Warn("Remote model request interrupted", "attempt_id", id, "stage", stage, "cause", cause, "elapsed_ms", time.Since(started).Milliseconds())
		if cause != "execution_stopped" && cause != "server_shutdown" {
			_ = m.diagnostics.Record("connection:"+run.RuntimeKey, "error", "The model response was interrupted ("+cause+"); this request was not retried.")
		}
		// Interruption owns the durable model slot. Never release it for
		// reuse if the storage transaction itself fails.
		modelStarted = false
		m.modelInterrupted(id, reason, stage != "release")
	}
	stopLifetime := context.AfterFunc(m.ctx, cancel)
	defer stopLifetime()
	callID, errStatus, errMessage := m.acquireProxyCall(id, cancel)
	if errStatus != 0 {
		machineError(w, errStatus, errMessage)
		return
	}
	relay := &proxyUsageTracker{}
	release := func(usage orchestration.TokenUsage) error {
		if released {
			return nil
		}
		var err error
		if modelStarted {
			cleanup, stop := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
			err = m.store.EndAttemptModelWithUsage(cleanup, id, usage)
			stop()
		}
		m.releaseProxyCall(id, callID)
		released = true
		return err
	}
	defer func() {
		if err := release(relay.current()); err != nil {
			interrupt("release", "persistence_error", "The model response state could not be saved; the request was not retried.")
		}
	}()
	if err := m.store.BeginAttemptModel(ctx, id, a.RunnerID); err != nil {
		if errorCode(err) == "task_budget_exhausted" {
			// Keep a terminal 403: SDKs can retry conflict/rate-limit statuses.
			// Current authorization was checked before this precise denial.
			sendJSON(w, http.StatusForbidden, map[string]any{"error": map[string]string{"code": "task_budget_exhausted", "message": "The collaboration model request allowance is exhausted. Add an explicit allowance before continuing."}})
			return
		}
		machineError(w, 403, "Model execution authorization ended.")
		return
	}
	modelStarted = true
	upstream, err := configuration.NewMessagesRequest(ctx, model, data)
	if err != nil {
		machineError(w, 503, "The model connection could not be created.")
		return
	}
	if beta := r.Header.Get("Anthropic-Beta"); len(beta) < 1024 && beta != "" {
		upstream.Header.Set("Anthropic-Beta", beta)
	}
	client, closeIdle := configuration.NewMessagesClient()
	defer closeIdle()
	control := http.NewResponseController(w)
	_ = control.SetWriteDeadline(time.Time{})
	response, err := client.Do(upstream)
	if err != nil {
		_ = control.SetWriteDeadline(time.Now().Add(30 * time.Second))
		interrupt("connect", modelFailureCause(err), "The model connection ended before a response; the request was not retried.")
		machineError(w, 502, "The upstream model connection ended. This request was not retried.")
		return
	}
	defer response.Body.Close()
	relay.streaming = strings.Contains(response.Header.Get("Content-Type"), "text/event-stream")
	if relay.streaming {
		w.Header().Set("Content-Type", "text/event-stream")
	} else {
		w.Header().Set("Content-Type", "application/json")
	}
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		_ = control.SetWriteDeadline(time.Now().Add(30 * time.Second))
		// Provider errors can contain sensitive connection details. Never expose the
		// raw upstream error body to a runner or a browser execution log.
		machineError(w, response.StatusCode, "The configured model provider rejected the request. It was not retried.")
		_ = m.diagnostics.Record("connection:"+run.RuntimeKey, "error", "The configured provider rejected a model request.")
		return
	}
	w.WriteHeader(response.StatusCode)
	_ = m.diagnostics.Record("connection:"+run.RuntimeKey, "ready", "A real model request reached the configured provider.")
	m.relayModelResponse(w, id, started, response, control, relay, release, interrupt)
}

func (m *Manager) authorizeModelProxy(w http.ResponseWriter, r *http.Request) (storage.Attempt, storage.Run, configuration.Model, time.Time, bool) {
	id := r.PathValue("id")
	a, err := m.store.GetAttempt(r.Context(), id)
	if err != nil {
		machineError(w, 403, "Model capability is invalid.")
		return storage.Attempt{}, storage.Run{}, configuration.Model{}, time.Time{}, false
	}
	token := r.Header.Get("X-Api-Key")
	if token == "" {
		token = bearer(r)
	}
	if token == "" || subtle.ConstantTimeCompare([]byte(digest([]byte(token))), []byte(a.ModelTokenHash)) != 1 {
		machineError(w, 403, "Model capability is invalid.")
		return storage.Attempt{}, storage.Run{}, configuration.Model{}, time.Time{}, false
	}
	if a.Phase != "executing" {
		machineError(w, 403, "Model access is only available during execution.")
		return storage.Attempt{}, storage.Run{}, configuration.Model{}, time.Time{}, false
	}
	if _, err = m.store.ValidateAttempt(r.Context(), id, a.RunnerID, false); err != nil {
		machineError(w, 403, "Execution authorization ended.")
		return storage.Attempt{}, storage.Run{}, configuration.Model{}, time.Time{}, false
	}
	run, err := m.store.GetRun(r.Context(), a.RunID)
	if err != nil {
		machineError(w, 503, "Execution state is unavailable.")
		return storage.Attempt{}, storage.Run{}, configuration.Model{}, time.Time{}, false
	}
	model, err := m.models.Resolve(run.RuntimeKey)
	if err != nil {
		machineError(w, 503, "Frozen model configuration is unavailable.")
		return storage.Attempt{}, storage.Run{}, configuration.Model{}, time.Time{}, false
	}
	deadline, err := time.Parse(time.RFC3339Nano, a.Deadline)
	if err != nil || !time.Now().Before(deadline) {
		machineError(w, 403, "Execution authorization ended.")
		return storage.Attempt{}, storage.Run{}, configuration.Model{}, time.Time{}, false
	}
	return a, run, model, deadline, true
}

func readModelProxyBody(w http.ResponseWriter, r *http.Request, run storage.Run, model configuration.Model) ([]byte, bool) {
	r.Body = http.MaxBytesReader(w, r.Body, 8<<20)
	data, err := io.ReadAll(r.Body)
	r.Body.Close()
	if err != nil {
		machineError(w, 413, "Model request exceeds its limit.")
		return nil, false
	}
	var body map[string]json.RawMessage
	if json.Unmarshal(data, &body) != nil {
		machineError(w, 400, "Invalid Messages request.")
		return nil, false
	}
	var name string
	var tokens int
	if json.Unmarshal(body["model"], &name) != nil || json.Unmarshal(body["max_tokens"], &tokens) != nil || name != run.Model || tokens < 1 || tokens > run.MaxTokens {
		machineError(w, 400, "Model or output budget differs from the frozen request.")
		return nil, false
	}
	if !matchesReasoning(body, model.ReasoningEffort) {
		machineError(w, 400, "Reasoning settings differ from the frozen request.")
		return nil, false
	}
	for _, key := range []string{"base_url", "baseUrl", "api_key", "apiKey"} {
		if _, ok := body[key]; ok {
			machineError(w, 400, "Upstream connection fields are controlled by the server.")
			return nil, false
		}
	}
	return data, true
}

func (m *Manager) acquireProxyCall(attemptID string, cancel context.CancelFunc) (string, int, string) {
	callID := newID()
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.closed {
		return "", 503, "The server is stopping; the model request was not sent."
	}
	if m.proxyCalls[attemptID] == nil {
		m.proxyCalls[attemptID] = map[string]context.CancelFunc{}
	}
	if len(m.proxyCalls[attemptID]) > 0 {
		return "", 409, "A model request is already in progress."
	}
	m.proxyCalls[attemptID][callID] = cancel
	return callID, 0, ""
}

func (m *Manager) releaseProxyCall(attemptID, callID string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	delete(m.proxyCalls[attemptID], callID)
	if len(m.proxyCalls[attemptID]) == 0 {
		delete(m.proxyCalls, attemptID)
	}
}

const (
	maxNonStreamBuf  = 256 << 10
	maxNonStreamTail = 8 << 10
)

type proxyUsageTracker struct {
	stream            modelStreamCompletion
	nonStreamBuf      []byte
	nonStreamTail     []byte
	streaming         bool
	nonStreamOverflow bool
}

func (t *proxyUsageTracker) current() orchestration.TokenUsage {
	if t.streaming {
		return t.stream.Usage()
	}
	if t.nonStreamOverflow {
		return parseTrailingUsage(t.nonStreamTail)
	}
	if len(t.nonStreamBuf) == 0 {
		return orchestration.TokenUsage{}
	}
	return parseMessagesUsage(t.nonStreamBuf)
}

func (t *proxyUsageTracker) recordNonStream(chunk []byte) {
	if !t.nonStreamOverflow {
		if len(t.nonStreamBuf)+len(chunk) > maxNonStreamBuf {
			t.nonStreamTail = appendTail(t.nonStreamBuf, chunk, maxNonStreamTail)
			t.nonStreamBuf = nil
			t.nonStreamOverflow = true
		} else {
			t.nonStreamBuf = append(t.nonStreamBuf, chunk...)
		}
		return
	}
	t.nonStreamTail = appendTail(t.nonStreamTail, chunk, maxNonStreamTail)
}

func (m *Manager) relayModelResponse(
	w http.ResponseWriter,
	id string,
	started time.Time,
	response *http.Response,
	control *http.ResponseController,
	relay *proxyUsageTracker,
	release func(orchestration.TokenUsage) error,
	interrupt func(stage, cause, reason string),
) {
	buffer := make([]byte, 16<<10)
	for {
		n, readErr := response.Body.Read(buffer)
		if n > 0 {
			complete := false
			if relay.streaming {
				if end, ok := relay.stream.feed(buffer[:n]); ok {
					n, complete = end, true
					// DSH can stop reading and issue its next request as soon as
					// message_stop arrives. Persist completion and release the
					// request slot before making that frame visible to it.
					if err := release(relay.stream.Usage()); err != nil {
						interrupt("release", "persistence_error", "The model response state could not be saved; the request was not retried.")
						return
					}
				}
			} else {
				relay.recordNonStream(buffer[:n])
			}
			output := buffer[:n]
			if complete && output[len(output)-1] == '\r' {
				// CR is a complete SSE line ending. Normalize the last delimiter
				// to CRLF when its optional LF has not arrived yet, so consumers
				// that look for CRLF also see the complete terminal frame.
				output = append(output, '\n')
			}
			_ = control.SetWriteDeadline(time.Now().Add(30 * time.Second))
			// After terminal completion the SDK may close its request while
			// Flush returns. The daemon owns delivery errors; this old request
			// must not interrupt work that has already consumed its response.
			if _, err := w.Write(output); err != nil {
				if !complete {
					interrupt("write", modelFailureCause(err), "The runner model stream disconnected; it cannot be resumed.")
				}
				return
			}
			if err := control.Flush(); err != nil {
				if !complete {
					interrupt("flush", modelFailureCause(err), "The runner model stream could not be flushed; it cannot be resumed.")
				}
				return
			}
			if complete {
				// A terminal Messages event, rather than a later TCP EOF, owns
				// successful stream completion. Closing this body also releases
				// providers that retain their socket after the terminal event.
				m.logger.Debug("Remote model response completed", "attempt_id", id, "completion", "message_stop", "elapsed_ms", time.Since(started).Milliseconds())
				return
			}
			_ = control.SetWriteDeadline(time.Time{})
		}
		if readErr == io.EOF {
			if relay.streaming {
				interrupt("read", "missing_message_stop", "The model stream ended without a complete response; the request was not retried.")
			}
			return
		}
		if readErr != nil {
			interrupt("read", modelFailureCause(readErr), "The model stream was interrupted; the request was not retried.")
			return
		}
	}
}

// The private model revision, not a Runner or provider default, owns an
// explicitly selected reasoning mode. Reject mismatches before charging work.
func matchesReasoning(body map[string]json.RawMessage, effort string) bool {
	if effort == "" {
		return true
	}
	var thinking struct {
		Type string `json:"type"`
	}
	var output struct {
		Effort string `json:"effort"`
	}
	if json.Unmarshal(body["thinking"], &thinking) != nil {
		return false
	}
	if value, exists := body["output_config"]; exists && json.Unmarshal(value, &output) != nil {
		return false
	}
	if effort == "off" {
		return thinking.Type == "disabled" && output.Effort == ""
	}
	return thinking.Type == "enabled" && output.Effort == effort
}

func modelFailureCause(err error) string {
	var network net.Error
	switch {
	case errors.Is(err, context.DeadlineExceeded):
		return "deadline_exceeded"
	case errors.Is(err, context.Canceled):
		return "request_cancelled"
	case errors.Is(err, io.ErrUnexpectedEOF):
		return "truncated_transport"
	case errors.As(err, &network) && network.Timeout():
		return "transport_timeout"
	default:
		return "transport_error"
	}
}

// modelStreamCompletion observes SSE framing without retaining generated text.
// Large events still pass through unchanged; they cannot be terminal frames.
// A complete, valid message_stop event is deliberately distinguished from a
// message_delta stop_reason or an incomplete frame at transport EOF.
type modelStreamCompletion struct {
	line     []byte
	data     []byte
	event    string
	overflow bool
	lastCR   bool
	usage    orchestration.TokenUsage
}

func (s *modelStreamCompletion) Usage() orchestration.TokenUsage { return s.usage }

type anthropicUsage struct {
	InputTokens              int64 `json:"input_tokens"`
	OutputTokens             int64 `json:"output_tokens"`
	CacheReadInputTokens     int64 `json:"cache_read_input_tokens"`
	CacheCreationInputTokens int64 `json:"cache_creation_input_tokens"`
}

func (u anthropicUsage) toTokenUsage() orchestration.TokenUsage {
	var out orchestration.TokenUsage
	if u.InputTokens > 0 {
		out.InputTokens = u.InputTokens
	}
	if u.OutputTokens > 0 {
		out.OutputTokens = u.OutputTokens
	}
	if u.CacheReadInputTokens > 0 {
		out.CacheReadTokens = u.CacheReadInputTokens
	}
	if u.CacheCreationInputTokens > 0 {
		out.CacheCreationTokens = u.CacheCreationInputTokens
	}
	return out
}

func (s *modelStreamCompletion) mergeUsage(u anthropicUsage) {
	next := u.toTokenUsage()
	if next.InputTokens > s.usage.InputTokens {
		s.usage.InputTokens = next.InputTokens
	}
	if next.OutputTokens > s.usage.OutputTokens {
		s.usage.OutputTokens = next.OutputTokens
	}
	if next.CacheReadTokens > s.usage.CacheReadTokens {
		s.usage.CacheReadTokens = next.CacheReadTokens
	}
	if next.CacheCreationTokens > s.usage.CacheCreationTokens {
		s.usage.CacheCreationTokens = next.CacheCreationTokens
	}
}

func parseMessagesUsage(raw []byte) orchestration.TokenUsage {
	var body struct {
		Usage anthropicUsage `json:"usage"`
	}
	if json.Unmarshal(raw, &body) != nil {
		return orchestration.TokenUsage{}
	}
	return body.Usage.toTokenUsage()
}

func appendTail(existing, chunk []byte, maxBytes int) []byte {
	if len(chunk) >= maxBytes {
		return append([]byte(nil), chunk[len(chunk)-maxBytes:]...)
	}
	total := len(existing) + len(chunk)
	if total <= maxBytes {
		return append(existing, chunk...)
	}
	drop := total - maxBytes
	copy(existing, existing[drop:])
	return append(existing[:len(existing)-drop], chunk...)
}

func parseTrailingUsage(tail []byte) orchestration.TokenUsage {
	needle := []byte(`"usage"`)
	idx := bytes.LastIndex(tail, needle)
	if idx < 0 {
		return orchestration.TokenUsage{}
	}
	rest := bytes.TrimSpace(tail[idx+len(needle):])
	if len(rest) == 0 || rest[0] != ':' {
		return orchestration.TokenUsage{}
	}
	rest = bytes.TrimSpace(rest[1:])
	if len(rest) == 0 || rest[0] != '{' {
		return orchestration.TokenUsage{}
	}
	var usage anthropicUsage
	dec := json.NewDecoder(bytes.NewReader(rest))
	if dec.Decode(&usage) != nil {
		return orchestration.TokenUsage{}
	}
	return usage.toTokenUsage()
}

func (s *modelStreamCompletion) feed(chunk []byte) (int, bool) {
	const maxFrame = 64 << 10
	for offset, b := range chunk {
		if b == '\n' && s.lastCR {
			s.lastCR = false
			continue
		}
		s.lastCR = b == '\r'
		if b != '\n' && b != '\r' {
			if len(s.line) < maxFrame {
				s.line = append(s.line, b)
			} else {
				s.overflow = true
			}
			continue
		}
		line := string(s.line)
		s.line = s.line[:0]
		if line == "" {
			complete := false
			if !s.overflow && len(s.data) > 0 {
				var event struct {
					Type    string         `json:"type"`
					Usage   anthropicUsage `json:"usage"`
					Message struct {
						Usage anthropicUsage `json:"usage"`
					} `json:"message"`
				}
				if json.Unmarshal(s.data, &event) == nil {
					switch event.Type {
					case "message_start":
						s.mergeUsage(event.Message.Usage)
					case "message_delta":
						s.mergeUsage(event.Usage)
					case "message_stop":
						complete = s.event == "" || s.event == "message_stop"
					}
				}
			}
			s.data, s.event, s.overflow = s.data[:0], "", false
			if complete {
				end := offset + 1
				if b == '\r' && end < len(chunk) && chunk[end] == '\n' {
					end++
				}
				return end, true
			}
			continue
		}
		if s.overflow || strings.HasPrefix(line, ":") {
			continue
		}
		field, value, _ := strings.Cut(line, ":")
		value = strings.TrimPrefix(value, " ")
		switch field {
		case "event":
			s.event = value
		case "data":
			if len(s.data)+len(value)+1 > maxFrame {
				s.overflow = true
			} else {
				s.data = append(s.data, value...)
				s.data = append(s.data, '\n')
			}
		}
	}
	return 0, false
}

func (m *Manager) modelInterrupted(id, reason string, allowCapture bool) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	// Shutdown cancels proxy calls under the lock before cancelling m.ctx.
	m.mu.Lock()
	allowCapture = allowCapture && !m.closed && m.ctx.Err() == nil
	m.mu.Unlock()
	if err := m.store.InterruptAttemptModel(ctx, id, reason, allowCapture); err != nil {
		m.logger.Error("Could not persist model interruption", "attempt_id", id, "code", errorCode(err))
	}
	m.Wake()
}
