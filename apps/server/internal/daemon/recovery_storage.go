package daemon

import (
	"context"
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"time"

	"github.com/cofy-x/camp/apps/server/internal/diskspace"
	p "github.com/cofy-x/camp/apps/server/internal/runnerprotocol"
	"golang.org/x/sys/unix"
)

// sampleRecoveryStorage samples private sessions and retained workspaces. Reading
// metadata never grants deletion authority or changes execution readiness.
func sampleRecoveryStorage(ctx context.Context, directory string) (*p.StorageHealth, error) {
	free, err := diskspace.Available(directory)
	if err != nil {
		return nil, err
	}
	retained, complete := recoveryBytes(ctx, directory, 20_000)
	return storageHealth(free, retained, complete)
}
func storageHealth(free, retained int64, complete bool) (*p.StorageHealth, error) {
	budget, minFree := int64(10<<30), diskspace.MinimumFree
	value := &p.StorageHealth{
		Schema:              1,
		ObservedAt:          time.Now().UTC().Format(time.RFC3339Nano),
		Level:               "ok",
		Warnings:            []string{},
		LogicalBytes:        &retained,
		Complete:            complete,
		FreeBytes:           &free,
		RetainedBudgetBytes: &budget,
		MinFreeBytes:        &minFree,
	}
	if retained >= budget {
		value.Level = "warning"
		value.Warnings = append(value.Warnings, "retained-budget-exceeded")
	} else if retained >= budget*8/10 {
		value.Level = "notice"
		value.Warnings = append(value.Warnings, "retained-budget-near")
	}
	if free < minFree {
		value.Level = "warning"
		value.Warnings = append(value.Warnings, "disk-free-low")
	}
	if !complete {
		if value.Level == "ok" {
			value.Level = "notice"
		}
		value.Warnings = append(value.Warnings, "observation-incomplete")
	}
	if err := p.ValidateStorageHealth(value); err != nil {
		return nil, err
	}
	return value, nil
}

// Walk depth first so a large number of session roots still yields a useful
// lower bound. Both trees share a time and entry budget. Limit open handles
// even for an unusually deep retained workspace.
func recoveryBytes(ctx context.Context, directory string, limit int) (int64, bool) {
	root, err := os.OpenRoot(directory)
	if err != nil {
		return 0, false
	}
	defer root.Close()
	var total int64
	var walk func(string, int) bool
	walk = func(name string, depth int) bool {
		if ctx.Err() != nil || depth >= 64 {
			return false
		}
		dir, err := root.OpenFile(name, os.O_RDONLY|unix.O_DIRECTORY|unix.O_NOFOLLOW, 0)
		if err != nil {
			return depth == 0 && errors.Is(err, fs.ErrNotExist)
		}
		defer dir.Close()
		for {
			items, readErr := dir.ReadDir(128)
			for _, item := range items {
				if limit <= 0 || ctx.Err() != nil {
					return false
				}
				limit--
				child := filepath.Join(name, item.Name())
				info, err := root.Lstat(child)
				if err != nil {
					return false
				}
				if info.IsDir() {
					if !walk(child, depth+1) {
						return false
					}
				} else if info.Mode().IsRegular() {
					total += info.Size()
				}
			}
			if readErr != nil {
				return readErr == io.EOF
			}
		}
	}
	workspaces := walk("native-recovery", 0)
	sessions := walk("sessions", 0)
	return total, workspaces && sessions
}
