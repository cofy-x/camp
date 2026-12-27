package cli

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"maps"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"github.com/cofy-x/camp/apps/server/internal/daemon"
	"github.com/cofy-x/camp/apps/server/internal/nativeexecutor"
	p "github.com/cofy-x/camp/apps/server/internal/runnerprotocol"
	"github.com/cofy-x/camp/apps/server/internal/servicelog"
)

type sourceFlags map[string]string

type toolRootFlags []string

func (r *toolRootFlags) String() string { return "/absolute/tool/directory" }
func (r *toolRootFlags) Set(value string) error {
	if !filepath.IsAbs(value) || len(*r) >= 32 {
		return errors.New("Provide at most 32 absolute --tool-root directories")
	}
	*r = append(*r, filepath.Clean(value))
	return nil
}

func (s *sourceFlags) String() string { return "alias=/absolute/directory" }
func (s *sourceFlags) Set(value string) error {
	alias, directory, ok := strings.Cut(value, "=")
	if !ok || !p.ValidSourceID(alias) || !filepath.IsAbs(directory) {
		return errors.New("Sources require alias=/absolute/directory; aliases start with a lowercase letter and use at most 48 lowercase letters, digits, hyphens or underscores")
	}
	if *s == nil {
		*s = sourceFlags{}
	}
	if _, exists := (*s)[alias]; !exists && len(*s) >= p.MaxSources {
		return fmt.Errorf("A Runner supports at most %d source aliases", p.MaxSources)
	}
	(*s)[alias] = filepath.Clean(directory)
	return nil
}

func runRunner(ctx context.Context, args []string, output io.Writer) error {
	return runRunnerWithInput(ctx, args, output, runnerInput{reader: os.Stdin, isTerminal: runnerTerminal, readSecret: readConnectionCode})
}

func runRunnerWithInput(ctx context.Context, args []string, output io.Writer, input runnerInput) error {
	if len(args) == 0 || args[0] == "help" || args[0] == "--help" || args[0] == "-h" || (len(args) == 2 && (args[1] == "--help" || args[1] == "-h")) {
		_, err := fmt.Fprint(output, `Usage: camp runner <setup|run|status|archive|config|service> [options]

  setup             Guided setup in a terminal
  setup --server https://camp.example --name linux-a --data-dir /private/camp-runner --code-file /private/connect-code
  run --data-dir /private/camp-runner
  status --data-dir /private/camp-runner [--json]
  archive --data-dir /private/camp-runner [--apply | --restore] (stop the Runner first)
  config show --data-dir /private/camp-runner [--json]
  service <install|start|stop|status|enable-boot|disable-boot|remove> --data-dir /private/camp-runner

Run setup from a built Camp checkout with its pinned Node on PATH. Setup saves
the source and Node paths for later runs and checks local execution without
a model request. Model settings stay on Camp Server.
Scripts provide --server, --name, --data-dir and --code-file explicitly.
Native Runner supports macOS 15+ on Apple Silicon with an unprivileged account,
or Ubuntu 24.04 amd64 with root, Docker, FUSE and Bubblewrap. Mac commands use
Seatbelt and a private local workspace. Use the same account and private data
directory for setup, run and service.

Options:
  --data-dir path    Private Runner storage (default: user config directory/camp/runner)
  --server URL       Camp HTTPS origin (HTTP only on localhost)
  --name name        Runner display name
  --code-file path   Private connection code file; - reads stdin (default)
  --ca-file path     Additional CA trust bundle; TLS verification remains enabled
  --slots count      Concurrent local operations (default 1, retained on repeat setup)
  --source alias=path Register an authorized snapshot source (repeatable)
  --replace-sources Replace existing aliases with the supplied --source map
  --clear-sources   Revoke all saved source aliases during stopped setup
  --tool-root path   Mac read/execute grant for a tool directory (repeatable; replaces saved grants)
  --clear-tool-roots Revoke all saved Mac tool grants during stopped setup
  --docker-socket path Local Docker socket (default /var/run/docker.sock)

Setup never installs a system service. Service installation, starting it, and
running it at boot are separate explicit actions. Removing a service keeps data.
On Mac use service enable-login / disable-login to choose login startup.
`)
		return err
	}
	if args[0] == "archive" {
		return runRunnerArchive(ctx, args[1:], output)
	}
	if args[0] == "service" {
		return runRunnerService(ctx, args[1:], output)
	}
	if args[0] == "config" {
		return runRunnerConfig(args[1:], output)
	}
	action := args[0]
	if action != "setup" && action != "run" && action != "status" {
		return fmt.Errorf("Unknown Runner command %q", action)
	}
	flags := flag.NewFlagSet("runner "+action, flag.ContinueOnError)
	flags.SetOutput(io.Discard)
	var directory, server, name, codeFile, caFile, executor, docker string
	var slots int
	var sources sourceFlags
	var toolRoots toolRootFlags
	var clearToolRoots, replaceSources, clearSources, jsonOutput, serviceLogs bool
	flags.StringVar(&directory, "data-dir", "", "private Runner directory")
	if action == "run" {
		flags.BoolVar(&serviceLogs, "service-logs", false, "managed private bounded service logs")
	}
	if action == "status" {
		flags.BoolVar(&jsonOutput, "json", false, "machine-readable status")
	}

	if action == "setup" {
		flags.StringVar(&server, "server", "", "Camp origin")
		flags.StringVar(&name, "name", "", "Runner name")
		flags.StringVar(&codeFile, "code-file", "-", "connection code file or stdin")
		flags.StringVar(&caFile, "ca-file", "", "additional CA trust bundle")
		flags.IntVar(&slots, "slots", 1, "concurrent operations")
		flags.Var(&sources, "source", "authorized source alias=path")
		flags.BoolVar(&replaceSources, "replace-sources", false, "replace saved source aliases")
		flags.BoolVar(&clearSources, "clear-sources", false, "revoke saved source aliases")
		flags.Var(&toolRoots, "tool-root", "approved Mac tool directory; replaces saved tool roots")
		flags.BoolVar(&clearToolRoots, "clear-tool-roots", false, "revoke saved Mac tool grants")
		flags.StringVar(&executor, "executor", "native", "native or explicit fixture protocol tests")
	}
	if action != "status" {
		flags.StringVar(&docker, "docker-socket", daemonDefault("CAMP_DOCKER_SOCKET", "/var/run/docker.sock"), "local Docker socket")
	}
	if err := flags.Parse(args[1:]); err != nil {
		return err
	}
	if flags.NArg() != 0 {
		return errors.New("Runner commands do not accept positional arguments")
	}
	var explicitCode, explicitDocker, explicitCA, explicitExecutor, explicitSlots bool
	flags.Visit(func(f *flag.Flag) {
		switch f.Name {
		case "code-file":
			explicitCode = true
		case "docker-socket":
			explicitDocker = true
		case "ca-file":
			explicitCA = true
		case "executor":
			explicitExecutor = true
		case "slots":
			explicitSlots = true
		}
	})
	interactive := input.isTerminal(input.reader)
	var previous *daemon.Config
	var err error
	if action == "setup" {
		location, err := resolveRunnerSetup(input.reader, output, runnerSetupLocation{directory: directory, server: server, name: name}, interactive)
		if err != nil {
			return err
		}
		directory, server, name, previous = location.directory, location.server, location.name, location.previous
	} else {
		directory, err = runnerConfigDirectory(directory)
		if err != nil {
			return err
		}
	}
	if action == "status" {
		return runRunnerStatus(ctx, directory, output, jsonOutput)
	}
	if action == "run" {
		runner, err := daemon.OpenRegistration(directory)
		if err != nil {
			return err
		}
		defer runner.Close()
		config := &runner.Config
		if explicitDocker || config.DockerSocket == "" {
			config.DockerSocket = docker
		}
		if config.Executor == "native" {
			config.Native, err = sourceRuntime(*config)
			if err != nil {
				config.NativeUnavailable = err.Error()
			}
		}
		if serviceLogs {
			logs, err := servicelog.Open(filepath.Join(config.DataDir, "logs"), "runner.log")
			if err != nil {
				return err
			}
			defer logs.Close()
			failures, err := servicelog.Open(filepath.Join(config.DataDir, "logs"), "runner-error.log")
			if err != nil {
				return err
			}
			defer failures.Close()
			err = runner.Run(ctx, logs)
			if err != nil {
				_, _ = fmt.Fprintf(failures, "Runner stopped: %v\n", err)
			}
			return err
		}
		return runner.Run(ctx, output)
	}
	if previous != nil {
		if !explicitSlots {
			slots = previous.Slots
		}
		if !explicitExecutor {
			executor = previous.Executor
		}
		if executor != previous.Executor {
			return errors.New("Use the executor of this registration or choose another private directory")
		}
		if !explicitDocker && previous.DockerSocket != "" {
			docker = previous.DockerSocket
		}
		if !explicitCA {
			caFile = previous.CAFile
		}
	}
	if slots < 1 || slots > p.MaxSlots {
		return fmt.Errorf("Runner slots must be between 1 and %d", p.MaxSlots)
	}
	if clearToolRoots && len(toolRoots) > 0 {
		return errors.New("Choose --tool-root or --clear-tool-roots")
	}
	if runtime.GOOS != "darwin" && (clearToolRoots || len(toolRoots) > 0) {
		return errors.New("Native tool roots apply only to Mac Runners")
	}
	updateToolRoots := clearToolRoots || len(toolRoots) > 0
	if !updateToolRoots && previous != nil {
		toolRoots = previous.ToolRoots
	}
	if len(toolRoots) > 0 {
		toolRoots, err = nativeexecutor.ResolveToolRoots(directory, toolRoots)
		if err != nil {
			return err
		}
	}
	if clearSources && (replaceSources || len(sources) > 0) {
		return errors.New("Choose --clear-sources or --replace-sources with --source")
	}
	if replaceSources && len(sources) == 0 {
		return errors.New("Provide --source with --replace-sources; use --clear-sources to revoke every alias")
	}
	if previous != nil && len(sources) > 0 && !replaceSources && !maps.Equal(map[string]string(sources), previous.Sources) {
		return errors.New("Source aliases differ from the saved configuration. Stop this Runner and repeat setup with --replace-sources and the complete --source map, or --clear-sources")
	}
	if previous != nil && replaceSources {
		resolved, sourceErr := daemon.ResolveSources(directory, sources)
		if sourceErr != nil {
			return sourceErr
		}
		sources = sourceFlags(resolved)
	}
	needsCode := previous == nil || (previous.PendingToken == "" && previous.RunnerID == "")
	if needsCode && !interactive && !explicitCode {
		return errors.New("Noninteractive setup requires --code-file; use --code-file - to read the connection code from stdin")
	}
	if executor != "native" && executor != "fixture" {
		return errors.New("Executor must be native or fixture")
	}
	if !filepath.IsAbs(docker) {
		return errors.New("Choose an absolute local Docker socket")
	}
	// Resolve once at setup. Services have a different working directory and PATH.
	var sourceRoot, nodePath string
	if executor == "native" {
		sourceRoot, nodePath, err = resolveSourceRuntime(ctx)
		if err != nil {
			return err
		}
		if needsCode {
			report := nativeexecutor.HostChecks(nativeexecutor.Config{DockerSocket: docker})
			for _, check := range report.Checks {
				if check.Status != "passed" {
					if err := json.NewEncoder(output).Encode(report); err != nil {
						return err
					}
					return errors.New("Complete the native host requirements before connecting a Runner")
				}
			}
		}
	}
	if caFile != "" {
		caFile, err = filepath.Abs(caFile)
		if err != nil {
			return err
		}
	}
	var data []byte
	if needsCode {
		var codeInput io.Reader = input.reader
		if codeFile != "-" {
			file, err := os.Open(codeFile)
			if err != nil {
				return err
			}
			defer file.Close()
			info, err := file.Stat()
			if err != nil {
				return err
			}
			if !info.Mode().IsRegular() || info.Mode().Perm()&0077 != 0 {
				return errors.New("Connection code files must be regular private files (mode 600)")
			}
			codeInput = file
		}
		if codeFile == "-" {
			if interactive {
				fmt.Fprintln(output, "Enter the connection code (input is hidden):")
			}
			data, err = input.readSecret(codeInput)
			if interactive {
				fmt.Fprintln(output)
			}
		} else {
			data, err = io.ReadAll(io.LimitReader(codeInput, 8193))
		}
		if err != nil {
			return err
		}
		if len(data) > 8192 {
			return errors.New("The connection code is too large")
		}
	}
	registration, err := daemon.BeginSetup(ctx, daemon.Config{DataDir: directory, ServerURL: strings.TrimRight(server, "/"), Name: name, CAFile: caFile, CAFileSet: explicitCA, Executor: executor, Slots: slots, Sources: sources, ToolRoots: toolRoots, SourceRoot: sourceRoot, NodePath: nodePath, DockerSocket: docker}, previous, string(data))
	if err != nil {
		return err
	}
	defer registration.Close()
	if replaceSources || clearSources {
		if err := registration.SaveSources(sources); err != nil {
			return err
		}
	}
	if updateToolRoots {
		if err := registration.SaveToolRoots(toolRoots); err != nil {
			return err
		}
	}
	if err := registration.SaveRuntimeSettings(sourceRoot, nodePath, docker); err != nil {
		return err
	}
	fmt.Fprintln(output, "Connected account:", registration.Config.Name, "— registration saved.")
	fmt.Fprintln(output, "Execution slots:", registration.Config.Slots)
	if registration.Config.Executor == "native" {
		report, err := saveRunnerReadiness(ctx, registration)
		if err != nil {
			return err
		}
		if err := json.NewEncoder(output).Encode(report); err != nil {
			return err
		}
		if !report.Ready {
			return errors.New("Runner registration is saved, but execution needs attention. Correct the reported issue and repeat setup")
		}
	}
	executable, err := os.Executable()
	if err != nil {
		return err
	}
	return runnerNextSteps(output, executable, directory)
}

// Setup owns the directory lock until it publishes the observation.
func saveRunnerReadiness(ctx context.Context, registration *daemon.Registration) (p.ReadinessReport, error) {
	saved := registration.Config
	config, err := sourceRuntime(saved)
	if err != nil {
		return p.ReadinessReport{}, err
	}
	report, fingerprint := probeRunner(ctx, saved.DataDir, registration.NativeConfig(config))
	if !report.Ready {
		fingerprint = ""
	}
	return report, daemon.WriteBoundReadiness(saved, report, fingerprint)
}

func probeRunner(ctx context.Context, directory string, config nativeexecutor.Config) (p.ReadinessReport, string) {
	fingerprint := ""
	report := nativeexecutor.HostChecks(config)
	scratch, err := os.MkdirTemp(directory, ".setup-check-")
	if err == nil {
		defer os.RemoveAll(scratch)
		config.DataDir = scratch
		probeCtx, cancel := context.WithTimeout(ctx, 180*time.Second)
		defer cancel()
		var executor *nativeexecutor.Executor
		executor, err = nativeexecutor.Open(probeCtx, config)
		if err == nil {
			report = executor.SelfTest(probeCtx)
			fingerprint = executor.Fingerprint()
			if closeErr := executor.Close(); closeErr != nil {
				err = closeErr
			}
		}
	}
	if err != nil {
		report.Ready = false
		report.Checks = append(report.Checks, p.ReadinessCheck{ID: "runtime", Label: "Local execution runtime", Status: "failed", Detail: err.Error()})
	}
	return report, fingerprint
}

func daemonDefault(key, fallback string) string {
	if value := os.Getenv(key); value != "" {
		return value
	}
	return fallback
}
