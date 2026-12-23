package nativeexecutor

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"os"
	"path/filepath"
	"sync"

	"github.com/cofy-x/camp/apps/server/internal/dsh"
	"github.com/cofy-x/camp/apps/server/internal/execution"
	"github.com/cofy-x/camp/apps/server/internal/layerfs"
)

type layerRuntime struct {
	config      Config
	layer       *layerfs.Runtime
	helper      []byte
	mu          sync.Mutex
	unavailable error
	projects    map[string]*preparedUsage
	clock       uint64
	fingerprint string
}

func openLayerRuntime(ctx context.Context, config Config) (*layerRuntime, error) {
	if config.LayerFSRuntimeDir == "" {
		return nil, errors.New("Install the pinned LayerFS runtime before starting this Runner")
	}
	runtimeDir, err := filepath.Abs(config.LayerFSRuntimeDir)
	if err != nil {
		return nil, err
	}
	if err = os.MkdirAll(config.DataDir, 0700); err != nil {
		return nil, err
	}
	helper, err := os.ReadFile(config.SandboxHelper)
	if err != nil {
		return nil, err
	}
	if len(helper) == 0 {
		return nil, errors.New("The sandbox helper is empty")
	}
	dshIdentity, err := dsh.RuntimeIdentity(ctx, config.RuntimeDir, config.NodePath)
	if err != nil {
		return nil, err
	}
	if err = execution.Available(ctx, config.NodePath, config.Lock); err != nil {
		return nil, err
	}
	layer, err := layerfs.Open(ctx, layerfs.Config{
		RuntimeDir: runtimeDir, DataRoot: config.DataDir, Home: filepath.Join(config.DataDir, "layerfs"), Docker: config.DockerSocket,
	})
	if err != nil {
		return nil, err
	}
	fingerprintHash := sha256.New()
	_, _ = fingerprintHash.Write(helper)
	_, _ = fingerprintHash.Write([]byte(dshIdentity))
	_, _ = fingerprintHash.Write([]byte(layer.Identity()))
	_, _ = fingerprintHash.Write([]byte("camp-coordination-v1"))
	return &layerRuntime{config: config, layer: layer, helper: helper, projects: map[string]*preparedUsage{}, fingerprint: hex.EncodeToString(fingerprintHash.Sum(nil))}, nil
}

func (e *layerRuntime) Fingerprint() string { return e.fingerprint }
func (e *layerRuntime) Close() error        { return e.layer.Close() }

func (e *layerRuntime) Ready() error { e.mu.Lock(); defer e.mu.Unlock(); return e.unavailable }
func (e *layerRuntime) unsafe(err error) {
	if err == nil {
		return
	}
	e.mu.Lock()
	e.unavailable = err
	e.mu.Unlock()
}
