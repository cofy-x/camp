package configuration

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"
)

func ptr[T any](v T) *T { return &v }

func TestNewModelDefaultsRetainExplicitLimitsAndFrozenRevisions(t *testing.T) {
	directory := filepath.Join(t.TempDir(), "settings")
	previous := Defaults()
	previous.MaxTokens, previous.MaxSteps, previous.TimeoutSeconds = 4096, 8, 180
	models, err := Open(directory, previous, Overrides{})
	if err != nil {
		t.Fatal(err)
	}
	frozen, original := models.Snapshot()
	models, err = Open(directory, Defaults(), Overrides{})
	if err != nil || models.View().MaxTokens != 8192 || models.View().MaxSteps != 32 || models.View().TimeoutSeconds != 600 {
		t.Fatal("new configuration did not receive the current defaults", err)
	}
	retained, err := models.Resolve(frozen)
	if err != nil || retained != original {
		t.Fatal("default upgrade changed a frozen model revision", err)
	}
	if _, err = models.Update(Update{MaxTokens: ptr(2048), MaxSteps: ptr(4), TimeoutSeconds: ptr(90)}); err != nil {
		t.Fatal(err)
	}
	models, err = Open(directory, Defaults(), Overrides{})
	if err != nil || models.View().MaxTokens != 2048 || models.View().MaxSteps != 4 || models.View().TimeoutSeconds != 90 {
		t.Fatal("explicitly managed limits were replaced by defaults", err)
	}
}

func TestReasoningSettingsRetainFrozenVersionsAndProviderDefault(t *testing.T) {
	directory := filepath.Join(t.TempDir(), "settings")
	models, err := Open(directory, Defaults(), Overrides{})
	if err != nil {
		t.Fatal(err)
	}
	if models.View().ReasoningEffort != "" {
		t.Fatal("an unset setting changed provider behavior")
	}
	view, err := models.Update(Update{ReasoningEffort: ptr("off")})
	if err != nil || view.ReasoningEffort != "off" || view.Fields["reasoningEffort"].Source != "managed" {
		t.Fatal("explicit reasoning setting was not saved", err)
	}
	frozen := view.Revision
	view, err = models.Update(Update{ReasoningEffort: ptr("high")})
	if err != nil || view.Revision == frozen {
		t.Fatal("reasoning change did not receive a new private revision", err)
	}
	old, err := models.Resolve(frozen)
	if err != nil || old.ReasoningEffort != "off" {
		t.Fatal("new settings reinterpreted an existing request", err)
	}
	if _, err = models.Update(Update{ReasoningEffort: ptr("none")}); err == nil {
		t.Fatal("unsupported SDK reasoning effort accepted")
	}
	view, err = models.Update(Update{ReasoningEffort: ptr("")})
	if err != nil || view.ReasoningEffort != "" {
		t.Fatal("provider default could not be selected", err)
	}
	models, err = Open(directory, Defaults(), Overrides{EnvFile: map[string]string{"reasoningEffort": "low"}, Environment: map[string]string{"reasoningEffort": "max"}})
	if err != nil || models.View().ReasoningEffort != "max" || models.View().Fields["reasoningEffort"].Source != "environment" {
		t.Fatal("reasoning precedence was not preserved", err)
	}
	if _, err = models.Update(Update{ReasoningEffort: ptr("off")}); err == nil {
		t.Fatal("locked reasoning setting was overwritten")
	}
	old, err = models.Resolve(frozen)
	if err != nil || old.ReasoningEffort != "off" {
		t.Fatal("reopening settings changed frozen reasoning", err)
	}
}

func TestRedactCoversOverlappingLoadedValues(t *testing.T) {
	for _, test := range []struct {
		name        string
		keys        []string
		input, want string
	}{
		{"starts inside another", []string{"sun hat", "hatstand"}, "the sun hatstand.", "the [REDACTED]."},
		{"overlap chain", []string{"ab", "bc", "cd"}, "abcd abcd", "[REDACTED] [REDACTED]"},
		{"self overlap", []string{"anana"}, "bananana.", "b[REDACTED]."},
		{"adjacent after overlap", []string{"ab", "bc", "de"}, "abcde", "[REDACTED][REDACTED]"},
		{"same start", []string{"book", "bookcase"}, "bookcase", "[REDACTED]"},
		{"same initial inside", []string{"puppet", "petal"}, "puppetal", "[REDACTED]"},
		{"Unicode overlap", []string{"café", "féline"}, "caféline.", "[REDACTED]."},
		{"replacement stays literal", []string{"pear", "ACT"}, "a pear", "a [REDACTED]"},
		{"no match", []string{"coat", "hat"}, "ordinary output", "ordinary output"},
	} {
		t.Run(test.name, func(t *testing.T) {
			models, err := Open(t.TempDir(), Defaults(), Overrides{})
			if err != nil {
				t.Fatal(err)
			}
			for _, key := range test.keys {
				if _, err := models.Update(Update{APIKey: &key}); err != nil {
					t.Fatal(err)
				}
			}
			if got := models.Redact(test.input); got != test.want {
				t.Fatal("redaction changed the visible text or left part of a match")
			}
		})
	}
}

func TestRedactWhileLoadingDistinctRevisions(t *testing.T) {
	models, err := Open(t.TempDir(), Defaults(), Overrides{})
	if err != nil {
		t.Fatal(err)
	}
	for _, word := range []string{"cloud", "loudly"} {
		if _, err := models.Update(Update{APIKey: &word}); err != nil {
			t.Fatal(err)
		}
	}
	finished := make(chan struct{})
	var readers sync.WaitGroup
	for range 4 {
		readers.Go(func() {
			for {
				if models.Redact("cloudly") != "[REDACTED]" {
					t.Error("a loaded match was left visible")
					return
				}
				select {
				case <-finished:
					return
				default:
				}
			}
		})
	}
	defer func() {
		close(finished)
		readers.Wait()
	}()
	for _, word := range []string{"clover", "cliff", "stone", "straw", "lake"} {
		if _, err := models.Update(Update{APIKey: &word}); err != nil {
			t.Fatal(err)
		}
	}
}

func TestRedactUsesLongestLoadedModelKeyAndPreservesSurroundingText(t *testing.T) {
	directory := t.TempDir()
	models, err := Open(directory, Defaults(), Overrides{})
	if err != nil {
		t.Fatal(err)
	}
	short := "fixture-alpha"
	long := short + "-beta"
	old, err := models.Update(Update{APIKey: &short})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := models.Update(Update{APIKey: &long}); err != nil {
		t.Fatal(err)
	}
	if _, err := models.Update(Update{MaxSteps: ptr(7)}); err != nil {
		t.Fatal(err)
	}
	check := func() {
		t.Helper()
		input := "first " + short + "; second " + long + "."
		for range 64 {
			if models.Redact(input) != "first [REDACTED]; second [REDACTED]." {
				t.Fatal("loaded revisions did not redact the complete matching values")
			}
		}
	}
	check()
	models, err = Open(directory, Defaults(), Overrides{})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := models.Resolve(old.Revision); err != nil {
		t.Fatal(err)
	}
	check()
}

func TestPrecedencePrivateVersionsAndWriteOnlyKey(t *testing.T) {
	directory := filepath.Join(t.TempDir(), "settings")
	models, err := Open(directory, Defaults(), Overrides{})
	if err != nil {
		t.Fatal(err)
	}
	view, err := models.Update(Update{APIKey: ptr("managed-secret"), Model: ptr("managed-model"), MaxSteps: ptr(3)})
	if err != nil {
		t.Fatal(err)
	}
	old := view.Revision
	if !view.APIKeyConfigured || view.Fields["apiKey"].Source != "managed" {
		t.Fatalf("view: %+v", view)
	}
	data, _ := json.Marshal(view)
	var public map[string]any
	_ = json.Unmarshal(data, &public)
	if strings.Contains(string(data), "managed-secret") || public["apiKey"] != nil {
		t.Fatal("key appeared in public view")
	}
	for _, file := range []string{filepath.Join(directory, "models.json"), filepath.Join(directory, "versions", old+".json")} {
		info, err := os.Stat(file)
		if err != nil || info.Mode().Perm() != 0600 {
			t.Fatalf("private permissions: %v %v", info, err)
		}
	}
	models, err = Open(directory, Defaults(), Overrides{EnvFile: map[string]string{"model": "file-model", "apiKey": "file-secret"}, Environment: map[string]string{"model": "process-model"}})
	if err != nil {
		t.Fatal(err)
	}
	view = models.View()
	if view.Model.Model != "process-model" || view.MaxSteps != 3 || view.Fields["apiKey"].Source != "env-file" || !view.Fields["model"].Overridden {
		t.Fatalf("precedence: %+v", view)
	}
	if _, err := models.Update(Update{Model: ptr("ignored")}); err == nil {
		t.Fatal("overridden field accepted")
	}
	frozen, err := models.Resolve(old)
	if err != nil || frozen.APIKey != "managed-secret" || frozen.Model != "managed-model" || frozen.MaxSteps != 3 {
		t.Fatal("queued configuration changed")
	}
	current, _ := models.Snapshot()
	if current == old {
		t.Fatal("effective configuration did not get new identity")
	}
	if text := models.Redact("managed-secret file-secret"); strings.Contains(text, "secret") {
		t.Fatal("private version key was not redacted")
	}
}
func TestSettingsFailureDoesNotChangeEffectiveVersion(t *testing.T) {
	directory := filepath.Join(t.TempDir(), "settings")
	models, err := Open(directory, Defaults(), Overrides{})
	if err != nil {
		t.Fatal(err)
	}
	original, _ := models.Snapshot()
	if _, err := models.Update(Update{BaseURL: ptr("https://secret@provider.invalid")}); err == nil {
		t.Fatal("credential URL accepted")
	}
	if _, err := models.Update(Update{MaxTokens: ptr(99999)}); err == nil {
		t.Fatal("unbounded budget accepted")
	}
	if err := os.Remove(filepath.Join(directory, "models.json")); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(filepath.Join(directory, "models.json"), 0700); err != nil {
		t.Fatal(err)
	}
	if _, err := models.Update(Update{APIKey: ptr("never-published")}); err == nil {
		t.Fatal("failed write accepted")
	}
	actual, model := models.Snapshot()
	if actual != original || model.APIKey != "" {
		t.Fatal("failed write changed effective configuration")
	}
}
func TestPrivateSettingsRejectUnsafePermissionsAndCorruption(t *testing.T) {
	directory := filepath.Join(t.TempDir(), "settings")
	_, err := Open(directory, Defaults(), Overrides{})
	if err != nil {
		t.Fatal(err)
	}
	file := filepath.Join(directory, "models.json")
	if err := os.Chmod(file, 0644); err != nil {
		t.Fatal(err)
	}
	if _, err := Open(directory, Defaults(), Overrides{}); err == nil {
		t.Fatal("public-readable secrets accepted")
	}
	if err := os.WriteFile(file, []byte("invalid"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(file, 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := Open(directory, Defaults(), Overrides{}); err == nil {
		t.Fatal("corruption silently reset")
	}
}

func TestPrivateSettingsRestrictExistingDirectories(t *testing.T) {
	directory := filepath.Join(t.TempDir(), "settings")
	if err := os.MkdirAll(filepath.Join(directory, "versions"), 0755); err != nil {
		t.Fatal(err)
	}
	if _, err := Open(directory, Defaults(), Overrides{}); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{directory, filepath.Join(directory, "versions")} {
		info, err := os.Lstat(name)
		if err != nil || info.Mode().Perm() != 0700 {
			t.Fatal("private settings directory is not restricted", err)
		}
	}
	linked := filepath.Join(t.TempDir(), "settings")
	if err := os.Symlink(directory, linked); err != nil {
		t.Fatal(err)
	}
	if _, err := Open(linked, Defaults(), Overrides{}); err == nil {
		t.Fatal("symlink settings directory accepted")
	}
}
func TestImportPolicyDefaultsAndSymlinkBoundary(t *testing.T) {
	if _, err := (ImportPolicy{}).Resolve("/tmp"); err == nil {
		t.Fatal("import enabled by default")
	}
	allowed, outside := t.TempDir(), t.TempDir()
	// macOS temporary paths may contain the system /var -> /private/var alias.
	allowed, err := filepath.EvalSymlinks(allowed)
	if err != nil {
		t.Fatal(err)
	}
	policy, err := NewImportPolicy([]string{allowed})
	if err != nil {
		t.Fatal(err)
	}
	if got, err := policy.Resolve(allowed); err != nil || got != allowed {
		t.Fatal("allowed root rejected")
	}
	if err := os.Symlink(outside, filepath.Join(allowed, "escape")); err != nil {
		t.Fatal(err)
	}
	if _, err := policy.Resolve(filepath.Join(allowed, "escape")); err == nil {
		t.Fatal("symlink import escape accepted")
	}
	if _, err := policy.Resolve(allowed + "-sibling"); err == nil {
		t.Fatal("prefix sibling accepted")
	}
}

func TestExecutionBudgetProjectsOnlyFrozenModelLimits(t *testing.T) {
	model := Model{
		Model: "configured-model", BaseURL: "https://provider.invalid", APIKey: "synthetic-key",
		ReasoningEffort: "high", MaxTokens: 2560, MaxSteps: 11, TimeoutSeconds: 90,
	}
	budget := model.ExecutionBudget("frozen-revision")
	body, err := json.Marshal(budget)
	if err != nil {
		t.Fatal(err)
	}
	if string(body) != `{"model":"configured-model","runtimeKey":"frozen-revision","maxTokens":2560,"maxSteps":11,"timeoutSeconds":90}` {
		t.Fatal("execution budget does not match its public persisted fields")
	}
}

func BenchmarkRedactAcrossModelRevisions(b *testing.B) {
	models, err := Open(b.TempDir(), Defaults(), Overrides{})
	if err != nil {
		b.Fatal(err)
	}
	key := "fixture-alpha"
	for i := range 128 {
		if _, err := models.Update(Update{APIKey: &key, Model: ptr("fixture-" + strconv.Itoa(i))}); err != nil {
			b.Fatal(err)
		}
	}
	text := strings.Repeat("ordinary run output ", 200)
	for _, sample := range []struct{ name, text string }{
		{"no-match", text}, {"one-match", text + key},
	} {
		b.Run(sample.name, func(b *testing.B) {
			b.ReportAllocs()
			for b.Loop() {
				models.Redact(sample.text)
			}
		})
	}
}
