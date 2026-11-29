package configuration

import (
	"errors"
	"strings"
	"unicode"
	"unicode/utf8"
)

// GitHubCredentials retains immutable outbound credentials outside team SQLite.
// The reference can be stored with a policy; the token never belongs in its JSON.
type GitHubCredentials struct{ directory string }

type GitHubCredential struct {
	Token   string `json:"-"`
	ActorID int64  `json:"actorId"`
}

type storedGitHubCredential struct {
	Token   string `json:"token"`
	ActorID int64  `json:"actorId"`
}

func OpenGitHubCredentials(directory string) (*GitHubCredentials, error) {
	if err := preparePrivateDirectory(directory, "GitHub credentials require a private directory"); err != nil {
		return nil, err
	}
	return &GitHubCredentials{directory: directory}, nil
}

func validGitHubCredential(token string, actorID int64) bool {
	return actorID > 0 && len(token) >= 20 && len(token) <= 1024 && utf8.ValidString(token) &&
		strings.IndexFunc(token, func(r rune) bool { return unicode.IsSpace(r) || unicode.IsControl(r) }) < 0
}

func (s *GitHubCredentials) Write(token string, actorID int64) (string, error) {
	if !validGitHubCredential(token, actorID) {
		return "", &Error{Code: "invalid_credential", Message: "Provide a GitHub token and its positive numeric account ID."}
	}
	return writeCredential(s.directory, storedGitHubCredential{Token: token, ActorID: actorID})
}

func (s *GitHubCredentials) Read(ref string) (GitHubCredential, error) {
	name, ok := credentialPath(s.directory, ref)
	if !ok {
		return GitHubCredential{}, errors.New("Invalid GitHub credential reference")
	}
	var value storedGitHubCredential
	if err := readPrivateJSON(name, &value); err != nil {
		return GitHubCredential{}, errors.New("The private GitHub credential is unavailable")
	}
	if !validGitHubCredential(value.Token, value.ActorID) {
		return GitHubCredential{}, errors.New("The private GitHub credential is invalid")
	}
	return GitHubCredential{Token: value.Token, ActorID: value.ActorID}, nil
}
