package configuration

import (
	"errors"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"
)

var modelFields = []struct{ key, variable string }{
	{"apiKey", "DEEPSEEK_API_KEY"},
	{"baseUrl", "DEEPSEEK_BASE_URL"},
	{"model", "CAMP_DSH_MODEL"},
	{"reasoningEffort", "CAMP_DSH_REASONING_EFFORT"},
	{"maxTokens", "CAMP_DSH_MAX_TOKENS"},
	{"maxSteps", "CAMP_DSH_MAX_STEPS"},
	{"timeoutSeconds", "CAMP_DSH_TIMEOUT_SECONDS"},
}

// IsModelVariable identifies the private settings accepted by the literal env-file reader.
func IsModelVariable(name string) bool {
	for _, field := range modelFields {
		if field.variable == name {
			return true
		}
	}
	return false
}

// ReadModelOverrides preserves both source layers and validates their effective
// model before serve creates its data directory.
func ReadModelOverrides(envFile map[string]string, getenv func(string) string) (Overrides, error) {
	overrides := Overrides{Environment: map[string]string{}, EnvFile: map[string]string{}}
	for _, field := range modelFields {
		if value := envFile[field.variable]; value != "" {
			overrides.EnvFile[field.key] = value
		}
		if value := getenv(field.variable); value != "" {
			if !utf8.ValidString(value) || strings.ContainsAny(value, "\x00\r\n") {
				return Overrides{}, fmt.Errorf("%s must be a single-line UTF-8 value", field.variable)
			}
			overrides.Environment[field.key] = value
		}
	}
	if _, _, issue := overrides.resolve(Defaults(), nil); issue != nil {
		if issue.variableMessage != "" {
			return Overrides{}, errors.New(issue.variableMessage)
		}
		return Overrides{}, errors.New(issue.message)
	}
	return overrides, nil
}

// ModelInput contains only model defaults and explicit private overrides.
// Native runtimes and document workers have separate configuration owners.
type ModelInput struct {
	APIKey, BaseURL, Model, ReasoningEffort string
	MaxTokens, MaxSteps                     int
	Timeout                                 time.Duration
	ModelOverrides                          *Overrides
}

func (c ModelInput) ModelDefaults() Model {
	model := Defaults()
	if c.ModelOverrides != nil {
		return model
	}
	model.APIKey = c.APIKey
	model.ReasoningEffort = c.ReasoningEffort
	if c.Model != "" {
		model.Model = c.Model
	}
	if c.BaseURL != "" {
		model.BaseURL = c.BaseURL
	}
	if c.MaxTokens > 0 {
		model.MaxTokens = c.MaxTokens
	}
	if c.MaxSteps > 0 {
		model.MaxSteps = c.MaxSteps
	}
	if c.Timeout > 0 {
		model.TimeoutSeconds = int(c.Timeout / time.Second)
	}
	return model
}
