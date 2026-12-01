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
	if _, err = daemon.OpenSetupRegistration(daemon.Config{DataDir: directory}); !errors.Is(err, execution.ErrDirectoryInUse) {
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
	expected := daemon.Config{DataDir: directory, RunnerID: "runner", StorageID: "storage", RegistrationID: "registration", Executor: "native", Slots: 1, DockerSocket: filepath.Join(directory, "missing.sock")}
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
			registration, err := daemon.OpenSetupRegistration(expected)
			if err == nil {
				registration.Close()
				t.Fatal("Delayed setup accepted a changed registration or configuration")
			}
			after, err := os.ReadFile(file)
			if err != nil || string(before) != string(after) {
				t.Fatal("Delayed setup replaced current readiness", err)
			}
			registration, err = daemon.OpenSetupRegistration(current)
			if err != nil {
				t.Fatal(err)
			}
			defer registration.Close()
			if err := current.SaveSources(nil); !errors.Is(err, execution.ErrDirectoryInUse) {
				t.Fatal("a stopped edit changed the registered settings during setup", err)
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
	r, err := daemon.OpenSetupRegistration(config)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { r.Close() })
	return r
}

type setupProgressHook func([]byte)

func (f setupProgressHook) Write(b []byte) (int, error) { f(b); return len(b), nil }

func TestSetupRejectsChangedSelectionBeforePreparingRuntime(t *testing.T) {
	config := daemon.Config{DataDir: t.TempDir(), ServerURL: "https://camp.example", RunnerID: "runner", StorageID: "storage", RegistrationID: "registration", Credential: "fixture", Name: "Fixture", Slots: 1, Executor: "fixture"}
	writeTestSetupConfig(t, config)
	source := t.TempDir()
	changed := false
	output := setupProgressHook(func(b []byte) {
		if bytes.Contains(b, []byte("registration saved")) {
			if err := config.SaveSources(map[string]string{"project": source}); err != nil {
				t.Fatal(err)
			}
			changed = true
		}
	})
	input := runnerInput{reader: strings.NewReader(""), isTerminal: func(io.Reader) bool { return false }}
	err := runRunnerWithInput(t.Context(), []string{"setup", "--data-dir", config.DataDir, "--docker-socket", "/delayed.sock"}, output, input)
	if !changed || err == nil || !strings.Contains(err.Error(), "settings changed") {
		t.Fatal("Delayed setup continued after a concurrent settings change", err)
	}
	saved, err := daemon.LoadConfig(config.DataDir)
	if err != nil || saved.DockerSocket != "" || saved.Sources["project"] != source {
		t.Fatal("Delayed setup changed the newer saved settings", err)
	}
}
