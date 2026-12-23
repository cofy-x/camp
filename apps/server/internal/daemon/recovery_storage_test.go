package daemon

import (
	"context"
	"os"
	"path/filepath"
	"testing"
)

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
