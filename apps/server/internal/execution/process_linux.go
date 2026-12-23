//go:build linux

package execution

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
)

// DSH receives a read-only placeholder cwd. Its tools reach the active
// workspace exclusively through authenticated, per-Run capabilities.
func Command(c Config, dir string, lock *os.File) (*exec.Cmd, error) {
	if c.ToolEndpoint == "" || c.ToolToken == "" {
		return nil, fmt.Errorf("DSH requires a private execution capability")
	}
	info, err := os.Lstat(c.StateDir)
	if !filepath.IsAbs(c.StateDir) || err != nil || !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
		return nil, fmt.Errorf("The agent session state must be an owned absolute directory")
	}
	args := []string{"--tmpfs", "/workspace", "--remount-ro", "/workspace", "--chdir", "/workspace",
		"--bind", c.StateDir, "/state", "--ro-bind", c.RuntimeDir, "/runtime", "--ro-bind", filepath.Join(dir, "runtime.patch.yml"), "/runtime.patch.yml"}
	env := []string{"PATH=/:/usr/local/bin:/usr/bin:/bin", "HOME=/home/camp", "TMPDIR=/tmp", "XDG_DATA_HOME=/tmp/camp-data", "LANG=C.UTF-8", "DSH_HOME=/home/camp/.dsh", "DSH_TELEMETRY_DISABLED=1",
		"DEEPSEEK_API_KEY=" + c.APIKey, "DEEPSEEK_BASE_URL=" + c.BaseURL, "CAMP_TOOL_ENDPOINT=" + c.ToolEndpoint, "CAMP_TOOL_TOKEN=" + c.ToolToken}
	if c.CAFile != "" {
		info, err := os.Lstat(c.CAFile)
		if !filepath.IsAbs(c.CAFile) || err != nil || !info.Mode().IsRegular() || info.Size() > 4<<20 {
			return nil, fmt.Errorf("The model proxy CA must be a bounded regular file at an absolute path")
		}
		args = append(args, "--ro-bind", c.CAFile, "/camp-ca.pem")
		env = append(env, "NODE_EXTRA_CA_CERTS=/camp-ca.pem")
	}
	if c.CoordinationEndpoint != "" {
		env = append(env, "CAMP_COORDINATION_ENDPOINT="+c.CoordinationEndpoint, "CAMP_COORDINATION_TOKEN="+c.CoordinationToken)
	}
	args = append(args, "--", "/node", "/runtime/node_modules/@deepseek-ai/dsh/lib/bin.js", "--profile", "sdk-minimal", "--patch", "/runtime.patch.yml")
	cmd, err := isolatedCommand(c.NodePath, lock, args)
	if err != nil {
		return nil, err
	}
	cmd.Env = env
	return cmd, nil
}

func isolatedCommand(node string, lock *os.File, command []string) (*exec.Cmd, error) {
	bwrap, err := exec.LookPath("bwrap")
	if err != nil {
		return nil, fmt.Errorf("Task execution requires Linux Bubblewrap (bwrap)")
	}
	args := []string{"--unshare-user", "--unshare-pid", "--unshare-ipc", "--unshare-uts", "--die-with-parent", "--new-session", "--cap-drop", "ALL"}
	for _, p := range []string{"/usr", "/bin", "/lib", "/lib64", "/etc/resolv.conf", "/etc/hosts", "/etc/nsswitch.conf", "/etc/ssl/certs"} {
		if _, err := os.Stat(p); err == nil {
			args = append(args, "--ro-bind", p, p)
		}
	}

	args = append(args, "--dev", "/dev", "--proc", "/proc", "--tmpfs", "/tmp", "--tmpfs", "/home", "--dir", "/home/camp", "--ro-bind", node, "/node")
	if lock != nil {
		args = append(args, "--sync-fd", "3")
	}
	cmd := exec.Command(bwrap, append(args, command...)...)
	if lock != nil {
		cmd.ExtraFiles = []*os.File{lock}
	}
	return cmd, nil
}

// InstallCommand has a private store, no model credentials and no access to
// the live workspace. It only runs the frozen pnpm installation.
func InstallCommand(c InstallConfig, lock *os.File) (*exec.Cmd, error) {
	for _, name := range []string{c.NodePath, c.PnpmPath, c.ProjectDir, c.CacheDir} {
		if !filepath.IsAbs(name) {
			return nil, fmt.Errorf("Project installation requires absolute paths")
		}
	}
	args := []string{
		"--ro-bind", c.PnpmPath, "/pnpm", "--bind", c.ProjectDir, "/workspace", "--bind", c.CacheDir, "/store", "--chdir", "/workspace", "--",
		"/pnpm", "install", "--frozen-lockfile", "--ignore-scripts", "--ignore-pnpmfile", "--store-dir=/store", "--package-import-method=copy", "--reporter=append-only",
	}
	cmd, err := isolatedCommand(c.NodePath, lock, args)
	if err != nil {
		return nil, err
	}
	cmd.Env = []string{"PATH=/:/usr/local/bin:/usr/bin:/bin", "HOME=/home/camp", "TMPDIR=/tmp", "XDG_DATA_HOME=/tmp/camp-data", "LANG=C.UTF-8", "CI=true", "NO_COLOR=1",
		"npm_config_manage_package_manager_versions=false", "npm_config_update_notifier=false", "npm_config_userconfig=/dev/null", "npm_config_globalconfig=/dev/null", "XDG_CACHE_HOME=/store/cache", "XDG_STATE_HOME=/store/state"}
	return cmd, nil
}

func Available(ctx context.Context, node string, lock *os.File) error {
	cmd, err := isolatedCommand(node, lock, []string{"--unshare-net", "--", "/node", "--version"})
	if err != nil {
		return err
	}
	cmd.Env = []string{}
	return Probe(ctx, cmd)
}
