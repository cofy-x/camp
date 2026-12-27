// Package runfiles owns the bounded changed-file previews retained with a Run.
package runfiles

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"path"
	"strings"
	"unicode/utf8"
)

const maxJSONBytes = 1 << 20

// Change is the relative path and net effect between two immutable trees.
type Change struct {
	Path   string `json:"path"`
	Status string `json:"status"`
}

type File struct {
	Path   string `json:"path"`
	Status string `json:"status"`
	Before string `json:"before"`
	After  string `json:"after"`
}

// Validate checks the preview list before storage saves a Run snapshot.
func Validate(files []File) error {
	if files == nil {
		files = []File{}
	}
	encoded, err := json.Marshal(files)
	if err != nil || len(encoded) > maxJSONBytes {
		return errors.New("The result files exceed the storage limit.")
	}
	for _, f := range files {
		if f.Path == "" || path.IsAbs(f.Path) || path.Clean(f.Path) != f.Path || f.Path == ".." || strings.HasPrefix(f.Path, "../") || strings.ContainsAny(f.Path, "\\\x00") {
			return errors.New("The result file path is invalid.")
		}
	}
	return nil
}

// Builder accounts for the encoded JSON array as previews are appended in path order.
type Builder struct {
	files     []File
	itemBytes int
}

func (b *Builder) Files() []File {
	if b.files == nil {
		return []File{}
	}
	return b.files
}

func (b *Builder) append(file File) bool {
	encoded, err := json.Marshal(file)
	// One comma per existing item, plus the two array brackets.
	if err != nil || b.itemBytes+len(encoded)+len(b.files)+2 > maxJSONBytes {
		return false
	}
	b.files = append(b.files, file)
	b.itemBytes += len(encoded)
	return true
}

func (b *Builder) Add(name, status string, before, after []byte) error {
	item := File{Path: name, Status: status, Before: preview(before), After: preview(after)}
	if b.append(item) {
		return nil
	}
	const omitted = "[Preview omitted; complete content is included in the patch]"
	if status != "added" {
		item.Before = omitted
	}
	if status != "deleted" {
		item.After = omitted
	}
	if !b.append(item) {
		return errors.New("Changed file paths exceed 1 MiB; the displayable portion has been retained")
	}
	return nil
}

func preview(content []byte) string {
	if !utf8.Valid(content) || bytes.IndexByte(content, 0) >= 0 {
		return fmt.Sprintf("[Binary file: %d bytes; complete content is included in the patch]", len(content))
	}
	const limit = 128 << 10
	if len(content) > limit {
		end := limit
		for !utf8.Valid(content[:end]) {
			end--
		}
		return string(content[:end]) + "\n[Preview truncated; complete content is included in the patch]"
	}
	return string(content)
}
