package daemon

import (
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

func TestInstallationSettingsRequireSameStoppedRegistration(t *testing.T) {
	saved := Config{
		DataDir: t.TempDir(), ServerURL: "https://camp.example", RunnerID: "runner", StorageID: "storage", RegistrationID: "registration",
		BundleDir: "/old", DockerSocket: "/old.sock", RuntimeSource: "github", Slots: 2,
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
				t.Fatal("accepted an installation change for a different registration")
			}
			body, err := os.ReadFile(file)
			if err != nil || string(body) != string(original) {
				t.Fatal("rejected installation changed the saved configuration", err)
			}
		})
	}
	owner, err := BeginSetup(t.Context(), saved, &saved, "")
	if err != nil {
		t.Fatal(err)
	}
	defer owner.Close()
	if err := owner.SaveRuntimeSettings("/new.sock", "/docker", "server"); err != nil {
		t.Fatal(err)
	}
	if err := owner.ActivateBundle("/new"); err != nil {
		t.Fatal(err)
	}
	want := saved
	want.BundleDir, want.DockerSocket = "/new", "/new.sock"
	want.DockerBinary, want.RuntimeSource = "/docker", "server"
	// The registration uses the canonical directory even when setup used an alias.
	want.DataDir, err = filepath.EvalSymlinks(saved.DataDir)
	if err != nil {
		t.Fatal(err)
	}
	got, err := LoadConfig(want.DataDir)
	if err != nil || !reflect.DeepEqual(got, want) || !reflect.DeepEqual(owner.Config, want) {
		t.Fatal("installation update did not preserve current unrelated fields", err)
	}
}
