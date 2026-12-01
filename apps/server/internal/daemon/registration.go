package daemon

import (
	"os"
	"path/filepath"

	"github.com/cofy-x/camp/apps/server/internal/execution"
)

// Registration owns the local Runner directory from configuration load through
// shutdown. Callers close it after the last user of the journal and native state.
type Registration struct {
	Config Config
	lock   *os.File
}

func OpenRegistration(directory string) (*Registration, error) {
	absolute, err := filepath.Abs(directory)
	if err != nil {
		return nil, err
	}
	directory, err = filepath.EvalSymlinks(absolute)
	if err != nil {
		return nil, err
	}
	lock, err := execution.AcquireLock(directory)
	if err != nil {
		return nil, err
	}
	config, err := LoadConfig(directory)
	if err != nil {
		lock.Close()
		return nil, err
	}
	return &Registration{Config: config, lock: lock}, nil
}

func (r *Registration) Close() error { return r.lock.Close() }
