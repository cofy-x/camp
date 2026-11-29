package configuration

import (
	"errors"
	"strings"
	"unicode"
	"unicode/utf8"
)

// FeishuCredentials retains immutable webhook key/token pairs outside team data.
type FeishuCredentials struct{ directory string }
type FeishuCredential struct {
	VerificationToken string `json:"-"`
	EncryptKey        string `json:"-"`
}

type storedFeishuCredential struct {
	Token string `json:"verificationToken"`
	Key   string `json:"encryptKey"`
}

func OpenFeishuCredentials(directory string) (*FeishuCredentials, error) {
	if err := preparePrivateDirectory(directory, "Feishu credentials require a private directory"); err != nil {
		return nil, err
	}
	return &FeishuCredentials{directory: directory}, nil
}

func validFeishuSecret(value string) bool {
	return len(value) >= 16 && len(value) <= 256 && utf8.ValidString(value) && strings.IndexFunc(value, func(r rune) bool { return unicode.IsSpace(r) || unicode.IsControl(r) }) < 0
}

func (s *FeishuCredentials) Write(token, key string) (string, error) {
	if !validFeishuSecret(token) || !validFeishuSecret(key) {
		return "", &Error{Code: "invalid_source", Message: "Provide the Feishu Verification Token and Encrypt Key (16 to 256 bytes each)."}
	}
	return writeCredential(s.directory, storedFeishuCredential{Token: token, Key: key})
}

func (s *FeishuCredentials) Read(ref string) (FeishuCredential, error) {
	name, ok := credentialPath(s.directory, ref)
	if !ok {
		return FeishuCredential{}, errors.New("Invalid Feishu credential reference")
	}
	var value storedFeishuCredential
	if err := readPrivateJSON(name, &value); err != nil {
		return FeishuCredential{}, errors.New("The private Feishu credential is unavailable")
	}
	if !validFeishuSecret(value.Token) || !validFeishuSecret(value.Key) {
		return FeishuCredential{}, errors.New("The private Feishu credential is invalid")
	}
	return FeishuCredential{VerificationToken: value.Token, EncryptKey: value.Key}, nil
}
