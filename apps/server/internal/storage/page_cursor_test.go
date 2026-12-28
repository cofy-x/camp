package storage

import (
	"encoding/base64"
	"testing"
)

func TestCanonicalPageCursorJSON(t *testing.T) {
	for _, tc := range []struct {
		name       string
		exactToken bool
		wire       string
		decode     func(string) error
	}{
		{"work list", false, `{"v":1,"u":"actor","s":"mine","k":"active","r":"","t":2,"p":0,"b":1}`, func(raw string) error {
			_, err := decodeWorkListCursor(raw, workListCursor{Actor: "actor", Scope: "mine", View: "active"})
			return err
		}},
		{"review list", false, `{"v":1,"u":"actor","s":"scope","t":"2026-01-01T00:00:00Z","i":"review"}`, func(raw string) error {
			_, err := decodeReviewListCursor(raw, reviewListCursor{Actor: "actor", Scope: "scope"})
			return err
		}},
		{"review events", false, `{"v":1,"u":"actor","r":"review","t":2,"b":1}`, func(raw string) error {
			_, err := decodeReviewEventCursor(raw, reviewEventCursor{Actor: "actor", Review: "review"})
			return err
		}},
		{"attention", true, `{"v":1,"actor":"actor","room":"","kind":"all","priority":0,"createdAt":"2026-01-01T00:00:00Z","id":"task:t1"}`, func(raw string) error {
			_, err := decodeAttentionCursor(raw, attentionCursor{ActorID: "actor", Kind: "all"})
			return err
		}},
		{"inbox", true, `{"actor":"actor","createdAt":"2026-01-01T00:00:00Z","id":"notice"}`, func(raw string) error {
			_, err := decodeInboxCursor(raw, "actor")
			return err
		}},
		{"work history", false, `{"v":1,"w":"work","k":"evidence","a":1,"t":2}`, func(raw string) error {
			_, err := decodeWorkHistoryCursor(raw, "work", "evidence")
			return err
		}},
		{"room run timeline", false, `{"room":"room","at":"2026-01-01T00:00:00Z","id":"run-1","throughAt":"2026-01-02T00:00:00Z","throughId":"run-2"}`, func(raw string) error {
			_, err := decodeRoomRunTimelineCursor(raw, "room")
			return err
		}},
		{"task runs", false, `{"task":"task","at":"2026-01-01T00:00:00Z","id":"run-1"}`, func(raw string) error {
			_, err := decodeTaskRunCursor(raw, "task")
			return err
		}},
		{"automation deliveries", false, `{"task":"task","at":"2026-01-01T00:00:00Z","id":"delivery-1"}`, func(raw string) error {
			_, err := decodeAutomationDeliveryCursor(raw, "task")
			return err
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			token := func(data string) string { return base64.RawURLEncoding.EncodeToString([]byte(data)) }
			if err := tc.decode(token(tc.wire)); err != nil {
				t.Fatal("retained cursor rejected", err)
			}
			// Raw URL decoding ignores line breaks unless the reader also
			// compares the original base64 spelling with the emitted token.
			err := tc.decode(token(tc.wire) + "\n")
			if tc.exactToken {
				requireCode(t, err, "invalid_page")
			} else if err != nil {
				t.Fatal("historical base64 spelling rejected", err)
			}
			for _, invalid := range []string{" " + tc.wire, tc.wire + "{}", `{"extra":false,` + tc.wire[1:]} {
				requireCode(t, tc.decode(token(invalid)), "invalid_page")
			}
		})
	}
}
