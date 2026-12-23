package dsh

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
)

// RuntimeIdentity checks the installed versions and binds native resume to the
// dependency lock and the Camp providers that supply the tool catalog.
func RuntimeIdentity(ctx context.Context, directory, nodePath string) (string, error) {
	manifest, err := os.ReadFile(filepath.Join(directory, "node_modules", "@deepseek-ai", "dsh", "package.json"))
	var installed struct {
		Version string `json:"version"`
	}
	if err != nil || json.Unmarshal(manifest, &installed) != nil || installed.Version != Version {
		return "", errors.New("Install the pinned DSH " + Version + " runtime")
	}
	toolPackage, err := os.ReadFile(filepath.Join(directory, "package.json"))
	var tools struct {
		Engines struct {
			Node string `json:"node"`
		} `json:"engines"`
	}
	if err != nil || json.Unmarshal(toolPackage, &tools) != nil || tools.Engines.Node == "" {
		return "", errors.New("Install the Camp DSH tools package")
	}
	binary := exec.CommandContext(ctx, nodePath, "--version")
	binary.Env = []string{}
	output, err := binary.Output()
	if err != nil || strings.TrimSpace(string(output)) != "v"+tools.Engines.Node {
		return "", errors.New("Use Node " + tools.Engines.Node + " runtime")
	}
	fingerprint := sha256.New()
	_, _ = io.WriteString(fingerprint, tools.Engines.Node+"\x00")
	_, _ = fingerprint.Write(manifest)
	for _, name := range []string{
		"pnpm-lock.yaml",
		"dist/coordination.js",
		"dist/discovery.js",
		"dist/filesystem.js",
		"dist/shell.js",
		"dist/task-inputs.js",
		"dist/transport.js",
	} {
		content, err := os.ReadFile(filepath.Join(directory, name))
		if err != nil {
			return "", errors.New("Install the complete DSH runtime and Camp tool providers")
		}
		_, _ = io.WriteString(fingerprint, "\x00"+name+"\x00")
		_, _ = fingerprint.Write(content)
	}
	return hex.EncodeToString(fingerprint.Sum(nil)), nil
}
