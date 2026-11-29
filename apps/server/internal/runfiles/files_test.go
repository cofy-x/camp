package runfiles

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestExactSizeOfRetainedArray(t *testing.T) {
	var b Builder
	if got, _ := json.Marshal(b.Files()); string(got) != "[]" {
		t.Fatalf("empty change list encoded as %s", got)
	}
	// Include escaping, multibyte text, paths and the separator between entries.
	if err := b.Add("猫&file", "added", nil, []byte("\n\t\"")); err != nil {
		t.Fatal(err)
	}
	last := File{Path: "last", Status: "modified", Before: "one"}
	probe, err := json.Marshal(append(b.Files(), last))
	if err != nil {
		t.Fatal(err)
	}
	last.Path += strings.Repeat("x", maxJSONBytes-len(probe))
	if err := b.Add(last.Path, last.Status, []byte(last.Before), nil); err != nil {
		t.Fatal(err)
	}
	encoded, err := json.Marshal(b.Files())
	if err != nil || len(encoded) != maxJSONBytes || Validate(b.Files()) != nil {
		t.Fatalf("exact budget rejected, bytes=%d, err=%v", len(encoded), err)
	}
	if err := b.Add("next", "deleted", []byte("data"), nil); err == nil || len(b.Files()) != 2 {
		t.Fatal("over-budget addition must retain the accepted prefix")
	}
	longer := append([]File(nil), b.Files()...)
	longer[1].After += "x"
	if Validate(longer) == nil {
		t.Fatal("storage accepted one byte beyond the encoded limit")
	}
}

func TestOmissionKeepsSidesOfChange(t *testing.T) {
	for _, status := range []string{"added", "deleted", "modified"} {
		var b Builder
		large := []byte(strings.Repeat("\x01", 128<<10))
		if err := b.Add("a", "added", nil, large); err != nil {
			t.Fatal(err)
		}
		var before, after []byte
		if status != "added" {
			before = large
		}
		if status != "deleted" {
			after = large
		}
		if err := b.Add("b", status, before, after); err != nil {
			t.Fatal(err)
		}
		file := b.Files()[1]
		if (file.Before == "") != (status == "added") || (file.After == "") != (status == "deleted") ||
			(before != nil && !strings.Contains(file.Before, "Preview omitted")) ||
			(after != nil && !strings.Contains(file.After, "Preview omitted")) {
			t.Fatalf("omitted preview lost its %s shape", status)
		}
	}
}
