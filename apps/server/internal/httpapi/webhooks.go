package httpapi

import (
	"io"
	"mime"
	"net/http"
)

type webhookRequestOptions struct {
	Initialized              bool
	UninitializedMessage     string
	BrowserCredentialMessage string
	RequiredSingleHeaders    []string
	RequiredHeadersMessage   string
	OptionalSingleHeaders    []string
	OptionalHeadersMessage   string
	MaxBytes                 int64
	TooLargeMessage          string
}

func (a *API) readWebhookRequest(w http.ResponseWriter, r *http.Request, opts webhookRequestOptions) ([]byte, bool) {
	w.Header().Set("Cache-Control", "no-store")
	if !a.allowTransport(w, r) {
		return nil, false
	}
	for _, header := range []string{"Cookie", "Origin", "Authorization"} {
		if len(r.Header.Values(header)) != 0 {
			writeError(w, 403, "invalid_webhook", opts.BrowserCredentialMessage)
			return nil, false
		}
	}
	if !opts.Initialized {
		writeError(w, 503, "settings_unavailable", opts.UninitializedMessage)
		return nil, false
	}
	for _, header := range opts.RequiredSingleHeaders {
		if len(r.Header.Values(header)) != 1 {
			writeError(w, 400, "invalid_webhook", opts.RequiredHeadersMessage)
			return nil, false
		}
	}
	media, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || media != "application/json" {
		writeError(w, 415, "invalid_webhook", "Use application/json deliveries.")
		return nil, false
	}
	for _, header := range opts.OptionalSingleHeaders {
		if len(r.Header.Values(header)) > 1 {
			writeError(w, 400, "invalid_webhook", opts.OptionalHeadersMessage)
			return nil, false
		}
	}
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, opts.MaxBytes))
	if err != nil {
		writeError(w, 413, "invalid_webhook", opts.TooLargeMessage)
		return nil, false
	}
	return body, true
}
