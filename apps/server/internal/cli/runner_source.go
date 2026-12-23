package cli

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"

	"github.com/cofy-x/camp/apps/server/internal/daemon"
	"github.com/cofy-x/camp/apps/server/internal/dsh"
	"github.com/cofy-x/camp/apps/server/internal/nativeexecutor"
)

// A built executable can be invoked from outside its checkout. A temporary
// development executable instead uses the checkout in the working directory.
func resolveSourceRuntime(ctx context.Context) (string, string, error) {
	executable, err := os.Executable()
	if err != nil {
		return "", "", err
	}
	root, err := sourceCheckout(executable)
	if err != nil {
		return "", "", err
	}
	node, err := exec.LookPath("node")
	if err != nil {
		return "", "", err
	}
	node, err = filepath.EvalSymlinks(node)
	if err != nil {
		return "", "", err
	}
	if _, err := dsh.RuntimeIdentity(ctx, filepath.Join(root, "packages", "dsh-tools"), node); err != nil {
		return "", "", err
	}
	return root, node, nil
}

func sourceCheckout(executable string) (string, error) {
	root := "."
	if dist := filepath.Dir(executable); filepath.Base(dist) == "dist" {
		root = filepath.Dir(dist)
	}
	root, err := filepath.Abs(root)
	if err != nil {
		return "", err
	}
	root, err = filepath.EvalSymlinks(root)
	if err != nil {
		return "", err
	}
	if _, err = os.Stat(filepath.Join(root, "packages", "dsh-tools", "package.json")); err != nil {
		return "", errors.New("Run setup from the Camp source root or its dist/camp executable")
	}
	if _, err = exec.LookPath(filepath.Join(root, "dist", "camp-sandbox")); err != nil {
		return "", errors.New("Build dist/camp-sandbox before connecting a native Runner")
	}
	return root, nil
}

// Never resolve runtime paths against the service account's cwd or PATH.
func sourceRuntime(saved daemon.Config) (nativeexecutor.Config, error) {
	if !filepath.IsAbs(saved.SourceRoot) || !filepath.IsAbs(saved.NodePath) || !filepath.IsAbs(saved.DockerSocket) {
		return nativeexecutor.Config{}, errors.New("Repeat Runner setup from the built Camp checkout to select local runtime paths")
	}
	return nativeexecutor.Config{
		RuntimeDir:        filepath.Join(saved.SourceRoot, "packages", "dsh-tools"),
		LayerFSRuntimeDir: filepath.Join(saved.SourceRoot, "runtime", "layerfs"),
		ProjectRuntimeDir: filepath.Join(saved.SourceRoot, "runtime", "project"),
		SandboxHelper:     filepath.Join(saved.SourceRoot, "dist", "camp-sandbox"),
		NodePath:          saved.NodePath,
		DockerSocket:      saved.DockerSocket,
	}, nil
}

func serviceRunnerBinary(config daemon.Config, executable string) (string, error) {
	if config.Executor == "native" {
		if _, err := sourceRuntime(config); err != nil {
			return "", err
		}
		executable = filepath.Join(config.SourceRoot, "dist", "camp")
	}
	return exec.LookPath(executable)
}
