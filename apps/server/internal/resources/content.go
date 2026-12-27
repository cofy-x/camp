package resources

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"github.com/cofy-x/camp/apps/server/internal/runfiles"
)

// Create provisions a resource without a source directory or native runtime.
// Its canonical empty Git revision is materialized only before the first capture.
func (manager *Manager) Create(ctx context.Context, id string) (ImportResult, error) {
	manager.mu.Lock()
	defer manager.mu.Unlock()
	if err := ctx.Err(); err != nil {
		return ImportResult{}, err
	}
	repository, err := manager.repository(id)
	if err != nil {
		return ImportResult{}, err
	}
	if _, err := os.Lstat(repository); !errors.Is(err, os.ErrNotExist) {
		return ImportResult{}, errors.New("The resource already exists or cannot be accessed")
	}
	if err := os.MkdirAll(manager.root, 0700); err != nil {
		return ImportResult{}, err
	}
	temporary, err := os.MkdirTemp(manager.root, ".import-")
	if err != nil {
		return ImportResult{}, err
	}
	defer os.RemoveAll(temporary)
	if err := os.WriteFile(filepath.Join(temporary, emptyResourceMarker), []byte(EmptyRevision+"\n"), 0600); err != nil {
		return ImportResult{}, err
	}
	if err := ctx.Err(); err != nil {
		return ImportResult{}, err
	}
	if err := os.Rename(temporary, repository); err != nil {
		return ImportResult{}, err
	}
	return ImportResult{Commit: EmptyRevision}, nil
}

func (manager *Manager) ListFiles(ctx context.Context, id, commit string) ([]string, error) {
	repository, err := manager.repository(id)
	if err != nil {
		return nil, err
	}
	files, err := listCommit(ctx, repository, commit)
	if err != nil {
		return nil, err
	}
	names := make([]string, 0, len(files))
	for name := range files {
		names = append(names, name)
	}
	slices.Sort(names)
	return names, nil
}

func (manager *Manager) ReadFile(ctx context.Context, id, commit, name string) ([]byte, error) {
	if !validPath(name) || filepath.ToSlash(name) != name {
		return nil, errors.New("The resource file path is invalid")
	}
	repository, err := manager.repository(id)
	if err != nil {
		return nil, err
	}
	files, err := listCommit(ctx, repository, commit)
	if err != nil {
		return nil, err
	}
	file, ok := files[name]
	if !ok {
		return nil, os.ErrNotExist
	}
	return readBlob(ctx, repository, file.object)
}

// ChangedPaths compares immutable Git entries including the executable bit.
// Only metadata for a bounded result page is needed. Never diff truncated
// previews or treat an Agent's declared paths as evidence of a write.
func (manager *Manager) ChangedPaths(ctx context.Context, id, base, result string, limit int) ([]runfiles.Change, error) {
	repository, err := manager.repository(id)
	if err != nil {
		return nil, err
	}
	before, err := listCommit(ctx, repository, base)
	if err != nil {
		return nil, err
	}
	after, err := listCommit(ctx, repository, result)
	if err != nil {
		return nil, err
	}
	changes := make([]runfiles.Change, 0)
	for path, entry := range after {
		old, exists := before[path]
		if !exists {
			changes = append(changes, runfiles.Change{Path: path, Status: "added"})
		} else if old != entry {
			changes = append(changes, runfiles.Change{Path: path, Status: "modified"})
		}
	}
	for path := range before {
		if _, exists := after[path]; !exists {
			changes = append(changes, runfiles.Change{Path: path, Status: "deleted"})
		}
	}
	slices.SortFunc(changes, func(a, b runfiles.Change) int {
		if a.Status == "deleted" && b.Status != "deleted" {
			return 1
		}
		if a.Status != "deleted" && b.Status == "deleted" {
			return -1
		}
		return strings.Compare(a.Path, b.Path)
	})
	return changes[:min(limit, len(changes))], nil
}
