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

const runnerUsageText = `Usage: camp runner <setup|run|status|archive|config|service> [options]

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
`

type runnerFlags struct {
	directory      string
	server         string
	name           string
	codeFile       string
	caFile         string
	executor       string
	docker         string
	slots          int
	sources        sourceFlags
	toolRoots      toolRootFlags
	clearToolRoots bool
	replaceSources bool
	clearSources   bool
	jsonOutput     bool
	serviceLogs    bool
	explicitCode   bool
	explicitDocker bool
	explicitCA     bool
	explicitExec   bool
	explicitSlots  bool
}

func parseRunnerFlags(action string, args []string) (runnerFlags, error) {
	var opts runnerFlags
	flags := flag.NewFlagSet("runner "+action, flag.ContinueOnError)
	flags.SetOutput(io.Discard)
	flags.StringVar(&opts.directory, "data-dir", "", "private Runner directory")
	if action == "run" {
		flags.BoolVar(&opts.serviceLogs, "service-logs", false, "managed private bounded service logs")
	}
	if action == "status" {
		flags.BoolVar(&opts.jsonOutput, "json", false, "machine-readable status")
	}
	if action == "setup" {
		flags.StringVar(&opts.server, "server", "", "Camp origin")
		flags.StringVar(&opts.name, "name", "", "Runner name")
		flags.StringVar(&opts.codeFile, "code-file", "-", "connection code file or stdin")
		flags.StringVar(&opts.caFile, "ca-file", "", "additional CA trust bundle")
		flags.IntVar(&opts.slots, "slots", 1, "concurrent operations")
		flags.Var(&opts.sources, "source", "authorized source alias=path")
		flags.BoolVar(&opts.replaceSources, "replace-sources", false, "replace saved source aliases")
		flags.BoolVar(&opts.clearSources, "clear-sources", false, "revoke saved source aliases")
		flags.Var(&opts.toolRoots, "tool-root", "approved Mac tool directory; replaces saved tool roots")
		flags.BoolVar(&opts.clearToolRoots, "clear-tool-roots", false, "revoke saved Mac tool grants")
		flags.StringVar(&opts.executor, "executor", "native", "native or explicit fixture protocol tests")
	}
	if action != "status" {
		flags.StringVar(&opts.docker, "docker-socket", daemonDefault("CAMP_DOCKER_SOCKET", "/var/run/docker.sock"), "local Docker socket")
	}
	if err := flags.Parse(args); err != nil {
		return opts, err
	}
	if flags.NArg() != 0 {
		return opts, errors.New("Runner commands do not accept positional arguments")
	}
	flags.Visit(func(f *flag.Flag) {
		switch f.Name {
		case "code-file":
			opts.explicitCode = true
		case "docker-socket":
			opts.explicitDocker = true
		case "ca-file":
			opts.explicitCA = true
		case "executor":
			opts.explicitExec = true
		case "slots":
			opts.explicitSlots = true
		}
	})
	return opts, nil
}

func runRunnerRun(ctx context.Context, opts runnerFlags, output io.Writer) error {
	directory, err := runnerConfigDirectory(opts.directory)
	if err != nil {
		return err
	}
	runner, err := daemon.OpenRegistration(directory)
	if err != nil {
		return err
	}
	defer runner.Close()
	config := &runner.Config
	if opts.explicitDocker || config.DockerSocket == "" {
		config.DockerSocket = opts.docker
	}
	if config.Executor == "native" {
		config.Native, err = sourceRuntime(*config)
		if err != nil {
			config.NativeUnavailable = err.Error()
		}
	}
	if !opts.serviceLogs {
		return runner.Run(ctx, output)
	}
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

func readRunnerConnectionCode(codeFile string, interactive bool, input runnerInput, output io.Writer) ([]byte, error) {
	var codeInput io.Reader = input.reader
	if codeFile != "-" {
		file, err := os.Open(codeFile)
		if err != nil {
			return nil, err
		}
		defer file.Close()
		info, err := file.Stat()
		if err != nil {
			return nil, err
		}
		if !info.Mode().IsRegular() || info.Mode().Perm()&0077 != 0 {
			return nil, errors.New("Connection code files must be regular private files (mode 600)")
		}
		codeInput = file
	}
	var data []byte
	var err error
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
		return nil, err
	}
	if len(data) > 8192 {
		return nil, errors.New("The connection code is too large")
	}
	return data, nil
}

func runRunnerSetup(ctx context.Context, opts runnerFlags, output io.Writer, input runnerInput) error {
	interactive := input.isTerminal(input.reader)
	location, err := resolveRunnerSetup(input.reader, output, runnerSetupLocation{directory: opts.directory, server: opts.server, name: opts.name}, interactive)
	if err != nil {
		return err
	}
	directory, server, name, previous := location.directory, location.server, location.name, location.previous
	slots, executor, docker, caFile := opts.slots, opts.executor, opts.docker, opts.caFile
	toolRoots, sources := opts.toolRoots, opts.sources
	if previous != nil {
		if !opts.explicitSlots {
			slots = previous.Slots
		}
		if !opts.explicitExec {
			executor = previous.Executor
		}
		if executor != previous.Executor {
			return errors.New("Use the executor of this registration or choose another private directory")
		}
		if !opts.explicitDocker && previous.DockerSocket != "" {
			docker = previous.DockerSocket
		}
		if !opts.explicitCA {
			caFile = previous.CAFile
		}
	}
	if slots < 1 || slots > p.MaxSlots {
		return fmt.Errorf("Runner slots must be between 1 and %d", p.MaxSlots)
	}
	if opts.clearToolRoots && len(toolRoots) > 0 {
		return errors.New("Choose --tool-root or --clear-tool-roots")
	}
	if runtime.GOOS != "darwin" && (opts.clearToolRoots || len(toolRoots) > 0) {
		return errors.New("Native tool roots apply only to Mac Runners")
	}
	updateToolRoots := opts.clearToolRoots || len(toolRoots) > 0
	if !updateToolRoots && previous != nil {
		toolRoots = previous.ToolRoots
	}
	if len(toolRoots) > 0 {
		toolRoots, err = nativeexecutor.ResolveToolRoots(directory, toolRoots)
		if err != nil {
			return err
		}
	}
	if opts.clearSources && (opts.replaceSources || len(sources) > 0) {
		return errors.New("Choose --clear-sources or --replace-sources with --source")
	}
	if opts.replaceSources && len(sources) == 0 {
		return errors.New("Provide --source with --replace-sources; use --clear-sources to revoke every alias")
	}
	if previous != nil && len(sources) > 0 && !opts.replaceSources && !maps.Equal(map[string]string(sources), previous.Sources) {
		return errors.New("Source aliases differ from the saved configuration. Stop this Runner and repeat setup with --replace-sources and the complete --source map, or --clear-sources")
	}
	if previous != nil && opts.replaceSources {
		resolved, sourceErr := daemon.ResolveSources(directory, sources)
		if sourceErr != nil {
			return sourceErr
		}
		sources = sourceFlags(resolved)
	}
	needsCode := previous == nil || (previous.PendingToken == "" && previous.RunnerID == "")
	if needsCode && !interactive && !opts.explicitCode {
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
		data, err = readRunnerConnectionCode(opts.codeFile, interactive, input, output)
		if err != nil {
			return err
		}
	}
	registration, err := daemon.BeginSetup(ctx, daemon.Config{DataDir: directory, ServerURL: strings.TrimRight(server, "/"), Name: name, CAFile: caFile, CAFileSet: opts.explicitCA, Executor: executor, Slots: slots, Sources: sources, ToolRoots: toolRoots, SourceRoot: sourceRoot, NodePath: nodePath, DockerSocket: docker}, previous, string(data))
	if err != nil {
		return err
	}
	defer registration.Close()
	if opts.replaceSources || opts.clearSources {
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

func runRunnerWithInput(ctx context.Context, args []string, output io.Writer, input runnerInput) error {
	if len(args) == 0 || args[0] == "help" || args[0] == "--help" || args[0] == "-h" || (len(args) == 2 && (args[1] == "--help" || args[1] == "-h")) {
		_, err := fmt.Fprint(output, runnerUsageText)
		return err
	}
	switch args[0] {
	case "archive":
		return runRunnerArchive(ctx, args[1:], output)
	case "service":
		return runRunnerService(ctx, args[1:], output)
	case "config":
		return runRunnerConfig(args[1:], output)
	case "setup", "run", "status":
	default:
		return fmt.Errorf("Unknown Runner command %q", args[0])
	}
	opts, err := parseRunnerFlags(args[0], args[1:])
	if err != nil {
		return err
	}
	switch args[0] {
	case "status":
		directory, err := runnerConfigDirectory(opts.directory)
		if err != nil {
			return err
		}
		return runRunnerStatus(ctx, directory, output, opts.jsonOutput)
	case "run":
		return runRunnerRun(ctx, opts, output)
	default:
		return runRunnerSetup(ctx, opts, output, input)
	}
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
