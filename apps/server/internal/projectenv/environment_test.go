package projectenv

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

func put(t *testing.T, directory, name, content string) {
	t.Helper()
	filename := filepath.Join(directory, name)
	if err := os.MkdirAll(filepath.Dir(filename), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filename, []byte(content), 0600); err != nil {
		t.Fatal(err)
	}
}

func TestDetectAndValidateProfiles(t *testing.T) {
	project := t.TempDir()
	put(t, project, "package.json", `{"name":"example"}`)
	profile, err := Detect(project)
	if err != nil || profile.PackageManager != "node" || len(profile.Checks) != 1 {
		t.Fatalf("%+v %v", profile, err)
	}
	put(t, project, "package.json", `{"name":"@cofy-x/camp","packageManager":"pnpm@12.11.2","scripts":{"test":"node --test","test:frontend":"vitest run","typecheck":"tsc --noEmit","build":"vite build"}}`)
	put(t, project, "pnpm-lock.yaml", "lockfileVersion: '9.0'\n")
	profile, err = Detect(project)
	if err != nil || len(profile.Checks) != 3 {
		t.Fatalf("%+v %v", profile, err)
	}
	for index, name := range []string{"test", "typecheck", "build"} {
		if check := profile.Checks[index]; check.Name != name || check.Script != name {
			t.Fatalf("Unexpected default check at %d: %+v", index, check)
		}
	}
	for _, mutate := range []func(*Profile){
		func(p *Profile) { p.PackageManager = "npm" },
		func(p *Profile) { p.Checks = []Check{{Name: "test", Directory: "../outside"}} },
		func(p *Profile) { p.Checks = []Check{{Name: "test", Script: "test; echo bad"}} },
		func(p *Profile) { p.Checks = []Check{{Name: "test"}, {Name: "test"}} },
	} {
		copied := profile
		mutate(&copied)
		if Validate(copied) == nil {
			t.Fatalf("Invalid profile was accepted: %+v", copied)
		}
	}
}

func TestManifestBoundaries(t *testing.T) {
	for _, fixture := range []struct{ name, content string }{
		{".pnpmfile.cjs", "throw new Error('must not run')"},
		{"pnpm-workspace.yaml", "packages: ['../outside']\n"},
		{"pnpm-workspace.yaml", "storeDir: /host\n"},
		{"package.json", `{"dependencies":{"outside":"file:../outside"}}`},
	} {
		directory := t.TempDir()
		put(t, directory, fixture.name, fixture.content)
		if validateManifests(directory) == nil {
			t.Fatalf("Unsafe input accepted: %s", fixture.name)
		}
	}
	directory := t.TempDir()
	put(t, directory, "package.json", `{"dependencies":{"inside":"file:packages/inside"}}`)
	put(t, directory, "pnpm-workspace.yaml", "packages: ['packages/*']\n")
	if err := validateManifests(directory); err != nil {
		t.Fatal(err)
	}
}

func TestCancelledPreparationDoesNotPublish(t *testing.T) {
	directory := t.TempDir()
	put(t, directory, "package.json", "{}")
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	_, err := Prepare(ctx, Options{ProjectDir: directory, CacheDir: filepath.Join(t.TempDir(), "cache")})
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("%v", err)
	}
}

func TestPinnedPnpmLifecycle(t *testing.T) {
	if runtime.GOOS != "linux" || os.Getenv("CAMP_PROJECT_ENV_TEST") != "1" {
		t.Skip("Set CAMP_PROJECT_ENV_TEST=1 for the real pnpm/Bubblewrap lifecycle check")
	}
	repository, err := filepath.Abs("../../../..")
	if err != nil {
		t.Fatal(err)
	}
	pnpm, err := FindPnpm(filepath.Join(repository, "runtime/project"))
	if err != nil {
		t.Fatal(err)
	}
	node, err := exec.LookPath("node")
	if err != nil {
		t.Fatal(err)
	}
	project := filepath.Join(t.TempDir(), "project")
	put(t, project, "package.json", `{"name":"fixture","type":"module","packageManager":"pnpm@12.11.2","dependencies":{"inside":"workspace:*"},"scripts":{"postinstall":"node -e \"require('fs').writeFileSync('should-not-exist','bad')\""}}`)
	put(t, project, "pnpm-workspace.yaml", "packages:\n  - packages/*\n")
	runtimeLock, err := os.ReadFile(filepath.Join(repository, "runtime/project/pnpm-lock.yaml"))
	if err != nil {
		t.Fatal(err)
	}
	managerLock := strings.Split(string(runtimeLock), "\n---\n")[0] + "\n---\n"
	put(t, project, "pnpm-lock.yaml", managerLock+"lockfileVersion: '9.0'\nsettings:\n  autoInstallPeers: true\n  excludeLinksFromLockfile: false\nimporters:\n  .:\n    dependencies:\n      inside:\n        specifier: workspace:*\n        version: link:packages/inside\n  packages/inside: {}\n")
	put(t, project, "packages/inside/package.json", `{"name":"inside","version":"1.0.0","type":"module","exports":"./index.js"}`)
	put(t, project, "packages/inside/index.js", "export const value = 42;\n")
	options := Options{NodePath: node, PnpmPath: pnpm, ProjectDir: project, CacheDir: filepath.Join(t.TempDir(), "cache"), Output: func(line string) error { t.Log(strings.TrimSpace(line)); return nil }}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	environment, err := Prepare(ctx, options)
	if err != nil {
		t.Fatal(err)
	}
	if len(environment.Dependencies) != 1 {
		t.Fatalf("%+v", environment.Dependencies)
	}
	again, err := Prepare(ctx, options)
	if err != nil || again.Key != environment.Key {
		t.Fatalf("Cache replay: %+v %v", again, err)
	}
	prepared := filepath.Join(options.CacheDir, environment.Key, "project")
	if data, err := os.ReadFile(filepath.Join(prepared, "node_modules", "inside", "index.js")); err != nil || string(data) != "export const value = 42;\n" {
		t.Fatalf("Missing workspace dependency: %s %v", data, err)
	}
	if _, err := os.Stat(filepath.Join(prepared, "should-not-exist")); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("The package manager ran a lifecycle script")
	}
	// Workspace source stays live; dependency manifest changes get a new preparation.
	put(t, project, "packages/inside/index.js", "export const value = 43;\n")
	changed, err := Prepare(ctx, options)
	if err != nil || changed.Key != environment.Key {
		t.Fatalf("Ordinary source edits unnecessarily rebuilt dependencies: %v", err)
	}
	put(t, project, "packages/inside/package.json", `{"name":"inside","version":"1.0.1","type":"module","exports":"./index.js"}`)
	changed, err = Prepare(ctx, options)
	if err != nil || changed.Key == environment.Key {
		t.Fatalf("Changed manifest reused old dependencies: %v", err)
	}
	put(t, project, "pnpm-lock.yaml", "invalid lockfile")
	if _, err := Prepare(ctx, options); err == nil {
		t.Fatal("Invalid frozen lockfile succeeded")
	}
	entries, err := os.ReadDir(options.CacheDir)
	if err != nil {
		t.Fatal(err)
	}
	for _, entry := range entries {
		if strings.HasPrefix(entry.Name(), ".prepare-") {
			t.Fatal("Failed preparation left temporary dependencies")
		}
	}
}

func TestCopiedWorkspaceDependenciesIncludeSourceInCacheKey(t *testing.T) {
	fixtures := []struct{ name, manifest, workspace string }{
		{"workspace injection", `{"name":"fixture"}`, "packages: ['packages/*']\ninjectWorkspacePackages: true\n"},
		{"package injection", `{"name":"fixture","dependenciesMeta":{"inside":{"injected":true}}}`, "packages: ['packages/*']\n"},
		{"quoted patch setting", `{"name":"fixture"}`, "packages: ['packages/*']\n'patchedDependencies':\n  inside: patches/inside.patch\n"},
	}
	for _, fixture := range fixtures {
		t.Run(fixture.name, func(t *testing.T) {
			directory := t.TempDir()
			put(t, directory, "package.json", fixture.manifest)
			put(t, directory, "pnpm-workspace.yaml", fixture.workspace)
			put(t, directory, "packages/inside/index.js", "export const value = 1;\n")
			before, err := fingerprint(context.Background(), directory)
			if err != nil {
				t.Fatal(err)
			}
			put(t, directory, "packages/inside/index.js", "export const value = 2;\n")
			after, err := fingerprint(context.Background(), directory)
			if err != nil {
				t.Fatal(err)
			}
			if before == after {
				t.Fatal("Copied workspace source changes reused stale dependency content")
			}
		})
	}
}
