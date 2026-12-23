package daemon

import (
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

func TestSourceRuntimeSettingsRequireSameStoppedRegistration(t *testing.T) {
	saved := Config{
		DataDir: t.TempDir(), ServerURL: "https://camp.example", RunnerID: "runner", StorageID: "storage", RegistrationID: "registration",
		Executor: "native", SourceRoot: "/old", DockerSocket: "/old.sock", NodePath: "/old/node", Slots: 2,
		Sources: map[string]string{"project": "/current"},
	}
	if err := saveConfig(saved); err != nil {
		t.Fatal(err)
	}
	file := filepath.Join(saved.DataDir, "daemon.json")
	original, err := os.ReadFile(file)
	if err != nil {
		t.Fatal(err)
	}
	for _, field := range []string{"runner", "storage", "registration"} {
		t.Run(field, func(t *testing.T) {
			stale := saved
			switch field {
			case "runner":
				stale.RunnerID = "earlier"
			case "storage":
				stale.StorageID = "earlier"
			case "registration":
				stale.RegistrationID = "earlier"
			}
			if r, err := BeginSetup(t.Context(), saved, &stale, ""); err == nil {
				r.Close()
				t.Fatal("accepted a runtime change for a different registration")
			}
			body, err := os.ReadFile(file)
			if err != nil || string(body) != string(original) {
				t.Fatal("rejected runtime update changed the saved configuration", err)
			}
		})
	}
	owner, err := BeginSetup(t.Context(), saved, &saved, "")
	if err != nil {
		t.Fatal(err)
	}
	defer owner.Close()
	if err := owner.SaveRuntimeSettings("relative", "/new/node", "/new.sock"); err == nil {
		t.Fatal("Accepted a relative source path in service settings")
	}
	if err := owner.SaveRuntimeSettings("/new", "/new/node", "/new.sock"); err != nil {
		t.Fatal(err)
	}
	want := saved
	want.SourceRoot, want.NodePath, want.DockerSocket = "/new", "/new/node", "/new.sock"
	// The registration uses the canonical directory even when setup used an alias.
	want.DataDir, err = filepath.EvalSymlinks(saved.DataDir)
	if err != nil {
		t.Fatal(err)
	}
	got, err := LoadConfig(want.DataDir)
	if err != nil || !reflect.DeepEqual(got, want) || !reflect.DeepEqual(owner.Config, want) {
		t.Fatal("runtime update did not preserve current unrelated fields", err)
	}
}

func TestSetupRejectsUnsupportedRegistrationBeforeSaving(t *testing.T) {
	directory := t.TempDir()
	file := filepath.Join(directory, "daemon.json")
	for _, invalid := range []string{
		`{"runnerId":"one","extra":true}`,
		`{"runnerId":"one"} {"runnerId":"two"}`,
	} {
		if err := os.WriteFile(file, []byte(invalid), 0600); err != nil {
			t.Fatal(err)
		}
		if _, err := LoadConfig(directory); err == nil {
			t.Fatal("Accepted incompatible configuration")
		}
		if registration, err := BeginSetup(t.Context(), Config{DataDir: directory}, nil, ""); err == nil {
			registration.Close()
			t.Fatal("Replaced an unknown registration")
		}
		if got, err := os.ReadFile(file); err != nil || string(got) != invalid {
			t.Fatal("Registration contents changed", err)
		}
	}
}
