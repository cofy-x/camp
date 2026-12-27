package dsh

import (
	"path/filepath"

	"go.yaml.in/yaml/v3"
)

type Paths struct{ Workspace, State, Runtime string }

type OverlayConfig struct {
	Paths         Paths
	Persona       string
	ReadOnly      bool
	Collaboration bool
	TaskInputs    bool
	PlainSession  bool
}

// Overlay is the only sdk-minimal profile used by Camp. The authenticated
// providers route model tools through the current Run's capability services.
func Overlay(config OverlayConfig) ([]byte, error) {
	paths := config.Paths
	if paths.Workspace == "" {
		paths.Workspace = "/workspace"
	}
	if paths.State == "" {
		paths.State = "/state"
	}
	if paths.Runtime == "" {
		paths.Runtime = "/runtime"
	}
	module := func(name string) string { return filepath.Join(paths.Runtime, "dist", name+".js") }
	mode := "workspace-write"
	if config.ReadOnly {
		mode = "read-only"
	}
	// The pinned JSONL backend appends checksummed Zstandard frames. An
	// existing plaintext generation must keep its original encoding.
	compression := "zstd"
	if config.PlainSession {
		compression = "none"
	}
	rows := []map[string]any{
		{"id": "sandbox-policy", "config": map[string]any{"mode": mode, "workspaceRoot": paths.Workspace}},
		{"id": "system-prompt", "config": map[string]any{"personaPrefix": config.Persona}},
		{"id": "sessions", "config": map[string]any{"root": filepath.Join(paths.State, "sessions"), "compression": compression}},
		{"id": "attachment-local", "config": map[string]any{"dshHome": paths.State}},
		{"id": "session-log-deepseek", "disabled": true},
		{"id": "llm-retry", "disabled": true},
		// Camp supplies the active roots each turn. Avoid resolving and
		// statting the session directory again on every model request.
		{"id": "working-directory-context", "disabled": true},
	}
	for _, id := range []string{"filesystem", "subprocess", "pty", "terminal-bash", "terminal-pwsh", "persistent-bash", "persistent-pwsh", "jobs", "tool-working-directory"} {
		rows = append(rows, map[string]any{"id": id, "disabled": true})
	}
	rows = append(rows, map[string]any{"id": "tool-fs", "config": map[string]any{"read": true, "readImage": false, "write": !config.ReadOnly, "edit": !config.ReadOnly, "applyPatch": false}})
	providers := []map[string]any{
		{"id": "camp-filesystem", "name": module("filesystem")},
		{"id": "camp-file-discovery", "name": module("discovery")},
	}
	if config.Collaboration {
		providers = append(providers, map[string]any{"id": "camp-coordination", "name": module("coordination")})
	}
	if config.Collaboration && config.TaskInputs {
		providers = append(providers, map[string]any{"id": "camp-task-inputs", "name": module("task-inputs")})
	}
	if !config.ReadOnly {
		providers = append(providers,
			map[string]any{"id": "fs-observation-policy", "name": "@deepseek-ai/dsh-fs-observation-policy"},
			map[string]any{"id": "camp-shell", "name": module("shell")},
			map[string]any{"id": "shell-env", "name": "@deepseek-ai/dsh-shell-env"},
			map[string]any{"id": "camp-bash", "name": "@deepseek-ai/dsh-tool-bash", "config": map[string]any{"enableRunInBackground": false, "promoteOnTimeout": false}},
		)
	}
	rows = append(rows, map[string]any{"insert": providers})
	return yaml.Marshal(rows)
}
