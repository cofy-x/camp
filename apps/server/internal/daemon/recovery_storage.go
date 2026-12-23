package daemon

import (
	"context"
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"time"

	p "github.com/cofy-x/camp/apps/server/internal/runnerprotocol"
	"golang.org/x/sys/unix"
)

// sampleRecoveryStorage samples the Mac Runner's retained recovery trees. Reading
// metadata never grants deletion authority or changes execution readiness.
func sampleRecoveryStorage(ctx context.Context, directory string) (*p.StorageHealth, error) {
	var disk unix.Statfs_t
	if err := unix.Statfs(directory, &disk); err != nil {
		return nil, err
	}
	free := int64(disk.Bavail) * int64(disk.Bsize)
	retained, complete := recoveryBytes(ctx, directory, 20_000)
	budget, minFree := int64(10<<30), int64(2<<30)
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

// Read small batches so a directory with many files cannot consume the
// monitor's entire entry budget before the first cancellation check.
func recoveryBytes(ctx context.Context, directory string, limit int) (int64, bool) {
	root, err := os.OpenRoot(directory)
	if err != nil {
		return 0, false
	}
	defer root.Close()
	var total int64
	pending := []string{"native-recovery"}
	for len(pending) > 0 {
		if ctx.Err() != nil {
			return total, false
		}
		name := pending[len(pending)-1]
		pending = pending[:len(pending)-1]
		dir, err := root.OpenFile(name, os.O_RDONLY|unix.O_DIRECTORY|unix.O_NOFOLLOW, 0)
		if err != nil {
			return total, name == "native-recovery" && errors.Is(err, fs.ErrNotExist)
		}
		for {
			items, readErr := dir.ReadDir(128)
			for _, item := range items {
				if limit == 0 || ctx.Err() != nil {
					dir.Close()
					return total, false
				}
				limit--
				child := filepath.Join(name, item.Name())
				info, err := root.Lstat(child)
				if err != nil {
					dir.Close()
					return total, false
				}
				if info.IsDir() {
					pending = append(pending, child)
				} else if info.Mode().IsRegular() {
					total += info.Size()
				}
			}
			if readErr != nil {
				dir.Close()
				if readErr != io.EOF {
					return total, false
				}
				break
			}
		}
	}
	return total, true
}
