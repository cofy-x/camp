package configuration

import (
	"os"
	"path/filepath"
	"testing"
)

// These records come from the persisted formats, independently of the current writers.
func TestReadExistingCredentialFiles(t *testing.T) {
	const ref = "0123456789abcdef0123456789abcdef0123456789abcdef"
	directory := func(t *testing.T, record string) string {
		t.Helper()
		dir := t.TempDir()
		if err := os.WriteFile(filepath.Join(dir, ref+".json"), []byte(record), 0600); err != nil {
			t.Fatal(err)
		}
		return dir
	}

	t.Run("GitHub", func(t *testing.T) {
		files, err := OpenGitHubCredentials(directory(t, `{"token":"synthetic-historical-token","actorId":42}`))
		if err != nil {
			t.Fatal(err)
		}
		credential, err := files.Read(ref)
		if err != nil || credential.Token != "synthetic-historical-token" || credential.ActorID != 42 {
			t.Fatal("could not recover GitHub credential", err)
		}
	})
	t.Run("Feishu", func(t *testing.T) {
		files, err := OpenFeishuCredentials(directory(t, `{"verificationToken":"synthetic-historical-token","encryptKey":"synthetic-historical-key"}`))
		if err != nil {
			t.Fatal(err)
		}
		credential, err := files.Read(ref)
		if err != nil || credential.VerificationToken != "synthetic-historical-token" || credential.EncryptKey != "synthetic-historical-key" {
			t.Fatal("could not recover Feishu credential", err)
		}
	})
	t.Run("webhook", func(t *testing.T) {
		files, err := OpenWebhookSecrets(directory(t, `{"secret":"0123456789abcdef0123456789abcdef"}`))
		if err != nil {
			t.Fatal(err)
		}
		secret, err := files.Get(ref)
		if err != nil || secret != "0123456789abcdef0123456789abcdef" {
			t.Fatal("could not recover webhook credential", err)
		}
	})
}
