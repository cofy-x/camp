package daemon

import (
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

func TestChangingToolGrantsRetainsIdentityAndRequiresStoppedRunner(t *testing.T) {
	config := Config{DataDir: t.TempDir(), ServerURL: "https://camp.example", RunnerID: "saved-runner", StorageID: "saved-storage", RegistrationID: "saved-registration", Credential: "saved-credential", Executor: "native", Slots: 1}
	original := config
	if err := saveConfig(config); err != nil {
		t.Fatal(err)
	}
	journal := filepath.Join(config.DataDir, "journal.sqlite")
	if err := os.WriteFile(journal, []byte("retain journal"), 0600); err != nil {
		t.Fatal(err)
	}
	tool, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	owner, err := BeginSetup(t.Context(), config, &config, "")
	if err != nil {
		t.Fatal(err)
	}
	defer owner.Close()
	if err := owner.SaveToolRoots([]string{tool}); err != nil {
		t.Fatal(err)
	}
	saved, err := LoadConfig(config.DataDir)
	if err != nil || !reflect.DeepEqual(saved.ToolRoots, []string{tool}) {
		t.Fatal("tool grants were not saved", saved.ToolRoots, err)
	}
	saved.ToolRoots = nil
	if !reflect.DeepEqual(saved, original) {
		t.Fatal("tool grants changed enrollment or private configuration")
	}
	if err := owner.SaveToolRoots(nil); err != nil {
		t.Fatal(err)
	}
	saved, err = LoadConfig(config.DataDir)
	if err != nil || len(saved.ToolRoots) != 0 {
		t.Fatal("revoked grants remained", err)
	}
	if data, err := os.ReadFile(journal); err != nil || string(data) != "retain journal" {
		t.Fatal("grant changes modified the journal", err)
	}
}
