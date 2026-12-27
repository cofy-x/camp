package daemon

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"testing"
)

func TestRecoveryStorageIncludesSessionsWithinOneBudget(t *testing.T) {
	root := t.TempDir()
	write := func(name string) {
		t.Helper()
		path := filepath.Join(root, name)
		if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte("data"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	for i := range 10 {
		write(fmt.Sprintf("sessions/%d/session.jsonl", i))
	}
	write("operations/live")
	write("layerfs/cache")
	if err := os.Symlink("../operations", filepath.Join(root, "sessions", "link")); err != nil {
		t.Fatal(err)
	}
	// A Linux Runner may have no retained Mac workspaces at all.
	h, err := sampleRecoveryStorage(t.Context(), root)
	if err != nil || !h.Complete || *h.LogicalBytes != 40 {
		t.Fatal(h, err)
	}
	write("native-recovery/old")
	if n, ok := recoveryBytes(t.Context(), root, 22); !ok || n != 44 {
		t.Fatal(n, ok)
	}
	if n, ok := recoveryBytes(t.Context(), root, 21); ok || n < 40 {
		t.Fatal("the two roots must share the entry limit", n, ok)
	}
	if n, ok := recoveryBytes(t.Context(), root, 4); ok || n < 8 {
		t.Fatal("a partial scan lost all session sizes", n, ok)
	}
}

func TestRecoveryStorageBoundsOpenDirectories(t *testing.T) {
	root := t.TempDir()
	dir := filepath.Join(root, "native-recovery")
	for range 64 {
		dir = filepath.Join(dir, "d")
	}
	if err := os.MkdirAll(dir, 0700); err != nil {
		t.Fatal(err)
	}
	if n, ok := recoveryBytes(t.Context(), root, 100); ok || n != 0 {
		t.Fatal(n, ok)
	}
}

func TestRecoveryStorageIsBoundedAndNeverFollowsLinks(t *testing.T) {
	root := t.TempDir()
	health, err := sampleRecoveryStorage(t.Context(), root)
	if err != nil || !health.Complete || *health.LogicalBytes != 0 || health.FreeBytes == nil {
		t.Fatal(health, err)
	}
	dir := filepath.Join(root, "native-recovery", "interrupted")
	if err := os.MkdirAll(dir, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "message"), []byte("data"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(root, filepath.Join(dir, "link")); err != nil {
		t.Fatal(err)
	}
	if n, ok := recoveryBytes(t.Context(), root, 3); !ok || n != 4 {
		t.Fatal(n, ok)
	}
	if _, ok := recoveryBytes(t.Context(), root, 1); ok {
		t.Fatal("partial scan reported complete")
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, ok := recoveryBytes(ctx, root, 3); ok {
		t.Fatal("cancelled scan reported complete")
	}
}
