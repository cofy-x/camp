package cli

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/cofy-x/camp/apps/server/internal/daemon"
)

func TestSourceRuntimeUsesSavedPathsOutsideTheCheckout(t *testing.T) {
	root, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"dist/camp", "dist/camp-sandbox", "packages/dsh-tools/package.json", "node/bin/node"} {
		path := filepath.Join(root, name)
		if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte("fixture"), 0700); err != nil {
			t.Fatal(err)
		}
	}
	t.Chdir(t.TempDir())
	t.Setenv("PATH", t.TempDir())
	binary := filepath.Join(root, "dist", "camp")
	source, err := sourceCheckout(binary)
	if err != nil || source != root {
		t.Fatal(source, err)
	}
	config := daemon.Config{Executor: "native", SourceRoot: source, NodePath: filepath.Join(root, "node", "bin", "node"), DockerSocket: "/private/engine.sock"}
	active, err := sourceRuntime(config)
	if err != nil {
		t.Fatal(err)
	}
	if active.NodePath != config.NodePath || active.DockerSocket != config.DockerSocket ||
		active.RuntimeDir != filepath.Join(root, "packages", "dsh-tools") ||
		active.ProjectRuntimeDir != filepath.Join(root, "runtime", "project") ||
		active.LayerFSRuntimeDir != filepath.Join(root, "runtime", "layerfs") ||
		active.SandboxHelper != filepath.Join(root, "dist", "camp-sandbox") {
		t.Fatalf("Unexpected source runtime paths: %+v", active)
	}
	if got, err := serviceRunnerBinary(config, "/temporary/build"); err != nil || got != binary {
		t.Fatal(got, err)
	}
	config.NodePath = "node"
	if _, err := sourceRuntime(config); err == nil {
		t.Fatal("Relative Node executable accepted for service startup")
	}
}
