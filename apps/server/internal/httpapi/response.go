package httpapi

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"unicode/utf8"

	"github.com/cofy-x/camp/apps/server/internal/rejection"
	"github.com/cofy-x/camp/apps/server/internal/resources"
)

func (a *API) write(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(value); err != nil {
		a.logger.Error("write response", "error", err)
	}
}

func writeError(w http.ResponseWriter, status int, code, message string) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]string{"error": message, "code": code})
}

func (a *API) fail(w http.ResponseWriter, r *http.Request, err error) {
	if r.Context().Err() != nil && (errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded)) {
		return
	}
	code, message := publicError(err)
	if status := errorStatus(code); status != http.StatusInternalServerError {
		writeError(w, status, code, message)
		return
	}
	a.logger.ErrorContext(r.Context(), "request failed", "method", r.Method, "path", r.URL.Path, "error", err)
	writeError(w, http.StatusInternalServerError, "internal_error", "The operation could not be saved. Please try again.")
}

func publicError(err error) (code, message string) {
	var e *rejection.Error
	switch {
	case errors.As(err, &e):
		return e.Code, e.Message
	case errors.Is(err, resources.ErrUploadName):
		return "invalid_upload", resources.ErrUploadName.Error()
	case errors.Is(err, resources.ErrUploadSize):
		return "file_too_large", resources.ErrUploadSize.Error()
	default:
		return "", ""
	}
}

var errorStatusByCode = map[string]int{
	"invalid_repository":   http.StatusBadRequest,
	"invalid_delivery":     http.StatusBadRequest,
	"invalid_project":      http.StatusBadRequest,
	"invalid_memory":       http.StatusBadRequest,
	"invalid_work_item":    http.StatusBadRequest,
	"invalid_subscription": http.StatusBadRequest,
	"invalid_source":       http.StatusBadRequest,
	"invalid_page":         http.StatusBadRequest,
	"invalid_avatar":       http.StatusBadRequest,
	"invalid_task":         http.StatusBadRequest,
	"invalid_intent":       http.StatusBadRequest,
	"invalid_review":       http.StatusBadRequest,
	"invalid_team":         http.StatusBadRequest,
	"invalid_user":         http.StatusBadRequest,
	"invalid_password":     http.StatusBadRequest,
	"invalid_invite":       http.StatusBadRequest,
	"invalid_draft":        http.StatusBadRequest,
	"invalid_cursor":       http.StatusBadRequest,
	"invalid_runner":       http.StatusBadRequest,
	"invalid_import":       http.StatusBadRequest,
	"invalid_artifact":     http.StatusBadRequest,
	"invalid_command":      http.StatusBadRequest,
	"invalid_lease":        http.StatusBadRequest,
	"invalid_result":       http.StatusBadRequest,
	"invalid_wallpaper":    http.StatusBadRequest,
	"invalid_message":      http.StatusBadRequest,
	"invalid_client":       http.StatusBadRequest,
	"invalid_layout":       http.StatusBadRequest,
	"invalid_run":          http.StatusBadRequest,
	"invalid_event":        http.StatusBadRequest,
	"invalid_room":         http.StatusBadRequest,
	"invalid_agent":        http.StatusBadRequest,
	"invalid_resource":     http.StatusBadRequest,
	"invalid_reference":    http.StatusBadRequest,
	"invalid_upload":       http.StatusBadRequest,

	"invalid_credentials": http.StatusUnauthorized,
	"unauthenticated":     http.StatusUnauthorized,

	"forbidden":        http.StatusForbidden,
	"runner_forbidden": http.StatusForbidden,
	"owner_disabled":   http.StatusForbidden,

	"not_found": http.StatusNotFound,

	"repository_exists":           http.StatusConflict,
	"repository_limit":            http.StatusConflict,
	"repository_identity_changed": http.StatusConflict,
	"delivery_source_changed":     http.StatusConflict,
	"source_conflict":             http.StatusConflict,
	"event_decided":               http.StatusConflict,
	"profile_conflict":            http.StatusConflict,
	"username_conflict":           http.StatusConflict,
	"setup_complete":              http.StatusConflict,
	"last_admin":                  http.StatusConflict,
	"work_item_finished":          http.StatusConflict,
	"work_budget_exhausted":       http.StatusConflict,
	"task_pagination_required":    http.StatusConflict,
	"task_finished":               http.StatusConflict,
	"task_busy":                   http.StatusConflict,
	"task_budget_exhausted":       http.StatusConflict,
	"invalid_task_recovery":       http.StatusConflict,
	"question_answered":           http.StatusConflict,
	"review_conflict":             http.StatusConflict,
	"review_finished":             http.StatusConflict,
	"name_conflict":               http.StatusConflict,
	"unavailable":                 http.StatusConflict,
	"revision_conflict":           http.StatusConflict,
	"resource_busy":               http.StatusConflict,
	"work_expired":                http.StatusConflict,
	"connection":                  http.StatusConflict,
	"repository_changed":          http.StatusConflict,
	"project_changed":             http.StatusConflict,
	"rule_changed":                http.StatusConflict,
	"source_changed":              http.StatusConflict,
	"agent_changed":               http.StatusConflict,
	"repair_unavailable":          http.StatusConflict,
	"daily_task_limit":            http.StatusConflict,
	"run_finished":                http.StatusConflict,
	"request_conflict":            http.StatusConflict,
	"request_cancelled":           http.StatusConflict,
	"run_busy":                    http.StatusConflict,
	"agent_unavailable":           http.StatusConflict,
	"resource_conflict":           http.StatusConflict,
	"runner_required":             http.StatusConflict,
	"runner_unavailable":          http.StatusConflict,
	"runner_revision_conflict":    http.StatusConflict,
	"runner_storage_changed":      http.StatusConflict,
	"source_unavailable":          http.StatusConflict,
	"runner_mismatch":             http.StatusConflict,
	"attempt_conflict":            http.StatusConflict,
	"attempt_expired":             http.StatusConflict,
	"attempt_finished":            http.StatusConflict,
	"event_sequence_gap":          http.StatusConflict,
	"stale_attempt":               http.StatusConflict,
	"stale_connection":            http.StatusConflict,
	"stale_lease":                 http.StatusConflict,
	"run_cancelled":               http.StatusConflict,
	"import_expired":              http.StatusConflict,
	"import_finished":             http.StatusConflict,

	"text_too_large": http.StatusRequestEntityTooLarge,
	"file_too_large": http.StatusRequestEntityTooLarge,

	"execution_unavailable": http.StatusServiceUnavailable,
}

// errorStatus keeps protocol choices at the HTTP boundary. Unknown errors
// remain internal failures until their public response has been defined here.
func errorStatus(code string) int {
	if status, ok := errorStatusByCode[code]; ok {
		return status
	}
	return http.StatusInternalServerError
}

func writeJSONAttachment(w http.ResponseWriter, filename string, raw []byte) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Content-Disposition", `attachment; filename="`+filename+`"`)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(raw)
}

func decodeEmpty(w http.ResponseWriter, r *http.Request) bool {
	var in struct{}
	return decode(w, r, &in, 1024)
}

func (a *API) respond(w http.ResponseWriter, r *http.Request, value any, err error) {
	if err != nil {
		a.fail(w, r, err)
		return
	}
	a.write(w, http.StatusOK, value)
}

// decode validates the wire format before exposing an application input.
func decode(w http.ResponseWriter, r *http.Request, value any, limit int64) bool {
	contentType, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || contentType != "application/json" {
		writeError(w, http.StatusUnsupportedMediaType, "invalid_content_type", "Use application/json.")
		return false
	}
	r.Body = http.MaxBytesReader(w, r.Body, limit)
	data, err := io.ReadAll(r.Body)
	if err != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			writeError(w, http.StatusRequestEntityTooLarge, "body_too_large", "The request body is too large.")
		} else {
			writeError(w, http.StatusBadRequest, "invalid_json", "The request body could not be read.")
		}
		return false
	}
	if !utf8.Valid(data) {
		writeError(w, http.StatusBadRequest, "invalid_json", "The request body must use valid UTF-8.")
		return false
	}
	data = bytes.TrimSpace(data)
	if len(data) == 0 || data[0] != '{' {
		writeError(w, http.StatusBadRequest, "invalid_json", "Send one JSON object.")
		return false
	}
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(value); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_json", "The request body is not valid JSON.")
		return false
	}
	var extra any
	if err := decoder.Decode(&extra); err != io.EOF {
		writeError(w, http.StatusBadRequest, "invalid_json", "Send one JSON object.")
		return false
	}
	return true
}
