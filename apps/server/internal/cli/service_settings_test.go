package cli

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/cofy-x/camp/apps/server/internal/configuration"
)

func privateEnv(t *testing.T, filename, content string) {
	t.Helper()
	if err := os.WriteFile(filename, []byte(content), 0600); err != nil {
		t.Fatal(err)
	}
}

func readConfiguredModel(t *testing.T, options serveOptions, getenv func(string) string, cwd string) (configuration.Model, configuration.View) {
	t.Helper()
	overrides, err := readModelOverrides(options, getenv, cwd)
	if err != nil {
		t.Fatal(err)
	}
	models, err := configuration.Open(filepath.Join(t.TempDir(), "settings"), configuration.Defaults(), overrides)
	if err != nil {
		t.Fatal(err)
	}
	_, model := models.Snapshot()
	return model, models.View()
}

func TestReasoningEffortPrivateConfigurationPrecedence(t *testing.T) {
	cwd := t.TempDir()
	privateEnv(t, filepath.Join(cwd, ".env"), "CAMP_DSH_REASONING_EFFORT=low\n")
	for _, effort := range []string{"off", "low", "high", "max", ""} {
		settings, view := readConfiguredModel(t, serveOptions{}, func(key string) string {
			if key == "CAMP_DSH_REASONING_EFFORT" {
				return effort
			}
			return ""
		}, cwd)
		want := effort
		if want == "" {
			want = "low"
		}
		source := "environment"
		if effort == "" {
			source = "env-file"
		}
		if settings.ReasoningEffort != want || view.Fields["reasoningEffort"] != (configuration.Field{Source: source, Overridden: true}) {
			t.Fatalf("reasoning effort %q lost precedence or source", effort)
		}
	}
	if _, err := readModelOverrides(serveOptions{}, func(key string) string {
		if key == "CAMP_DSH_REASONING_EFFORT" {
			return "unsupported"
		}
		return ""
	}, cwd); err == nil {
		t.Fatal("unknown reasoning effort accepted")
	}
}

func TestDSHConfigDefaultsAndEnvironmentAllowlist(t *testing.T) {
	cwd := t.TempDir()
	accessed := make(map[string]bool)
	config, _ := readConfiguredModel(t, serveOptions{}, func(key string) string {
		accessed[key] = true
		return ""
	}, cwd)
	if config.APIKey != "" || config.Model != "deepseek-v4-pro" || config.BaseURL != "https://api.deepseek.com/anthropic" || config.MaxTokens != 8192 || config.MaxSteps != 32 || config.TimeoutSeconds != 600 {
		t.Fatal("DSH defaults do not match the documented configuration")
	}
	want := map[string]bool{
		"CAMP_ENV_FILE": true, "DEEPSEEK_API_KEY": true, "DEEPSEEK_BASE_URL": true,
		"CAMP_DSH_MODEL": true, "CAMP_DSH_REASONING_EFFORT": true, "CAMP_DSH_MAX_TOKENS": true,
		"CAMP_DSH_MAX_STEPS": true, "CAMP_DSH_TIMEOUT_SECONDS": true,
	}
	if !reflect.DeepEqual(accessed, want) {
		t.Errorf("unexpected environment variable lookups: %v", accessed)
	}
}

func TestDSHConfigPrecedence(t *testing.T) {
	cwd := t.TempDir()
	privateEnv(t, filepath.Join(cwd, ".env"), "DEEPSEEK_API_KEY=default-file-value\nCAMP_DSH_MAX_STEPS=2\n")
	privateEnv(t, filepath.Join(cwd, "selected.env"), "DEEPSEEK_API_KEY=selected-file-value\nCAMP_DSH_MAX_STEPS=3\nCAMP_DSH_RUNTIME=local-runtime\n")
	privateEnv(t, filepath.Join(cwd, "explicit.env"), "DEEPSEEK_API_KEY=explicit-file-value\nCAMP_DSH_MAX_STEPS=4\nCAMP_DSH_MAX_TOKENS=1024\nCAMP_DSH_TIMEOUT_SECONDS=30\nCAMP_DSH_MODEL=test-model\nCAMP_DSH_NODE=node-custom\nDEEPSEEK_BASE_URL=https://model.invalid/v1\n")
	for _, test := range []struct {
		name    string
		options serveOptions
		env     map[string]string
		wantKey string
		steps   int
	}{
		{name: "default file", wantKey: "default-file-value", steps: 2},
		{name: "env selects file", env: map[string]string{"CAMP_ENV_FILE": "selected.env"}, wantKey: "selected-file-value", steps: 3},
		{name: "flag selects file", options: serveOptions{envFile: "explicit.env"}, env: map[string]string{"CAMP_ENV_FILE": "missing.env"}, wantKey: "explicit-file-value", steps: 4},
		{name: "process overrides file", options: serveOptions{envFile: "explicit.env"}, env: map[string]string{"DEEPSEEK_API_KEY": "process-value", "CAMP_DSH_MAX_STEPS": "6"}, wantKey: "process-value", steps: 6},
		{name: "real project budget", env: map[string]string{"CAMP_DSH_MAX_STEPS": "24"}, wantKey: "default-file-value", steps: 24},
		{name: "maximum step budget", env: map[string]string{"CAMP_DSH_MAX_STEPS": "32"}, wantKey: "default-file-value", steps: 32},
		{name: "empty process uses file", options: serveOptions{envFile: "explicit.env"}, env: map[string]string{"DEEPSEEK_API_KEY": "", "CAMP_DSH_MAX_STEPS": ""}, wantKey: "explicit-file-value", steps: 4},
	} {
		t.Run(test.name, func(t *testing.T) {
			config, _ := readConfiguredModel(t, test.options, func(key string) string { return test.env[key] }, cwd)
			if config.APIKey != test.wantKey || config.MaxSteps != test.steps {
				t.Fatal("configuration precedence failed")
			}
			if test.options.envFile != "" && (config.Model != "test-model" || config.BaseURL != "https://model.invalid/v1" || config.MaxTokens != 1024 || config.TimeoutSeconds != 30) {
				t.Fatal("selected file fields were not resolved")
			}

		})
	}
}

func TestShadowedFileBudgetUsesEffectiveOverride(t *testing.T) {
	cwd := t.TempDir()
	privateEnv(t, filepath.Join(cwd, ".env"), "CAMP_DSH_MAX_STEPS=invalid\n")
	model, view := readConfiguredModel(t, serveOptions{}, func(key string) string {
		if key == "CAMP_DSH_MAX_STEPS" {
			return "+02"
		}
		return ""
	}, cwd)
	if model.MaxSteps != 2 || view.Fields["maxSteps"] != (configuration.Field{Source: "environment", Overridden: true}) {
		t.Fatal("the effective process budget was not retained")
	}
}

func TestDSHEnvParserReadsOnlyLiteralAllowlistedValues(t *testing.T) {
	input := `# private values
UNRELATED="a deliberately malformed unrelated variable
export DEEPSEEK_API_KEY = 'literal-$DO_NOT_EXPAND-$(do-not-run)' # comment
CAMP_DSH_MODEL="literal-model"
CAMP_DSH_NODE=/path/with space/node # comment
DEEPSEEK_BASE_URL=https://example.invalid/api#literal
CAMP_DSH_RUNTIME=
`
	values, err := parseDSHEnv(strings.NewReader(input))
	if err != nil {
		t.Fatal(err)
	}
	want := map[string]string{
		"DEEPSEEK_API_KEY":  "literal-$DO_NOT_EXPAND-$(do-not-run)",
		"CAMP_DSH_MODEL":    "literal-model",
		"DEEPSEEK_BASE_URL": "https://example.invalid/api#literal",
	}
	if !reflect.DeepEqual(values, want) {
		t.Fatal("parser expanded or incorrectly interpreted literal values")
	}
}

func TestDSHEnvErrorsNeverIncludeValues(t *testing.T) {
	const secret = "private-sentinel-never-echo"
	for _, input := range []string{
		"DEEPSEEK_API_KEY '" + secret + "'",
		"DEEPSEEK_API_KEY=\"" + secret,
		"DEEPSEEK_API_KEY='" + secret + "' trailing",
		"DEEPSEEK_API_KEY=" + secret + "\nDEEPSEEK_API_KEY=duplicate",
		"DEEPSEEK_API_KEY=" + secret + "\x00",
	} {
		_, err := parseDSHEnv(strings.NewReader(input))
		if err == nil || strings.Contains(err.Error(), secret) || !strings.Contains(err.Error(), "DEEPSEEK_API_KEY") || !strings.Contains(err.Error(), "line") {
			t.Fatalf("parser did not return a safe, located error: %v", err)
		}
	}
}

func TestDSHConfigAcceptsExplicitProjectTimeout(t *testing.T) {
	for _, seconds := range []int{600, 900} {
		config, _ := readConfiguredModel(t, serveOptions{}, func(key string) string {
			if key == "CAMP_DSH_TIMEOUT_SECONDS" {
				return fmt.Sprint(seconds)
			}
			return ""
		}, t.TempDir())
		if config.TimeoutSeconds != seconds {
			t.Fatal("explicit project deadline was not retained")
		}
	}
}

func TestDSHConfigRejectsUnsafeBudgetsWithoutEchoingValues(t *testing.T) {
	cwd := t.TempDir()
	for key, maximum := range map[string]string{"CAMP_DSH_MAX_TOKENS": "8193", "CAMP_DSH_MAX_STEPS": "33", "CAMP_DSH_TIMEOUT_SECONDS": "901"} {
		for _, value := range []string{"0", "-1", maximum, "secret-sentinel", "99999999999999999999999999999999"} {
			_, err := readModelOverrides(serveOptions{}, func(name string) string {
				if name == key {
					return value
				}
				return ""
			}, cwd)
			if err == nil || !strings.Contains(err.Error(), key) || strings.Contains(err.Error(), "secret-sentinel") {
				t.Fatalf("budget validation did not safely identify %s: %v", key, err)
			}
		}
	}
	for _, value := range []string{"https://user:secret-sentinel@example.invalid", "https://example.invalid?secret-sentinel", "secret-sentinel", "https://example.invalid\nsecret-sentinel"} {
		_, err := readModelOverrides(serveOptions{}, func(key string) string {
			if key == "DEEPSEEK_BASE_URL" {
				return value
			}
			return ""
		}, cwd)
		if err == nil || !strings.Contains(err.Error(), "DEEPSEEK_BASE_URL") || strings.Contains(err.Error(), "secret-sentinel") {
			t.Fatalf("URL validation did not safely identify its key: %v", err)
		}
	}
}

func TestDSHEnvSelectionAndPrivacy(t *testing.T) {
	cwd := t.TempDir()
	if _, err := readModelOverrides(serveOptions{envFile: "missing"}, func(string) string { return "" }, cwd); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("missing explicit file: %v", err)
	}
	if _, err := readModelOverrides(serveOptions{}, func(key string) string {
		if key == "CAMP_ENV_FILE" {
			return "missing"
		}
		return ""
	}, cwd); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("missing environment-selected file: %v", err)
	}
	if _, err := readPrivateEnv(cwd, true); err == nil {
		t.Fatal("accepted a directory as a private env file")
	}
	filename := filepath.Join(cwd, ".env")
	privateEnv(t, filename, "DEEPSEEK_API_KEY=file-value\n")
	if runtime.GOOS != "windows" {
		if err := os.Chmod(filename, 0644); err != nil {
			t.Fatal(err)
		}
		if _, err := readPrivateEnv(filename, true); err == nil || !strings.Contains(err.Error(), "owner") {
			t.Fatalf("public env file not rejected: %v", err)
		}
		if err := os.Chmod(filename, 0400); err != nil {
			t.Fatal(err)
		}
		if _, err := readPrivateEnv(filename, true); err != nil {
			t.Fatalf("private read-only env file rejected: %v", err)
		}
	}
}

func TestDSHConfigFailureDoesNotStartService(t *testing.T) {
	dataDir := filepath.Join(t.TempDir(), "must-not-exist")
	filename := filepath.Join(t.TempDir(), "private.env")
	privateEnv(t, filename, "DEEPSEEK_API_KEY='private-sentinel\n")
	var output bytes.Buffer
	err := Run(context.Background(), []string{"serve", "--addr", "127.0.0.1:0", "--data-dir", dataDir, "--env-file", filename}, &output, "dev")
	if err == nil || strings.Contains(err.Error(), "private-sentinel") || output.Len() != 0 {
		t.Fatalf("configuration failure was not safely returned: %v", err)
	}
	if _, err := os.Stat(dataDir); !os.IsNotExist(err) {
		t.Fatalf("configuration failure created service data: %v", err)
	}
}

func TestInvalidModelOverridesFailBeforeServerCreatesData(t *testing.T) {
	for _, test := range []struct{ key, value, message string }{
		{"CAMP_DSH_MODEL", strings.Repeat("m", 129), "Provide a model name of at most 128 bytes."},
		{"CAMP_DSH_MODEL", "   ", "Provide a model name of at most 128 bytes."},
		{"DEEPSEEK_API_KEY", strings.Repeat("x", 8193), "Model settings must be bounded, single-line UTF-8 values."},
	} {
		dataDir := filepath.Join(t.TempDir(), "service-data")
		filename := filepath.Join(t.TempDir(), "empty.env")
		privateEnv(t, filename, "")
		var output bytes.Buffer
		ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
		err := runServe(ctx, serveOptions{envFile: filename, dataDir: dataDir}, &output, func(key string) string {
			if key == test.key {
				return test.value
			}
			return ""
		}, nil)
		cancel()
		if err == nil || !strings.HasSuffix(err.Error(), test.message) || output.Len() != 0 {
			t.Fatalf("unexpected error for %s: %v", test.key, err)
		}
		if _, err := os.Stat(dataDir); !errors.Is(err, os.ErrNotExist) {
			t.Errorf("invalid %s created the Server data directory", test.key)
		}
	}
}

func TestServerSettingsIgnoreNativeExecutorPaths(t *testing.T) {
	cwd := t.TempDir()
	privateEnv(t, filepath.Join(cwd, ".env"), "CAMP_LAYERFS_RUNTIME=private-runtime\nCAMP_SANDBOX_HELPER=private-helper\nCAMP_DOCKER_SOCKET=/untrusted/file.sock\n")
	accessed := map[string]bool{}
	_, err := readModelOverrides(serveOptions{}, func(key string) string { accessed[key] = true; return "" }, cwd)
	if err != nil {
		t.Fatal(err)
	}
	for _, key := range []string{"CAMP_DSH_RUNTIME", "CAMP_LAYERFS_RUNTIME", "CAMP_SANDBOX_HELPER", "CAMP_DOCKER_SOCKET"} {
		if accessed[key] {
			t.Fatal("Server read a native execution setting", key)
		}
	}
}
