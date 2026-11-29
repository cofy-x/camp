package storage

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
)

type pagePosition interface {
	attentionCursor | inboxCursor | reviewEventCursor | reviewListCursor | workListCursor |
		workHistoryCursor | roomRunTimelineCursor | roomTaskPosition | automationDeliveryCursor | taskRunCursor
}

// Storage page positions contain only JSON scalar fields. Field names and order
// belong to the individual page, so previously issued cursors keep their bytes.
func encodePageCursor[T pagePosition](position T) string {
	raw, err := json.Marshal(position)
	if err != nil {
		panic(err)
	}
	return base64.RawURLEncoding.EncodeToString(raw)
}

type pageCursorForm int

const (
	canonicalCursorJSON pageCursorForm = iota
	canonicalCursorToken
)

// Some readers require exact JSON bytes and others also require the base64
// spelling produced by the writer. Both reject extra, missing and repeated
// fields by comparing the complete decoded JSON to its typed representation.
func (form pageCursorForm) decode(token string, maxBytes int, position any) bool {
	if len(token) > maxBytes {
		return false
	}
	raw, err := base64.RawURLEncoding.DecodeString(token)
	if err != nil || (form == canonicalCursorToken && base64.RawURLEncoding.EncodeToString(raw) != token) {
		return false
	}
	if err := json.Unmarshal(raw, position); err != nil {
		return false
	}
	canonical, err := json.Marshal(position)
	return err == nil && bytes.Equal(raw, canonical)
}
