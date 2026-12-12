package storage

import (
	"encoding/json"
	"testing"
)

func TestCursorPageRowsMatchEncodedPageAtTheByteBoundary(t *testing.T) {
	first := ReviewEvent{Comment: "<&>難"}
	second := ReviewEvent{Comment: "\"\n"}
	full := ReviewEventPage{Events: []ReviewEvent{first, second}, Through: 123, Cursor: "frontier"}
	wire, err := json.Marshal(full)
	if err != nil {
		t.Fatal(err)
	}
	const reserve = 97
	for _, trim := range []int{0, 1} {
		page := full
		page.Events = []ReviewEvent{}
		rows, err := newCursorPageRows(page, &page.Events, len(wire)+1+reserve-trim, reserve, "Oversized.")
		if err != nil {
			t.Fatal(err)
		}
		if fits, err := rows.append(first); !fits || err != nil {
			t.Fatal("first row", fits, err)
		}
		fits, err := rows.append(second)
		if err != nil || fits != (trim == 0) || len(page.Events) != 2-trim {
			t.Fatalf("trim=%d: second row accepted=%t, rows=%d, err=%v", trim, fits, len(page.Events), err)
		}
	}
	page := ReviewEventPage{Events: []ReviewEvent{}}
	rows, err := newCursorPageRows(page, &page.Events, 1, 0, "Oversized.")
	if err != nil {
		t.Fatal(err)
	}
	_, err = rows.append(first)
	requireCode(t, err, "invalid_page")
	if len(page.Events) != 0 {
		t.Fatal("oversized original entered the page")
	}
}
