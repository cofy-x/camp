//go:build linux

package execution

import (
	"context"
	"errors"
	"os/exec"
	"testing"
	"time"
)

func TestOutputFailureStopsProcess(t *testing.T) {
	expected := errors.New("storage unavailable")
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	command := exec.Command("/bin/sh", "-c", "printf 'event\\n'; exec sleep 30")
	started := time.Now()
	_, err := RunInstall(ctx, command, func(string) error { return expected })
	if !errors.Is(err, expected) || time.Since(started) > time.Second {
		t.Fatalf("Output failure did not stop promptly: %v", err)
	}
}

func TestCancellationReapsCommand(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	command := exec.Command("/bin/sh", "-c", "printf 'ready\\n'; exec sleep 30")
	_, err := RunInstall(ctx, command, func(string) error { cancel(); return nil })
	if !errors.Is(err, context.Canceled) || command.ProcessState == nil {
		t.Fatalf("Cancellation did not reap process: %v", err)
	}
}

func TestInstallRequiresExplicitPaths(t *testing.T) {
	if _, err := InstallCommand(InstallConfig{NodePath: "/usr/bin/node", ProjectDir: t.TempDir(), CacheDir: t.TempDir(), PnpmPath: "pnpm"}, nil); err == nil {
		t.Fatal("Accepted an ambient package manager")
	}
}
