package remoteruns

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/cofy-x/camp/apps/server/internal/configuration"
)

// TestModelConnection sends a single bounded, non-streaming Messages probe
// using the current private Server model configuration and records the safe
// diagnostic classification without logging or returning upstream secrets.
func (m *Manager) TestModelConnection(ctx context.Context) (configuration.Diagnostic, error) {
	revision, model := m.models.Snapshot()
	if model.APIKey == "" {
		return configuration.Diagnostic{}, &configuration.Error{
			Code:    "model_unconfigured",
			Message: "Configure an API key before testing the model connection.",
		}
	}
	if model.Model == "" || model.BaseURL == "" {
		return configuration.Diagnostic{}, &configuration.Error{
			Code:    "model_unconfigured",
			Message: "Configure a model and API base URL before testing the model connection.",
		}
	}
	maxTokens := model.MaxTokens
	if maxTokens < 1 || maxTokens > 16 {
		maxTokens = 16
	}
	timeout := model.TimeoutSeconds
	if timeout < 1 || timeout > 15 {
		timeout = 15
	}
	body, err := json.Marshal(struct {
		Model     string `json:"model"`
		MaxTokens int    `json:"max_tokens"`
		Stream    bool   `json:"stream"`
		Thinking  struct {
			Type string `json:"type"`
		} `json:"thinking"`
		Messages []struct {
			Role    string `json:"role"`
			Content string `json:"content"`
		} `json:"messages"`
	}{
		Model:     model.Model,
		MaxTokens: maxTokens,
		Stream:    false,
		Thinking: struct {
			Type string `json:"type"`
		}{Type: "disabled"},
		Messages: []struct {
			Role    string `json:"role"`
			Content string `json:"content"`
		}{{Role: "user", Content: "Reply with ok."}},
	})
	if err != nil {
		return configuration.Diagnostic{}, fmt.Errorf("prepare model probe: %w", err)
	}
	probeCtx, cancel := context.WithTimeout(ctx, time.Duration(timeout)*time.Second)
	defer cancel()
	request, err := http.NewRequestWithContext(probeCtx, http.MethodPost, strings.TrimRight(model.BaseURL, "/")+"/v1/messages", bytes.NewReader(body))
	if err != nil {
		status, detail := "error", "The configured API base URL is invalid. Check your model settings."
		if recErr := m.diagnostics.Record("connection:"+revision, status, detail); recErr != nil {
			m.logger.Warn("could not persist model connection diagnostic", "error", recErr)
		}
		return m.diagnostics.Get("connection:" + revision), nil
	}
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("X-Api-Key", model.APIKey)
	request.Header.Set("Anthropic-Version", "2023-06-01")
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.ResponseHeaderTimeout = 0
	transport.DisableKeepAlives = true
	defer transport.CloseIdleConnections()
	client := &http.Client{
		Transport: transport,
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
	status, detail := probeModelProvider(client, request)
	if recErr := m.diagnostics.Record("connection:"+revision, status, detail); recErr != nil {
		m.logger.Warn("could not persist model connection diagnostic", "error", recErr)
	}
	return m.diagnostics.Get("connection:" + revision), nil
}

func probeModelProvider(client *http.Client, request *http.Request) (string, string) {
	response, err := client.Do(request)
	if err != nil {
		return "error", "Could not reach the configured model provider before the timeout."
	}
	defer response.Body.Close()
	switch {
	case response.StatusCode >= 300 && response.StatusCode < 400:
		return "error", "The configured provider redirected the request; redirects are not followed."
	case response.StatusCode == http.StatusUnauthorized || response.StatusCode == http.StatusForbidden:
		return "error", "The configured provider rejected authentication. Check your API key."
	case response.StatusCode == http.StatusNotFound:
		return "error", "The configured API base URL or model endpoint was not found."
	case response.StatusCode != http.StatusOK:
		return "error", fmt.Sprintf("The configured provider returned HTTP %d. This test was not retried.", response.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(response.Body, (64<<10)+1))
	if err != nil || len(data) > 64<<10 || !utf8.Valid(data) {
		return "error", "The configured provider returned an incomplete or oversized response."
	}
	var message struct {
		ID      string          `json:"id"`
		Content json.RawMessage `json:"content"`
	}
	if json.Unmarshal(data, &message) != nil || (message.ID == "" && len(message.Content) == 0) {
		return "error", "The configured provider returned an unexpected response format."
	}
	return "ready", "Model connection verified with the configured provider."
}
