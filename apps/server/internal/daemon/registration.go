package daemon

import (
	"bytes"
	"encoding/json"
	"errors"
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

// OpenSetupRegistration accepts the settings saved by setup before preparing
// host state. The returned owner holds them stable through the final self-test.
func OpenSetupRegistration(expected Config) (*Registration, error) {
	r, err := OpenRegistration(expected.DataDir)
	if err != nil {
		return nil, err
	}
	// Compare exactly the persisted fields. For example, a cleared source map
	// is omitted by the writer and loads back as nil.
	before, expectedErr := json.Marshal(expected)
	current, currentErr := json.Marshal(r.Config)
	if err := errors.Join(expectedErr, currentErr); err != nil {
		r.Close()
		return nil, err
	}
	if !bytes.Equal(current, before) {
		r.Close()
		return nil, errors.New("Runner settings changed before installation. Repeat stopped setup")
	}
	return r, nil
}

// SaveRuntimeSettings retains corrected host and transfer settings before a
// managed installation checks its prerequisites, even when preparation fails.
func (r *Registration) SaveRuntimeSettings(socket, binary, source string) error {
	if !validRuntimeSource(source) {
		return errors.New("Runtime source must be github or server")
	}
	next := r.Config
	next.DockerSocket, next.DockerBinary, next.RuntimeSource = socket, binary, source
	return r.saveInstallationConfig(next)
}

// ActivateBundle saves the prepared bundle while the setup owner holds the
// registration. The saved selection remains available if a later check fails.
func (r *Registration) ActivateBundle(bundle string) error {
	next := r.Config
	next.BundleDir = bundle
	return r.saveInstallationConfig(next)
}

func (r *Registration) saveInstallationConfig(next Config) error {
	if err := saveConfig(next); err != nil {
		return err
	}
	r.Config = next
	return nil
}

// NativeLock is borrowed by native child processes for the owner's lifetime.
func (r *Registration) NativeLock() *os.File { return r.lock }
