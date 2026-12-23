package daemon

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"

	"github.com/cofy-x/camp/apps/server/internal/execution"
	"github.com/cofy-x/camp/apps/server/internal/nativeexecutor"
)

// Registration owns the local Runner directory from configuration load through
// shutdown. Callers close it after the last user of the journal and native state.
type Registration struct {
	Config Config
	lock   *os.File
}

func OpenRegistration(directory string) (*Registration, error) {
	r, err := lockRegistration(directory)
	if err != nil {
		return nil, err
	}
	r.Config, err = LoadConfig(r.Config.DataDir)
	if err != nil {
		r.Close()
		return nil, err
	}
	return r, nil
}

func lockRegistration(directory string) (*Registration, error) {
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
	return &Registration{Config: Config{DataDir: directory}, lock: lock}, nil
}

func (r *Registration) Close() error { return r.lock.Close() }

// BeginSetup compares the registration used for preflight before enrollment.
// A nil expected snapshot means the caller observed a new directory.
// The owner holds the directory until setup has published its final observation.
func BeginSetup(ctx context.Context, requested Config, expected *Config, token string) (*Registration, error) {
	if err := os.MkdirAll(requested.DataDir, 0700); err != nil {
		return nil, err
	}
	r, err := lockRegistration(requested.DataDir)
	if err != nil {
		return nil, err
	}
	current, err := LoadConfig(r.Config.DataDir)
	var saved *Config
	if err == nil {
		saved = &current
	} else if !errors.Is(err, os.ErrNotExist) {
		r.Close()
		return nil, err
	} else if _, err := os.Lstat(filepath.Join(r.Config.DataDir, "journal.sqlite")); !errors.Is(err, os.ErrNotExist) {
		r.Close()
		return nil, errors.New("Cannot create a Runner identity over an existing or unreadable journal")
	}
	if err := matchSetupConfig(expected, saved); err != nil {
		r.Close()
		return nil, err
	}
	requested.DataDir = r.Config.DataDir
	r.Config, err = join(ctx, requested, saved, token)
	if err != nil {
		r.Close()
		return nil, err
	}
	return r, nil
}

func matchSetupConfig(expected, current *Config) error {
	// The persisted form accounts for omitted empty maps/slices and excludes
	// host-only fields. A missing file and a saved empty object are distinct.
	before, expectedErr := json.Marshal(expected)
	after, currentErr := json.Marshal(current)
	if err := errors.Join(expectedErr, currentErr); err != nil {
		return err
	}
	if !bytes.Equal(before, after) {
		return errors.New("Runner settings changed before enrollment. Repeat stopped setup")
	}
	return nil
}

// SaveRuntimeSettings pins the source tree and Node executable independently
// of the working directory and PATH of a later service or foreground run.
func (r *Registration) SaveRuntimeSettings(root, node, socket string) error {
	if !filepath.IsAbs(socket) || (r.Config.Executor == "native" && (!filepath.IsAbs(root) || !filepath.IsAbs(node))) {
		return errors.New("Runner runtime paths must be absolute")
	}
	next := r.Config
	next.SourceRoot, next.NodePath, next.DockerSocket = root, node, socket
	return r.save(next)
}

func (r *Registration) save(next Config) error {
	// Both grants are omitted when empty. Bind observations to the same values
	// the next startup will load from the saved configuration.
	if len(next.Sources) == 0 {
		next.Sources = nil
	}
	if len(next.ToolRoots) == 0 {
		next.ToolRoots = nil
	}
	if err := saveConfig(next); err != nil {
		return err
	}
	r.Config = next
	return nil
}

// NativeConfig binds the runtime to the directory owner for setup probes and
// execution. Only native descendants inherit the lock.
func (r *Registration) NativeConfig(runtime nativeexecutor.Config) nativeexecutor.Config {
	runtime.Lock = r.lock
	runtime.ToolRoots = append([]string(nil), r.Config.ToolRoots...)
	return runtime
}
