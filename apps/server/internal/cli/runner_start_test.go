package cli

import (
	"context"
	"errors"
	"io"
	"os"
	"path/filepath"
	"testing"

	"github.com/cofy-x/camp/apps/server/internal/execution"
)

func TestRunnerStartTakesOwnershipBeforeReadingSettings(t *testing.T) {
	directory := t.TempDir()
	lock, err := execution.AcquireLock(directory)
	if err != nil {
		t.Fatal(err)
	}
	defer lock.Close()
	// The owner may still be preparing this registration. A contender must
	// stop at the lock before attempting to interpret any settings.
	if err := os.WriteFile(filepath.Join(directory, "daemon.json"), []byte("{"), 0600); err != nil {
		t.Fatal(err)
	}
	err = runRunner(context.Background(), []string{"run", "--data-dir", directory}, io.Discard)
	if !errors.Is(err, execution.ErrDirectoryInUse) {
		t.Fatalf("expected ownership contention, got %v", err)
	}
}
