package nativeexecutor

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/cofy-x/camp/apps/server/internal/dsh"
	"github.com/cofy-x/camp/apps/server/internal/execution"
	"github.com/cofy-x/camp/apps/server/internal/projectenv"
	p "github.com/cofy-x/camp/apps/server/internal/runnerprotocol"
	"github.com/cofy-x/camp/apps/server/internal/runnertools"
	"github.com/cofy-x/camp/apps/server/internal/workspace"
)

type Executor struct {
	config      Config
	backend     workspace.Provider
	mu          sync.Mutex
	unavailable error
}

func Open(ctx context.Context, config Config) (*Executor, error) {
	var err error
	config, err = normalizeConfig(config)
	if err != nil {
		return nil, err
	}
	backend, err := openWorkspaceProvider(ctx, config)
	if err != nil {
		return nil, err
	}
	return &Executor{config: config, backend: backend}, nil
}
func (e *Executor) Fingerprint() string                            { return e.backend.Fingerprint() }
func (e *Executor) Facts() workspace.Facts                         { return e.backend.Facts() }
func (e *Executor) Close() error                                   { return e.backend.Close() }
func (e *Executor) SelfTest(ctx context.Context) p.ReadinessReport { return e.backend.SelfTest(ctx) }
func (e *Executor) Ready() error {
	e.mu.Lock()
	defer e.mu.Unlock()
	return errors.Join(e.unavailable, e.backend.Ready())
}
func (e *Executor) unsafe(err error) { e.mu.Lock(); defer e.mu.Unlock(); e.unavailable = err }

type executionRun struct {
	e               *Executor
	input           Request
	result          Result
	record          func(string, string) error
	profile         projectenv.Profile
	environment     *projectenv.Environment
	active          workspace.Instance
	tools           *runnertools.Tools
	coordinator     *coordination
	nativeCompleted bool
	dshSettled      bool
}

func (r *executionRun) prepareEnvironment(ctx context.Context) error {
	dir := r.input.Directory
	if len(r.input.Environment) == 0 || string(r.input.Environment) == "null" || string(r.input.Environment) == "{}" {
		return r.record("environment", "[Camp] Checks: Not configured.\n")
	}
	if err := json.Unmarshal(r.input.Environment, &r.profile); err != nil {
		return err
	}
	if err := projectenv.Validate(r.profile); err != nil {
		return err
	}
	options := projectenv.Options{
		Profile:    &r.profile,
		NodePath:   r.e.config.NodePath,
		ProjectDir: filepath.Join(dir, "project"),
		CacheDir:   filepath.Join(r.e.config.DataDir, "environments", digest(r.input.ResourceID)),
		Lock:       r.e.config.Lock,
		Output:     func(text string) error { return r.record("environment", text) },
		HelperPath: r.e.config.SandboxHelper,
		JobRoot:    filepath.Join(dir, "native-dependency-jobs"),
	}
	if r.profile.Kind == "node" && r.profile.PackageManager != "node" {
		var err error
		if options.PnpmPath, err = projectenv.FindPnpm(r.e.config.ProjectRuntimeDir); err != nil {
			return err
		}
	}
	var err error
	r.environment, err = projectenv.Prepare(ctx, options)
	if projectenv.CleanupUnconfirmed(err) {
		r.result.CleanupConfirmed = false
		r.e.unsafe(err)
	}
	if err != nil {
		return err
	}
	if r.environment != nil {
		for _, dependency := range r.environment.Dependencies {
			if !filepath.IsLocal(dependency.Target) {
				return errors.New("Invalid prepared dependency target")
			}
			if err := copyDependencies(ctx, dependency.Source, filepath.Join(dir, "project", dependency.Target), filepath.Join(dir, "project")); err != nil {
				return err
			}
		}
	}
	return nil
}

func (r *executionRun) allocateWorkspace(ctx context.Context) error {
	if err := r.record("environment", "[Camp] Creating a private execution workspace. Agent commands have no network access.\n"); err != nil {
		return err
	}
	key := ""
	if r.environment != nil {
		key = r.environment.Key
	}
	allocationCtx, stop := context.WithTimeout(context.WithoutCancel(ctx), 60*time.Second)
	var err error
	r.active, err = r.e.backend.Prepare(allocationCtx, workspace.Spec{
		Source:         filepath.Join(r.input.Directory, "project"),
		BaselineKey:    r.input.ResourceID + ":" + r.input.BaselineCommit,
		EnvironmentKey: key,
		AttemptID:      r.input.AttemptID,
		NamespaceKey:   digest(r.input.SessionKey),
		References:     r.input.ReferencesDir,
		ReadOnly:       r.input.Access == "read",
	})
	stop()
	if err != nil && r.e.backend.Ready() != nil {
		r.result.CleanupConfirmed = false
		r.e.unsafe(err)
	}
	if err != nil {
		return err
	}
	return ctx.Err()
}

func (r *executionRun) prepareTools(ctx context.Context, cancel context.CancelFunc) error {
	var err error
	r.tools, err = runnertools.NewTools(ctx, r.active, r.input.Access == "read")
	if err != nil {
		return err
	}
	if r.input.Task == nil {
		return nil
	}
	persist := r.input.PersistIntent
	if persist != nil {
		persist = func(ctx context.Context, intent p.CoordinationIntent) error {
			err := r.input.PersistIntent(ctx, intent)
			if err != nil {
				cancel()
			}
			return err
		}
	}
	r.coordinator, err = newCoordination(ctx, *r.input.Task, persist, r.tools.Seal, r.input.ReadTaskInputs)
	return err
}

func (r *executionRun) runDSH(ctx context.Context, cancel context.CancelFunc) error {
	dir := r.input.Directory
	stateDir := filepath.Join(r.e.config.DataDir, "sessions", digest(r.input.SessionKey))
	if err := os.MkdirAll(stateDir, 0700); err != nil {
		return err
	}
	references := ""
	if roots, ok := r.active.(interface{ PathRoots() (string, string) }); ok {
		_, references = roots.PathRoots()
	} else if r.input.ReferencesDir != "" {
		references = "/references"
	}
	persona := r.input.Persona + executionGuidance(r.active.Directory(), references)
	overlay, err := dsh.Overlay(dsh.OverlayConfig{
		Persona:       persona,
		ReadOnly:      r.input.Access == "read",
		PlainSession:  r.input.Resume && r.input.PlainSession,
		Paths:         executionPaths(r.active.Directory(), stateDir, r.e.config.RuntimeDir),
		Collaboration: r.input.Task != nil,
		TaskInputs:    r.input.Task != nil && r.input.Task.Inputs != nil,
	})
	if err != nil {
		return err
	}
	if err := os.WriteFile(filepath.Join(dir, "runtime.patch.yml"), overlay, 0600); err != nil {
		return err
	}
	config := execution.Config{
		RuntimeDir:   r.e.config.RuntimeDir,
		NodePath:     r.e.config.NodePath,
		APIKey:       r.input.ModelToken,
		BaseURL:      r.input.ModelURL,
		StateDir:     stateDir,
		ToolEndpoint: r.tools.Endpoint(),
		ToolToken:    r.tools.Token(),
		CAFile:       r.e.config.CAFile,
		Cwd:          r.active.Directory(),
		TimeoutMS:    r.input.Timeout.Milliseconds(),
	}
	if r.coordinator != nil {
		config.CoordinationEndpoint, config.CoordinationToken = r.coordinator.endpoint(), r.coordinator.token
	}
	cmd, finishCommand, err := r.e.dshCommand(ctx, config, dir)
	if err != nil {
		return err
	}
	stopWatch := make(chan struct{})
	go func() {
		select {
		case <-r.tools.Failed():
			cancel()
		case <-stopWatch:
		}
	}()
	code, runErr := dsh.Run(ctx, cmd, dsh.Config{
		Model:           r.input.Model,
		ReasoningEffort: r.input.ReasoningEffort,
		MaxTokens:       r.input.MaxTokens,
		MaxSteps:        r.input.MaxSteps,
		Resume:          r.input.Resume,
		Cwd:             r.active.Directory(),
	}, r.input.SessionID, r.input.Prompt, func(event dsh.Event) error { return r.record(event.Type, event.Text) })
	close(stopWatch)
	cleanupErr := finishCommand()
	if cleanupErr != nil {
		r.dshSettled = false
		r.result.CleanupConfirmed = false
		r.e.unsafe(cleanupErr)
	}
	r.result.ExitCode = &code
	joined := errors.Join(runErr, cleanupErr)
	r.nativeCompleted = joined == nil
	return joined
}

func (r *executionRun) finalizeAndCleanup(ctx context.Context, err error) {
	if r.coordinator != nil {
		err = errors.Join(err, r.coordinator.close())
		r.result.Intent = r.coordinator.result()
		if err == nil && r.result.Intent == nil {
			err = errors.New("Collaboration ended without a coordination decision")
		}
	}
	toolsSettled := r.dshSettled
	if r.tools != nil {
		closeErr := r.tools.Close()
		toolsSettled = toolsSettled && closeErr == nil
		err = errors.Join(err, closeErr)
	}
	if err == nil {
		err = ctx.Err()
	}
	if err == nil && r.input.Access == "write" && r.environment != nil && len(r.profile.Checks) > 0 && (r.input.Task == nil || r.result.Intent != nil && r.result.Intent.Kind == "finish") {
		err = r.e.verifyChecks(ctx, r.active, r.profile, &r.result, r.record)
	}
	// Export after tool shutdown even on cancellation, preserving only a confirmed
	// snapshot. The daemon decides whether it is still authorized to upload it.
	if r.active != nil && toolsSettled && r.active.Failure() == nil && r.input.Access == "write" {
		exportCtx, stop := context.WithTimeout(context.Background(), 45*time.Second)
		target := filepath.Join(r.input.Directory, "result.tar")
		archive, exportErr := r.active.Capture(exportCtx, target, "Camp attempt "+r.input.AttemptID, projectenv.SnapshotPolicy(r.profile).ExcludeNames)
		if exportErr == nil && archive.ArchivePath == target && archive.Bytes >= 0 && len(archive.SHA256) == 64 {
			exportErr = persistExport(archive)
			if exportErr == nil {
				r.result.ArchivePath = archive.ArchivePath
				r.result.ArchiveSHA256 = archive.SHA256
				r.result.ArchiveBytes = archive.Bytes
			}
		} else if exportErr == nil {
			exportErr = errors.New("Workspace returned an invalid capture receipt")
		}
		stop()
		err = errors.Join(err, exportErr)
	}
	cleanupCtx, stop := context.WithTimeout(context.Background(), 30*time.Second)
	var cleanupErr error
	if r.active != nil {
		cleanupErr = r.active.Close(cleanupCtx)
	}
	stop()
	if cleanupErr != nil {
		r.result.CleanupConfirmed = false
		r.e.unsafe(cleanupErr)
	}
	err = errors.Join(err, cleanupErr)
	if err == nil {
		r.result.Status = "succeeded"
	} else {
		r.result.Error = bounded(strings.ReplaceAll(err.Error(), r.input.ModelToken, "[redacted]"), 4096)
	}
	if ctx.Err() != nil {
		r.result.Status = "interrupted"
		r.result.Error = "Execution stopped before completion. No model request will be replayed."
	}
	if !r.result.CleanupConfirmed {
		r.result.Status = "interrupted"
		r.result.Error = "Sandbox cleanup could not be confirmed. This Runner is suspended until restart and reconciliation."
	}
	r.result.SessionResumable = r.nativeCompleted && err == nil && r.result.CleanupConfirmed
}

// Execute receives a private prepared snapshot. It never reads Camp's database,
// Git authority, server model configuration, or a host source directory.
func (e *Executor) Execute(ctx context.Context, input Request, emit Emit) (result Result) {
	result.Status = "failed"
	result.Checks = []projectenv.CheckResult{}
	result.CleanupConfirmed = true
	if emit == nil {
		emit = func(string, string) error { return nil }
	}
	run := &executionRun{
		e:          e,
		input:      input,
		result:     result,
		dshSettled: true,
	}
	run.record = func(kind, text string) error {
		text = strings.ReplaceAll(text, input.ModelToken, "[redacted]")
		if kind == "assistant" {
			run.result.Assistant = bounded(run.result.Assistant+text, 32<<10)
		}
		return emit(kind, text)
	}
	if err := e.Ready(); err != nil {
		run.result.Error = err.Error()
		return run.result
	}
	if input.Timeout <= 0 {
		run.input.Timeout = 180 * time.Second
	}
	ctx, cancel := context.WithTimeout(ctx, run.input.Timeout)
	defer cancel()
	if input.ModelToken == "" || input.ModelURL == "" {
		run.result.Error = "An attempt-scoped model capability is required"
		return run.result
	}
	if !filepath.IsAbs(input.Directory) || !filepath.IsLocal(input.AttemptID) || input.SessionID == "" {
		run.result.Error = "Invalid private execution paths or session identity"
		return run.result
	}
	err := run.prepareEnvironment(ctx)
	if err == nil {
		err = run.allocateWorkspace(ctx)
	}
	if err == nil {
		err = run.prepareTools(ctx, cancel)
	}
	if err == nil {
		err = run.runDSH(ctx, cancel)
	}
	run.finalizeAndCleanup(ctx, err)
	return run.result
}

func digest(value string) string {
	sum := sha256.Sum256([]byte(value))
	return hex.EncodeToString(sum[:])
}
func bounded(value string, limit int) string {
	value = strings.ToValidUTF8(value, "�")
	if len(value) > limit {
		return strings.ToValidUTF8(value[:limit-40], "�") + "\n[Output truncated]"
	}
	return value
}
