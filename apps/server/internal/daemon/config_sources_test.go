package daemon

import (
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

func TestStoppedSourceChangesPreserveOtherSettings(t *testing.T) {
	config := Config{DataDir: t.TempDir(), ServerURL: "https://camp.example", RunnerID: "runner", StorageID: "storage", RegistrationID: "registration", Executor: "fixture", Credential: "private-credential", PendingToken: "private-token", SourceRoot: "/private/runtime", Slots: 2, ToolRoots: []string{"/private/tool"}, Sources: map[string]string{"old": "/private/old"}}
	if err := saveConfig(config); err != nil {
		t.Fatal(err)
	}
	journal := filepath.Join(config.DataDir, "journal-marker")
	if err := os.WriteFile(journal, []byte("retained"), 0600); err != nil {
		t.Fatal(err)
	}
	source := t.TempDir()
	canonical, err := filepath.EvalSymlinks(source)
	if err != nil {
		t.Fatal(err)
	}
	r, err := BeginSetup(t.Context(), config, &config, "")
	if err != nil {
		t.Fatal(err)
	}
	defer r.Close()
	if err := r.SaveSources(map[string]string{"notes": source}); err != nil {
		t.Fatal(err)
	}
	got, err := LoadConfig(config.DataDir)
	if err != nil {
		t.Fatal(err)
	}
	expected := config
	expected.Sources = map[string]string{"notes": canonical}
	if !reflect.DeepEqual(got, expected) {
		t.Fatal("Source update changed another setting")
	}
	for _, invalid := range []map[string]string{{"notes": "relative"}, {"invalid alias": source}, {"private": config.DataDir}, {"ancestor": filepath.Dir(config.DataDir)}} {
		if err = r.SaveSources(invalid); err == nil {
			t.Fatal("Invalid source was accepted", invalid)
		}
	}
	if err = r.SaveSources(nil); err != nil {
		t.Fatal(err)
	}
	got, err = LoadConfig(config.DataDir)
	if err != nil || len(got.Sources) != 0 {
		t.Fatal(got, err)
	}
	bytes, err := os.ReadFile(journal)
	if err != nil || string(bytes) != "retained" {
		t.Fatal("Source update changed journal", err)
	}
}
