package daemon

import (
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

func TestInstallationSettingsRequireSameStoppedRegistration(t *testing.T) {
	saved := Config{
		DataDir: t.TempDir(), RunnerID: "runner", StorageID: "storage", RegistrationID: "registration",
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
			if err := stale.SaveInstallation("/new", "/new.sock"); err == nil {
				t.Fatal("accepted an installation change for a different registration")
			}
			body, err := os.ReadFile(file)
			if err != nil || string(body) != string(original) {
				t.Fatal("rejected installation changed the saved configuration", err)
			}
		})
	}
	request := saved
	request.Slots = 1
	request.Sources = nil
	request.DockerBinary = "/docker"
	request.RuntimeSource = "server"
	if err := request.SaveInstallation("/new", "/new.sock"); err != nil {
		t.Fatal(err)
	}
	want := saved
	want.BundleDir, want.DockerSocket = "/new", "/new.sock"
	want.DockerBinary, want.RuntimeSource = request.DockerBinary, request.RuntimeSource
	got, err := LoadConfig(saved.DataDir)
	if err != nil || !reflect.DeepEqual(got, want) || !reflect.DeepEqual(request, want) {
		t.Fatal("installation update did not preserve current unrelated fields", err)
	}
}
