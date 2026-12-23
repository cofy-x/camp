//go:build linux

package layerfs

import (
	"archive/tar"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestRuntimeNativeLifecycle(t *testing.T) {
	runtimeDir := os.Getenv("CAMP_TEST_LAYERFS_RUNTIME")
	if runtimeDir == "" {
		t.Skip("Set CAMP_TEST_LAYERFS_RUNTIME to the installed LayerFS runtime directory")
	}
	root := t.TempDir()
	source := filepath.Join(root, "source")
	if err := os.Mkdir(source, 0700); err != nil {
		t.Fatal(err)
	}
	original := bytes.Repeat([]byte{0, 1, 2, 128, 254, 255}, 10000)
	if err := os.WriteFile(filepath.Join(source, "binary.dat"), original, 0600); err != nil {
		t.Fatal(err)
	}
	dependency := filepath.Join(source, "node_modules/.pnpm/example@1.0.0/node_modules/example")
	if err := os.MkdirAll(dependency, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dependency, "index.js"), []byte("module.exports = 42;\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(".pnpm/example@1.0.0/node_modules/example", filepath.Join(source, "node_modules/example")); err != nil {
		t.Fatal(err)
	}
	manifest := `{"name":"native-probe","scripts":{"test":"node -e \"if(require('example')!==42) throw new Error('dependency failed')\""}}`
	if err := os.WriteFile(filepath.Join(source, "package.json"), []byte(manifest), 0600); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	defer cancel()
	runtime, err := Open(ctx, Config{RuntimeDir: runtimeDir, DataRoot: root, Home: filepath.Join(root, "home"), MaxArchiveBytes: 128 << 10})
	if err != nil {
		t.Fatal(err)
	}
	if other, err := Open(ctx, runtime.config); err == nil {
		_ = other.Close()
		t.Fatal("A second runtime acquired this home")
	}
	var projectID string
	var workspaces []Workspace
	t.Cleanup(func() {
		cleanupCtx, stop := context.WithTimeout(context.Background(), 45*time.Second)
		defer stop()
		for _, workspace := range workspaces {
			if err := runtime.CloseWorkspace(cleanupCtx, workspace.WorkspaceID, true); err != nil {
				t.Error(err)
			}
		}
		if projectID != "" {
			if err := runtime.RemoveProject(cleanupCtx, projectID); err != nil {
				t.Error(err)
			}
		}
		if err := runtime.Close(); err != nil {
			t.Error(err)
		}
	})
	prepared, err := runtime.Prepare(ctx, PrepareRequest{SourceDir: source, BaselineKey: "runtime-native-binary-v1"})
	if err != nil {
		t.Fatal(err)
	}
	projectID = prepared.ProjectID
	for _, runID := range []string{"writer", "reader"} {
		workspace, err := runtime.Create(ctx, CreateRequest{ProjectID: projectID, RunID: runID})
		if err != nil {
			t.Fatal(err)
		}
		workspaces = append(workspaces, workspace)
	}
	if workspaces[0].ContainerID == workspaces[1].ContainerID || workspaces[0].UID <= 0 || workspaces[0].GID <= 0 {
		t.Fatal("Runs did not receive distinct non-root Sandbox identities")
	}
	docker := runtime.Docker
	firstID, secondID := workspaces[0].ContainerID, workspaces[1].ContainerID
	var command struct {
		Image      string
		Mounts     []struct{ Destination string }
		HostConfig struct {
			NetworkMode string
			Privileged  bool
			Devices     []any
		}
	}
	if err := docker.json(ctx, "GET", "/containers/"+firstID+"/json", nil, &command); err != nil {
		t.Fatal(err)
	}
	if command.Image != runtime.install.CommandImage || command.HostConfig.NetworkMode != "none" || command.HostConfig.Privileged || len(command.HostConfig.Devices) != 0 || len(command.Mounts) != 1 || command.Mounts[0].Destination != workspaces[0].MountPath {
		t.Fatalf("Unexpected command isolation: %+v", command)
	}
	user := fmt.Sprintf("%d:%d", workspaces[0].UID, workspaces[0].GID)
	var output bytes.Buffer
	code, err := docker.Exec(ctx, firstID, user, []string{"/bin/sh", "-c", "cd \"$1\" && test \"$(pnpm --version)\" = 12.11.2 && pnpm run test", "camp-native-test", workspaces[0].MountPath}, &output, &output)
	if err != nil || code != 0 {
		t.Fatalf("pnpm or imported relative dependency symlink failed: %d %v %s", code, err, output.String())
	}
	code, err = docker.Exec(ctx, firstID, user, []string{"/bin/sh", "-c", "printf 'A short memo.\\n' > \"$1/memo.md\"", "camp-native-test", workspaces[0].MountPath}, &output, &output)
	if err != nil || code != 0 {
		t.Fatalf("write failed: %d %v %s", code, err, output.String())
	}
	code, err = docker.Exec(ctx, secondID, user, []string{"/bin/test", "!", "-e", workspaces[1].MountPath + "/memo.md"}, &output, &output)
	if err != nil || code != 0 {
		t.Fatalf("workspace write escaped into another Run: %d %v", code, err)
	}
	checkpoint, err := runtime.Checkpoint(ctx, workspaces[0].WorkspaceID, "Save the native runtime memo")
	if err != nil || checkpoint.Kind != "Committed" || checkpoint.Head == "" {
		t.Fatalf("checkpoint failed: %+v %v", checkpoint, err)
	}
	same, err := runtime.Checkpoint(ctx, workspaces[0].WorkspaceID, "Keep the same checkpoint")
	if err != nil || same.Kind != "UpToDate" || same.Head != checkpoint.Head {
		t.Fatalf("Unchanged checkpoint: %+v %v", same, err)
	}
	if _, err := runtime.Create(ctx, CreateRequest{ProjectID: projectID, RunID: "writer"}); err == nil {
		t.Fatal("A duplicate attempt was admitted")
	}
	if err := runtime.RemoveProject(ctx, projectID); err == nil {
		t.Fatal("An active project was evicted")
	}
	archive, err := runtime.ExportWithPolicy(ctx, workspaces[0].WorkspaceID, filepath.Join(root, "result.tar"), []string{"node_modules"})
	if err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(archive.ArchivePath)
	if err != nil {
		t.Fatal(err)
	}
	hash := sha256.Sum256(data)
	if archive.Bytes != int64(len(data)) || archive.SHA256 != hex.EncodeToString(hash[:]) {
		t.Fatal("archive receipt does not match its bytes")
	}
	reader := tar.NewReader(bytes.NewReader(data))
	entries := make(map[string][]byte)
	for {
		header, err := reader.Next()
		if err == io.EOF {
			break
		}
		if err != nil {
			t.Fatal(err)
		}
		if header.Typeflag == tar.TypeReg {
			entries[header.Name], err = io.ReadAll(reader)
			if err != nil {
				t.Fatal(err)
			}
		}
	}
	if !bytes.Equal(entries["./binary.dat"], original) || string(entries["./memo.md"]) != "A short memo.\n" {
		t.Fatal("export changed file bytes")
	}
	if _, ok := entries["./node_modules/.pnpm/example@1.0.0/node_modules/example/index.js"]; ok {
		t.Fatal("environment-managed dependencies were included in the resource export")
	}
	if _, err := os.Stat(filepath.Join(source, "memo.md")); !os.IsNotExist(err) {
		t.Fatal("the source directory was modified")
	}
	if _, err := runtime.Export(ctx, workspaces[0].WorkspaceID, archive.ArchivePath); err == nil {
		t.Fatal("export overwrote an existing archive")
	}
	unchanged, err := os.ReadFile(archive.ArchivePath)
	if err != nil || !bytes.Equal(data, unchanged) {
		t.Fatal("a rejected export removed or changed the existing archive")
	}
	code, err = docker.Exec(ctx, firstID, user, []string{"/bin/sh", "-c", "head -c 262144 /dev/zero > \"$1/large.bin\"", "camp-native-test", workspaces[0].MountPath}, &output, &output)
	if err != nil || code != 0 {
		t.Fatalf("large output fixture failed: %d %v", code, err)
	}
	failedArchive := filepath.Join(root, "over-budget.tar")
	_, err = runtime.ExportWithPolicy(ctx, workspaces[0].WorkspaceID, failedArchive, []string{"node_modules"})
	if !errors.Is(err, ErrArchiveLimit) {
		t.Fatalf("oversize archive was not rejected: %v", err)
	}
	if _, err := os.Stat(failedArchive); !os.IsNotExist(err) {
		t.Fatal("a partial archive survived the failed export")
	}
	if err := docker.Stop(ctx, firstID, 0); err != nil {
		t.Fatalf("failed export Sandbox could not be stopped: %v", err)
	}
}

func TestRuntimeNativeResetDiscardsCrashStateAndPreservesOtherHome(t *testing.T) {
	runtimeDir := os.Getenv("CAMP_TEST_LAYERFS_RUNTIME")
	if runtimeDir == "" {
		t.Skip("Set CAMP_TEST_LAYERFS_RUNTIME to the installed LayerFS runtime directory")
	}
	root := t.TempDir()
	source := filepath.Join(root, "source")
	if err := os.Mkdir(source, 0700); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	defer cancel()
	configA := Config{RuntimeDir: runtimeDir, DataRoot: root, Home: filepath.Join(root, "home-a")}
	configB := Config{RuntimeDir: runtimeDir, DataRoot: root, Home: filepath.Join(root, "home-b")}
	a, err := Open(ctx, configA)
	if err != nil {
		t.Fatal(err)
	}
	b, err := Open(ctx, configB)
	if err != nil {
		_ = a.Close()
		t.Fatal(err)
	}
	var projectA, projectB string
	var workspaceB Workspace
	t.Cleanup(func() {
		cleanupCtx, stop := context.WithTimeout(context.Background(), time.Minute)
		defer stop()
		if workspaceB.WorkspaceID != "" {
			if err := b.CloseWorkspace(cleanupCtx, workspaceB.WorkspaceID, true); err != nil {
				t.Error(err)
			}
		}
		if projectB != "" {
			if err := b.RemoveProject(cleanupCtx, projectB); err != nil {
				t.Error(err)
			}
		}
		_ = b.Close()
		_ = a.Close()
		// Reopen without Store access and finish cleanup if an assertion failed.
		fresh, err := Open(cleanupCtx, configA)
		if err != nil {
			t.Error(err)
			return
		}
		_ = fresh.Close()
	})
	for index, runtime := range []*Runtime{a, b} {
		prepared, err := runtime.Prepare(ctx, PrepareRequest{SourceDir: source, BaselineKey: "same-baseline-different-home"})
		if err != nil {
			t.Fatal(err)
		}
		if index == 0 {
			projectA = prepared.ProjectID
		} else {
			projectB = prepared.ProjectID
		}
	}
	if projectA != projectB {
		t.Fatal("the test must exercise identical project IDs in different private homes")
	}
	first, err := a.Create(ctx, CreateRequest{ProjectID: projectA, RunID: "receipt-lost"})
	if err != nil {
		t.Fatal(err)
	}
	second, err := a.Create(ctx, CreateRequest{ProjectID: projectA, RunID: "daemon-stopped"})
	if err != nil {
		t.Fatal(err)
	}
	workspaceB, err = b.Create(ctx, CreateRequest{ProjectID: projectB, RunID: "unrelated"})
	if err != nil {
		t.Fatal(err)
	}
	docker := b.Docker
	if err := docker.Stop(ctx, second.ContainerID, 0); err != nil {
		t.Fatal(err)
	}
	// Simulate abrupt Runner death without graceful workspace cleanup.
	if err := a.lock.Close(); err != nil {
		t.Fatal(err)
	}
	a.Docker.Close()
	fresh, err := Open(ctx, configA)
	if err != nil {
		t.Fatal(err)
	}
	a = fresh
	var state containerState
	if err := docker.json(ctx, "GET", "/containers/"+first.ContainerID+"/json", nil, &state); err == nil {
		t.Fatal("startup reset retained the Sandbox with no Camp receipt")
	}
	if err := docker.json(ctx, "GET", "/containers/"+workspaceB.ContainerID+"/json", nil, &state); err != nil || !state.State.Running {
		t.Fatalf("startup reset affected another private home: %v", err)
	}
	prepared, err := a.Prepare(ctx, PrepareRequest{SourceDir: source, BaselineKey: "same-baseline-different-home"})
	if err != nil || prepared.Reused {
		t.Fatalf("startup reset reused the previous private Store: %+v %v", prepared, err)
	}
}
