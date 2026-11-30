package configuration

import (
	"errors"
	"strings"
)

// WebhookSecrets keeps immutable credentials outside the team database. SQLite
// stores only an opaque reference; a rotation persists its new file first.
type WebhookSecrets struct{ directory string }

type storedWebhookSecret struct {
	Secret string `json:"secret"`
}

func OpenWebhookSecrets(directory string) (*WebhookSecrets, error) {
	if err := preparePrivateDirectory(directory, "Webhook credentials need a private directory"); err != nil {
		return nil, err
	}
	return &WebhookSecrets{directory: directory}, nil
}

func (s *WebhookSecrets) Put(secret string) (string, error) {
	if len(secret) < 32 || len(secret) > 256 || strings.TrimSpace(secret) != secret || strings.ContainsAny(secret, "\x00\r\n") {
		return "", &Error{Code: "invalid_source", Message: "Use a random webhook secret of 32 to 256 bytes."}
	}
	return writeCredential(s.directory, storedWebhookSecret{Secret: secret})
}

func (s *WebhookSecrets) Get(ref string) (string, error) {
	name, ok := credentialPath(s.directory, ref)
	if !ok {
		return "", errors.New("Invalid webhook credential reference")
	}
	var value storedWebhookSecret
	if err := readPrivateJSON(name, &value); err != nil {
		return "", err
	}
	if len(value.Secret) < 32 || len(value.Secret) > 256 {
		return "", errors.New("Invalid private webhook credential")
	}
	return value.Secret, nil
}
