package cli

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"

	"github.com/cofy-x/camp/apps/server/internal/daemon"
)

type runnerStatusReport struct {
	daemon.StatusReport
	Service serviceStatus `json:"service"`
}

func runRunnerStatus(ctx context.Context, directory string, output io.Writer, jsonOutput bool) error {
	value, err := daemon.ReadStatus(directory)
	if err != nil {
		return err
	}
	report := runnerStatusReport{StatusReport: value, Service: readMacServiceStatus(ctx, directory, "runner")}
	if jsonOutput {
		return json.NewEncoder(output).Encode(report)
	}
	destination := output
	var formatted bytes.Buffer
	output = &formatted
	if _, err = fmt.Fprintf(output, "Runner: %s\nServer: %s\nConnection: %s\nConfigured workspace: %s\nExecution slots: %d\n", report.Name, report.Server, report.Connection, report.Configured.Workspace, report.Configured.Slots); err != nil {
		return err
	}
	if report.Observed != nil {
		facts := report.Observed.Capabilities
		fmt.Fprintf(output, "Observed execution: %s · %s · %s · %s\n", report.Observed.State, facts.Workspace, facts.Sandbox, facts.Checkpoint)
	}
	if report.Readiness == nil {
		fmt.Fprintln(output, "Execution check: not observed")
	} else {
		state := "needs attention"
		if report.Readiness.Ready {
			state = "passed"
		}
		fmt.Fprintf(output, "Execution check: %s · %s · %s\n", state, report.ReadinessState, report.Readiness.CheckedAt)
		for _, check := range report.Readiness.Checks {
			if check.Status != "passed" {
				fmt.Fprintf(output, "  %s: %s\n", check.Label, check.Detail)
			}
		}
	}
	if report.Reason != "" {
		fmt.Fprintln(output, report.Reason)
	}
	if report.Service.Supported {
		fmt.Fprintf(output, "Service: %s · login startup %t\n", report.Service.State, report.Service.LoginEnabled)
	}
	_, err = io.Copy(destination, &formatted)
	return err
}

func runnerConfigDirectory(directory string) (string, error) {
	if directory == "" {
		base, err := os.UserConfigDir()
		if err != nil {
			return "", err
		}
		directory = filepath.Join(base, "camp", "runner")
	}
	return filepath.Abs(directory)
}

func runRunnerConfig(args []string, output io.Writer) error {
	if len(args) == 0 || args[0] != "show" {
		return errors.New("Usage: camp runner config show --data-dir PATH [--json]")
	}
	flags := flag.NewFlagSet("runner config show", flag.ContinueOnError)
	flags.SetOutput(io.Discard)
	var directory string
	var jsonOutput bool
	flags.StringVar(&directory, "data-dir", "", "private Runner directory")
	flags.BoolVar(&jsonOutput, "json", false, "machine-readable local configuration")
	if err := flags.Parse(args[1:]); err != nil {
		return err
	}
	if flags.NArg() != 0 {
		return errors.New("Runner config does not accept positional arguments")
	}
	directory, err := runnerConfigDirectory(directory)
	if err != nil {
		return err
	}
	config, err := daemon.LoadConfig(directory)
	if err != nil {
		return err
	}
	// This is an explicit local-operator view. Never marshal Config itself: its
	// credentials, pending enrollment token and private runtime paths
	// must stay out of machine-readable output.
	value := struct {
		Schema    int               `json:"schema"`
		RunnerID  string            `json:"runnerId"`
		Name      string            `json:"name"`
		Workspace string            `json:"workspace"`
		Sources   map[string]string `json:"sources"`
		ToolRoots []string          `json:"toolRoots"`
	}{1, config.RunnerID, config.Name, config.Workspace(), config.Sources, config.ToolRoots}
	if value.Sources == nil {
		value.Sources = map[string]string{}
	}
	if value.ToolRoots == nil {
		value.ToolRoots = []string{}
	}
	if jsonOutput {
		return json.NewEncoder(output).Encode(value)
	}
	destination := output
	var formatted bytes.Buffer
	output = &formatted
	fmt.Fprintf(output, "Runner: %s\nWorkspace: %s\n", value.Name, value.Workspace)
	aliases := make([]string, 0, len(value.Sources))
	for alias := range value.Sources {
		aliases = append(aliases, alias)
	}
	sort.Strings(aliases)
	fmt.Fprintln(output, "Source aliases:")
	for _, alias := range aliases {
		fmt.Fprintf(output, "  %s = %s\n", alias, value.Sources[alias])
	}
	fmt.Fprintln(output, "Tool grants:")
	for _, root := range value.ToolRoots {
		fmt.Fprintln(output, " ", root)
	}
	_, err = io.Copy(destination, &formatted)
	return err
}
