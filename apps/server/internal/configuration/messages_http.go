package configuration

import (
	"bytes"
	"context"
	"net/http"
	"strings"
)

// AnthropicVersion pins the Messages API protocol version sent to upstream providers.
const AnthropicVersion = "2023-06-01"

// NewMessagesRequest builds a non-retrying POST /v1/messages request carrying
// the Server's private model credentials.
func NewMessagesRequest(ctx context.Context, model Model, body []byte) (*http.Request, error) {
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, strings.TrimRight(model.BaseURL, "/")+"/v1/messages", bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("X-Api-Key", model.APIKey)
	request.Header.Set("Anthropic-Version", AnthropicVersion)
	return request, nil
}

// NewMessagesClient returns an HTTP client configured for bounded, single-shot
// Messages API calls that refuse redirects and disable idle keep-alives.
// Callers must invoke the returned cleanup function when finished.
func NewMessagesClient() (*http.Client, func()) {
	transport := http.DefaultTransport.(*http.Transport).Clone()
	// Reasoning and non-streaming providers can delay headers until generation
	// completes. Request contexts bound connection, headers, and body together.
	transport.ResponseHeaderTimeout = 0
	transport.DisableKeepAlives = true
	client := &http.Client{
		Transport: transport,
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
	return client, transport.CloseIdleConnections
}
