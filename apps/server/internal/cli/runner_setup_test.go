package cli

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"github.com/cofy-x/camp/apps/server/internal/daemon"
	"github.com/cofy-x/camp/apps/server/internal/execution"
	p "github.com/cofy-x/camp/apps/server/internal/runnerprotocol"
)

func TestSetupNeverReplacesRunningRunnerReadiness(t *testing.T) {
	if runtime.GOOS != "linux" {
		t.Skip("Linux execution lock")
	}
	directory := t.TempDir()
	if err := daemon.WriteBoundReadiness(daemon.Config{DataDir: directory}, p.ReadinessReport{Ready: true, CheckedAt: "saved-observation"}, ""); err != nil {
		t.Fatal(err)
	}
	filename := filepath.Join(directory, "readiness.json")
	before, err := os.ReadFile(filename)
	if err != nil {
		t.Fatal(err)
	}
	lock, err := execution.AcquireLock(directory)
	if err != nil {
		t.Fatal(err)
	}
	defer lock.Close()
	if _, err = daemon.BeginSetup(t.Context(), daemon.Config{DataDir: directory}, nil, ""); !errors.Is(err, execution.ErrDirectoryInUse) {
		t.Fatal("Setup replaced an active Runner's observations")
	}
	after, err := os.ReadFile(filename)
	if err != nil || string(after) != string(before) {
		t.Fatalf("Readiness changed while the Runner held its journal lock: %s %v", after, err)
	}
}

func writeTestSetupConfig(t *testing.T, config daemon.Config) {
	t.Helper()
	raw, err := json.Marshal(config)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(config.DataDir, "daemon.json"), raw, 0600); err != nil {
		t.Fatal(err)
	}
}

func TestDelayedSetupPreservesCurrentReadiness(t *testing.T) {
	directory := t.TempDir()
	expected := daemon.Config{DataDir: directory, ServerURL: "https://camp.example", RunnerID: "runner", StorageID: "storage", RegistrationID: "registration", Executor: "native", Slots: 1, DockerSocket: filepath.Join(directory, "missing.sock")}
	for _, field := range []string{"registration", "tool roots"} {
		t.Run(field, func(t *testing.T) {
			current := expected
			if field == "registration" {
				current.RegistrationID = "replacement"
			} else {
				current.ToolRoots = []string{"/new-tools"}
			}
			writeTestSetupConfig(t, current)
			file := filepath.Join(directory, "readiness.json")
			if err := daemon.WriteBoundReadiness(current, p.ReadinessReport{Ready: true, CheckedAt: "preserve-this"}, "current"); err != nil {
				t.Fatal(err)
			}
			before, err := os.ReadFile(file)
			if err != nil {
				t.Fatal(err)
			}
			registration, err := daemon.BeginSetup(t.Context(), expected, &expected, "")
			if err == nil {
				registration.Close()
				t.Fatal("Delayed setup accepted a changed registration or configuration")
			}
			after, err := os.ReadFile(file)
			if err != nil || string(before) != string(after) {
				t.Fatal("Delayed setup replaced current readiness", err)
			}
			registration, err = daemon.BeginSetup(t.Context(), current, &current, "")
			if err != nil {
				t.Fatal(err)
			}
			defer registration.Close()
			if _, err := daemon.BeginSetup(t.Context(), current, &current, ""); !errors.Is(err, execution.ErrDirectoryInUse) {
				t.Fatal("a stopped edit changed the registered settings during setup", err)
			}
			if err := registration.SaveSources(nil); err != nil {
				t.Fatal(err)
			}
			if err := registration.SaveToolRoots(nil); err != nil {
				t.Fatal(err)
			}
			if _, err := saveRunnerReadiness(context.Background(), registration, errors.New("image unavailable")); err != nil {
				t.Fatal(err)
			}
			status, err := daemon.ReadStatus(directory)
			if err != nil || status.ReadinessState != "recorded" || status.Readiness == nil || status.Readiness.Ready {
				t.Fatal("failed observation did not match its registration", err)
			}
		})
	}
}

func testSetupRegistration(t *testing.T, config daemon.Config) *daemon.Registration {
	t.Helper()
	writeTestSetupConfig(t, config)
	r, err := daemon.OpenRegistration(config.DataDir)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { r.Close() })
	return r
}

type setupProgressHook func([]byte)

func (f setupProgressHook) Write(b []byte) (int, error) { f(b); return len(b), nil }

func TestSetupRejectsEarlierDefaultsAfterConcurrentCAChange(t *testing.T) {
	config := daemon.Config{DataDir: t.TempDir(), ServerURL: "https://camp.example", RunnerID: "runner", RegistrationID: "registration", StorageID: "storage", Credential: "fixture", Executor: "native", Slots: 1, Name: "Test", CAFile: "/earlier-ca.pem"}
	writeTestSetupConfig(t, config)
	dir, manifest := fixtureBundle(t)
	writeBundleManifest(t, dir, manifest)
	var changed bool
	output := setupProgressHook(func(b []byte) {
		if !changed && bytes.Contains(b, []byte("Checking Camp Runner installation")) {
			next := config
			next.CAFile = "/current-ca.pem"
			next.CAFileSet = true
			r, err := daemon.BeginSetup(t.Context(), next, &config, "")
			if err != nil {
				t.Fatal(err)
			}
			r.Close()
			changed = true
		}
	})
	input := runnerInput{reader: strings.NewReader(""), isTerminal: func(io.Reader) bool { return false }}
	err := runRunnerWithInput(t.Context(), []string{"setup", "--data-dir", config.DataDir, "--bundle-dir", dir}, output, input)
	current, readErr := daemon.LoadConfig(config.DataDir)
	if !changed || err == nil || readErr != nil || !strings.Contains(err.Error(), "settings changed") || current.CAFile != "/current-ca.pem" || current.BundleDir != "" {
		t.Fatalf("Delayed setup used outdated trust or installation settings: changed=%t CA=%q err=%v read=%v", changed, current.CAFile, err, readErr)
	}
}

func TestSetupChecksTheRegistrationUsedForPrompts(t *testing.T) {
	for _, exists := range []bool{true, false} {
		t.Run(map[bool]string{true: "saved connection", false: "new connection"}[exists], func(t *testing.T) {
			config := daemon.Config{DataDir: t.TempDir(), ServerURL: "https://camp.example", Name: "Fixture", RunnerID: "runner", RegistrationID: "registration", StorageID: "storage", Executor: "fixture", Slots: 1}
			prompt := "Camp Server URL"
			answers := config.ServerURL + "\n" + config.Name + "\nfixture-code\n"
			if exists {
				writeTestSetupConfig(t, config)
				prompt = "Using saved connection"
				answers = ""
			}
			var changed bool
			output := setupProgressHook(func(b []byte) {
				if !changed && strings.Contains(string(b), prompt) {
					config.DockerSocket = "/current.sock"
					writeTestSetupConfig(t, config)
					changed = true
				}
			})
			input := runnerInput{reader: strings.NewReader(answers), isTerminal: func(io.Reader) bool { return true }, readSecret: readConnectionCode}
			err := runRunnerWithInput(t.Context(), []string{"setup", "--executor", "fixture", "--data-dir", config.DataDir, "--docker-socket", "/earlier.sock"}, output, input)
			current, readErr := daemon.LoadConfig(config.DataDir)
			if !changed || err == nil || !strings.Contains(err.Error(), "settings changed") || readErr != nil || current.DockerSocket != "/current.sock" {
				t.Fatalf("prompt used a different registration basis: changed=%t socket=%q setup=%v read=%v", changed, current.DockerSocket, err, readErr)
			}
		})
	}
}

func TestSetupRetainsOwnershipAfterEnrollment(t *testing.T) {
	config := daemon.Config{DataDir: t.TempDir(), ServerURL: "https://camp.example", RunnerID: "runner", StorageID: "storage", RegistrationID: "registration", Credential: "fixture", Name: "Fixture", Slots: 1, Executor: "fixture"}
	writeTestSetupConfig(t, config)
	var checked bool
	output := setupProgressHook(func(b []byte) {
		if bytes.Contains(b, []byte("registration saved")) {
			_, err := daemon.BeginSetup(t.Context(), config, &config, "")
			if !errors.Is(err, execution.ErrDirectoryInUse) {
				t.Fatal("Another setup acquired the registration between enrollment and installation", err)
			}
			checked = true
		}
	})
	input := runnerInput{reader: strings.NewReader(""), isTerminal: func(io.Reader) bool { return false }}
	err := runRunnerWithInput(t.Context(), []string{"setup", "--data-dir", config.DataDir, "--docker-socket", "/selected.sock"}, output, input)
	if err != nil || !checked {
		t.Fatal("setup did not preserve the selected installation", err)
	}
	saved, err := daemon.LoadConfig(config.DataDir)
	if err != nil || saved.DockerSocket != "/selected.sock" {
		t.Fatal("Setup lost its selected socket", err)
	}
}
