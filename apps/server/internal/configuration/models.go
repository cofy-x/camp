// Package configuration owns private, versioned operator and administrator settings.
package configuration

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strconv"
	"strings"
	"sync"
	"unicode/utf8"

	"github.com/cofy-x/camp/apps/server/internal/orchestration"
)

type Model struct {
	Model           string `json:"model"`
	ReasoningEffort string `json:"reasoningEffort,omitempty"`
	BaseURL         string `json:"baseUrl"`
	APIKey          string `json:"-"`
	MaxTokens       int    `json:"maxTokens"`
	MaxSteps        int    `json:"maxSteps"`
	TimeoutSeconds  int    `json:"timeoutSeconds"`
}

// ExecutionBudget is the part of a model revision frozen with an admitted Run,
// task or assessment. Private provider settings stay with the revision owner.
func (m Model) ExecutionBudget(revision string) orchestration.ExecutionBudget {
	return orchestration.ExecutionBudget{
		Model: m.Model, RuntimeKey: revision, MaxTokens: m.MaxTokens,
		MaxSteps: m.MaxSteps, TimeoutSeconds: m.TimeoutSeconds,
	}
}

type Overrides struct{ Environment, EnvFile map[string]string }
type Field struct {
	Source     string `json:"source"`
	Overridden bool   `json:"overridden"`
}
type View struct {
	Model
	APIKeyConfigured bool             `json:"apiKeyConfigured"`
	Revision         string           `json:"revision"`
	Fields           map[string]Field `json:"fields"`
}
type Update struct {
	Model           *string `json:"model,omitempty"`
	ReasoningEffort *string `json:"reasoningEffort,omitempty"`
	BaseURL         *string `json:"baseUrl,omitempty"`
	APIKey          *string `json:"apiKey,omitempty"`
	ClearAPIKey     bool    `json:"clearApiKey,omitempty"`
	MaxTokens       *int    `json:"maxTokens,omitempty"`
	MaxSteps        *int    `json:"maxSteps,omitempty"`
	TimeoutSeconds  *int    `json:"timeoutSeconds,omitempty"`
}
type Error struct{ Code, Message string }

func (e *Error) Error() string { return e.Message }

type saved struct {
	Revision string            `json:"revision"`
	Managed  map[string]string `json:"managed"`
}
type version struct {
	Revision string `json:"revision"`
	Model    Model  `json:"model"`
	APIKey   string `json:"apiKey"`
}
type Models struct {
	mu        sync.RWMutex
	directory string
	defaults  Model
	overrides Overrides
	saved     saved
	current   Model
	fields    map[string]Field
	versions  map[string]Model
	redactor  *modelRedactor
}

func Defaults() Model {
	return Model{Model: "deepseek-v4-pro", BaseURL: "https://api.deepseek.com/anthropic", MaxTokens: 8192, MaxSteps: 32, TimeoutSeconds: 600}
}

func Open(directory string, defaults Model, overrides Overrides) (*Models, error) {
	for _, name := range []string{directory, filepath.Join(directory, "versions")} {
		if err := preparePrivateDirectory(name, "Private settings directories must not be symbolic links"); err != nil {
			return nil, err
		}
	}
	m := &Models{directory: directory, defaults: defaults, overrides: overrides, versions: map[string]Model{}}
	m.saved.Managed = map[string]string{}
	if err := readPrivateJSON(filepath.Join(directory, "models.json"), &m.saved); err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	if m.saved.Managed == nil {
		m.saved.Managed = map[string]string{}
	}
	effective, metadata, err := m.resolve(m.saved.Managed)
	if err != nil {
		return nil, err
	}
	if m.saved.Revision != "" {
		old, err := m.readVersion(m.saved.Revision)
		if err != nil {
			return nil, err
		}
		if reflect.DeepEqual(old, effective) {
			m.current, m.fields = effective, metadata
			return m, nil
		}
	}
	if err := m.commit(effective, metadata, m.saved.Managed); err != nil {
		return nil, err
	}
	return m, nil
}

func (m *Models) resolve(managed map[string]string) (Model, map[string]Field, error) {
	model, metadata, issue := m.overrides.resolve(m.defaults, managed)
	if issue != nil {
		return Model{}, nil, &Error{"invalid_settings", issue.message}
	}
	return model, metadata, nil
}

func (o Overrides) resolve(defaults Model, managed map[string]string) (Model, map[string]Field, *modelProblem) {
	values := map[string]string{
		"apiKey": defaults.APIKey, "baseUrl": defaults.BaseURL, "model": defaults.Model,
		"reasoningEffort": defaults.ReasoningEffort, "maxTokens": strconv.Itoa(defaults.MaxTokens),
		"maxSteps": strconv.Itoa(defaults.MaxSteps), "timeoutSeconds": strconv.Itoa(defaults.TimeoutSeconds),
	}
	metadata := map[string]Field{}
	for _, field := range modelFields {
		key := field.key
		metadata[key] = Field{Source: "default"}
		if value, ok := managed[key]; ok {
			values[key] = value
			metadata[key] = Field{Source: "managed"}
		}
		if value := o.EnvFile[key]; value != "" {
			values[key] = value
			metadata[key] = Field{Source: "env-file", Overridden: true}
		}
		if value := o.Environment[key]; value != "" {
			values[key] = value
			metadata[key] = Field{Source: "environment", Overridden: true}
		}
	}
	result := Model{APIKey: values["apiKey"], BaseURL: values["baseUrl"], Model: values["model"], ReasoningEffort: values["reasoningEffort"]}
	result.MaxTokens, _ = strconv.Atoi(values["maxTokens"])
	result.MaxSteps, _ = strconv.Atoi(values["maxSteps"])
	result.TimeoutSeconds, _ = strconv.Atoi(values["timeoutSeconds"])
	return result, metadata, result.problem()
}

type modelProblem struct{ message, variableMessage string }

func (m Model) problem() *modelProblem {
	if !ValidReasoningEffort(m.ReasoningEffort) {
		return &modelProblem{
			message:         "Choose provider default, off, low, high or max reasoning effort.",
			variableMessage: "CAMP_DSH_REASONING_EFFORT must be off, low, high or max when set",
		}
	}
	for _, value := range []string{m.APIKey, m.BaseURL, m.Model} {
		if !utf8.ValidString(value) || strings.ContainsAny(value, "\x00\r\n") || len(value) > 8192 {
			return &modelProblem{message: "Model settings must be bounded, single-line UTF-8 values."}
		}
	}
	if strings.TrimSpace(m.Model) == "" || len(m.Model) > 128 {
		return &modelProblem{message: "Provide a model name of at most 128 bytes."}
	}
	u, err := url.Parse(m.BaseURL)
	if err != nil || u.Hostname() == "" || (u.Scheme != "http" && u.Scheme != "https") || u.User != nil || u.RawQuery != "" || u.Fragment != "" {
		return &modelProblem{
			message:         "The model URL must be HTTP(S), without credentials, query parameters, or a fragment.",
			variableMessage: "DEEPSEEK_BASE_URL must be an HTTP(S) URL without credentials, query parameters, or a fragment",
		}
	}
	for _, budget := range []struct {
		variable   string
		value, max int
	}{
		{"CAMP_DSH_MAX_TOKENS", m.MaxTokens, 8192},
		{"CAMP_DSH_MAX_STEPS", m.MaxSteps, 32},
		{"CAMP_DSH_TIMEOUT_SECONDS", m.TimeoutSeconds, 900},
	} {
		if budget.value < 1 || budget.value > budget.max {
			return &modelProblem{
				message:         "Use 1–8192 output tokens, 1–32 observed steps, and a 1–900 second timeout.",
				variableMessage: fmt.Sprintf("%s must be an integer between 1 and %d", budget.variable, budget.max),
			}
		}
	}
	return nil
}
func (m *Models) Snapshot() (string, Model) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	return m.saved.Revision, m.current
}
func (m *Models) View() View { m.mu.RLock(); defer m.mu.RUnlock(); return m.view() }
func (m *Models) view() View {
	metadata := map[string]Field{}
	for k, v := range m.fields {
		metadata[k] = v
	}
	model := m.current
	model.APIKey = ""
	return View{Model: model, APIKeyConfigured: m.current.APIKey != "", Revision: m.saved.Revision, Fields: metadata}
}
func (m *Models) Update(input Update) (View, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if input.APIKey != nil && input.ClearAPIKey {
		return View{}, &Error{"invalid_settings", "Replace or clear the model key, not both."}
	}
	edits := map[string]string{}
	for key, value := range map[string]*string{"model": input.Model, "baseUrl": input.BaseURL, "apiKey": input.APIKey, "reasoningEffort": input.ReasoningEffort} {
		if value != nil {
			edits[key] = *value
		}
	}
	for key, value := range map[string]*int{"maxTokens": input.MaxTokens, "maxSteps": input.MaxSteps, "timeoutSeconds": input.TimeoutSeconds} {
		if value != nil {
			edits[key] = strconv.Itoa(*value)
		}
	}
	if input.ClearAPIKey {
		edits["apiKey"] = ""
	}
	if len(edits) == 0 {
		return View{}, &Error{"invalid_settings", "Provide at least one model setting."}
	}
	managed := map[string]string{}
	for k, v := range m.saved.Managed {
		managed[k] = v
	}
	for k, v := range edits {
		if m.fields[k].Overridden {
			return View{}, &Error{"settings_overridden", fmt.Sprintf("%s is controlled by %s. Change that source and restart Camp.", k, m.fields[k].Source)}
		}
		managed[k] = v
	}
	effective, metadata, err := m.resolve(managed)
	if err != nil {
		return View{}, err
	}
	if err := m.commit(effective, metadata, managed); err != nil {
		return View{}, err
	}
	return m.view(), nil
}
func (m *Models) commit(model Model, metadata map[string]Field, managed map[string]string) error {
	revision := m.saved.Revision
	if revision == "" || !reflect.DeepEqual(model, m.current) {
		var bytes [16]byte
		if _, err := rand.Read(bytes[:]); err != nil {
			return err
		}
		revision = hex.EncodeToString(bytes[:])
		record := version{Revision: revision, Model: model, APIKey: model.APIKey}
		if err := writePrivateJSON(filepath.Join(m.directory, "versions", revision+".json"), record); err != nil {
			return err
		}
	}
	next := saved{Revision: revision, Managed: managed}
	if err := writePrivateJSON(filepath.Join(m.directory, "models.json"), next); err != nil {
		return err
	}
	m.saved, m.current, m.fields = next, model, metadata
	m.cacheVersion(revision, model)
	return nil
}
func (m *Models) Resolve(revision string) (Model, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.readVersion(revision)
}
func (m *Models) readVersion(revision string) (Model, error) {
	if len(revision) != 32 {
		return Model{}, &Error{"configuration_missing", "The private model configuration for this request is unavailable."}
	}
	if _, err := hex.DecodeString(revision); err != nil {
		return Model{}, &Error{"configuration_missing", "The private model configuration for this request is unavailable."}
	}
	if v, ok := m.versions[revision]; ok {
		return v, nil
	}
	var record version
	if err := readPrivateJSON(filepath.Join(m.directory, "versions", revision+".json"), &record); err != nil {
		return Model{}, &Error{"configuration_missing", "The private model configuration for this request is unavailable. Restore its configuration backup or send a new request."}
	}
	record.Model.APIKey = record.APIKey
	if record.Revision != revision || record.Model.problem() != nil {
		return Model{}, errors.New("The private model configuration version is invalid")
	}
	m.cacheVersion(revision, record.Model)
	return record.Model, nil
}

// cacheVersion runs under the model lock or during Open before publication.
// Revisions can share one key across changes to the model name and budgets.
func (m *Models) cacheVersion(revision string, model Model) {
	m.versions[revision] = model
	key := model.APIKey
	if key == "" {
		return
	}
	initial := key[0]
	if m.redactor != nil && slices.Contains(m.redactor.byInitial[initial], key) {
		return
	}
	// Readers keep using their immutable snapshot while another revision loads.
	var next modelRedactor
	if m.redactor != nil {
		next = *m.redactor
	}
	if len(next.byInitial[initial]) == 0 {
		next.initialCount++
		next.initial = initial
	}
	next.byInitial[initial] = append(slices.Clone(next.byInitial[initial]), key)
	m.redactor = &next
}

func (m *Models) Redact(text string) string {
	m.mu.RLock()
	redactor := m.redactor
	m.mu.RUnlock()
	return redactor.replace(text)
}

type modelRedactor struct {
	byInitial    [256][]string
	initialCount int
	initial      byte // used when all keys share their first byte
}

func (r *modelRedactor) replace(text string) string {
	if r == nil {
		return text
	}
	var output strings.Builder
	hiddenUntil := 0
	for start := 0; start < len(text); start++ {
		if r.initialCount == 1 {
			delta := strings.IndexByte(text[start:], r.initial)
			if delta < 0 {
				break
			}
			start += delta
		}
		// Inspect starts inside an earlier match too. Its hidden range can be
		// extended by a second key, including another occurrence of the same key.
		end := hiddenUntil
		for _, key := range r.byInitial[text[start]] {
			if start+len(key) > end && strings.HasPrefix(text[start:], key) {
				end = start + len(key)
			}
		}
		if end == hiddenUntil {
			continue
		}
		if start >= hiddenUntil {
			if hiddenUntil == 0 {
				output.Grow(len(text))
			}
			output.WriteString(text[hiddenUntil:start])
			output.WriteString("[REDACTED]")
		}
		hiddenUntil = end
	}
	if hiddenUntil == 0 {
		return text
	}
	output.WriteString(text[hiddenUntil:])
	return output.String()
}
