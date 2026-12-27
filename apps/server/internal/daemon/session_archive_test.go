package daemon

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func TestArchiveConfirmedSessionsAndResume(t *testing.T) {
	config := Config{DataDir: t.TempDir(), Executor: "native", StorageID: "local", RunnerID: "runner"}
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	must(saveConfig(config))
	j, err := openJournal(config.DataDir)
	must(err)
	_, err = j.db.Exec("INSERT INTO metadata VALUES('session:chat:1','saved')")
	must(err)
	_, err = j.db.Exec("INSERT INTO commands(id,operation_id,digest,body,state,created_at) VALUES('id','operation','digest',X'','uploading','today')")
	must(err)
	must(j.db.Close())
	run := func(apply, restore bool) (ArchiveStats, error) {
		return ArchiveSessions(t.Context(), config.DataDir, apply, restore)
	}
	if _, err := run(true, false); err == nil {
		t.Fatal("archived with pending transfer")
	}
	j, err = openJournal(config.DataDir)
	must(err)
	_, err = j.db.Exec("UPDATE commands SET state='terminal',receipt=X'0123'")
	must(err)
	must(j.db.Close())
	registered, err := OpenRegistration(config.DataDir)
	must(err)
	if _, err = run(true, false); err == nil {
		t.Fatal("ignored running Runner")
	}
	must(registered.Close())
	original := bytes.Repeat([]byte("{\"text\":\"shortage ✓\"}\n"), 300)
	write := func(id string) string {
		dir := filepath.Join(config.DataDir, "sessions", sourceRevision("chat:1"), "sessions", "project", id)
		must(os.MkdirAll(dir, 0700))
		path := filepath.Join(dir, sessionLog)
		must(os.WriteFile(path, original, 0600))
		return path
	}
	path, other := write("saved"), write("unconfirmed")
	gz := path + ".camp.gz"
	same := func(name string, want []byte) {
		t.Helper()
		got, err := os.ReadFile(name)
		must(err)
		if !bytes.Equal(want, got) {
			t.Fatal("changed private session")
		}
	}
	preview, err := run(false, false)
	must(err)
	if preview.Files != 1 || preview.After >= preview.Before {
		t.Fatal(preview)
	}
	same(path, original)
	compressed, err := run(true, false)
	must(err)
	if preview != compressed {
		t.Fatal("preview disagreed", preview, compressed)
	}
	if _, err = os.Stat(path); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("log still present")
	}
	packed, err := os.ReadFile(gz)
	must(err)
	repeated, err := run(true, false)
	must(err)
	if repeated.Files != 0 {
		t.Fatal("replaced existing archive")
	}
	must(os.WriteFile(gz, packed[:len(packed)-1], 0600))
	if _, err := run(true, true); err == nil {
		t.Fatal("accepted damaged archive")
	}
	same(gz, packed[:len(packed)-1])
	must(os.WriteFile(gz, packed, 0600))
	wrong := config
	wrong.StorageID = "different"
	if _, err := processSession(wrong, "chat:1", "saved", true, true, &ArchiveStats{}); err == nil {
		t.Fatal("accepted other storage")
	}
	must(os.WriteFile(path, []byte("different"), 0600))
	if _, err := run(true, true); err == nil {
		t.Fatal("overwrote different original")
	}
	same(path, []byte("different"))
	same(gz, packed)
	must(os.WriteFile(path, original, 0600))
	_, err = run(true, true)
	must(err)
	same(path, original)
	if _, err = os.Stat(gz); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("did not reconcile identical pair")
	}
	_, err = run(true, false)
	must(err)
	plain, err := processSession(config, "chat:1", "saved", true, true, &ArchiveStats{})
	must(err)
	if !plain {
		t.Fatal("lost legacy encoding")
	}
	same(path, original)
	same(other, original)
	must(os.Remove(path))
	if _, err := processSession(config, "chat:1", "saved", true, true, &ArchiveStats{}); !errors.Is(err, errNoSession) {
		t.Fatal("missing session accepted")
	}
	must(os.WriteFile(path+".zstd", []byte("native format"), 0600))
	plain, err = processSession(config, "chat:1", "saved", true, true, &ArchiveStats{})
	must(err)
	if plain {
		t.Fatal("changed native compression")
	}
	_, err = run(true, false)
	must(err)
	same(path+".zstd", []byte("native format"))
	must(os.WriteFile(path, original, 0600))
	if _, err = run(true, false); err == nil {
		t.Fatal("accepted conflicting formats")
	}
	must(os.Remove(path))
	must(os.Remove(path + ".zstd"))
	must(os.Symlink(other, path))
	if _, err = run(true, false); err == nil {
		t.Fatal("accepted symlink")
	}
	must(os.Remove(path))
	must(os.Link(other, path))
	if _, err = run(true, false); err == nil {
		t.Fatal("accepted hard link")
	}
	same(other, original)
	j, err = openJournal(config.DataDir)
	must(err)
	defer j.db.Close()
	var count int
	must(j.db.QueryRow("SELECT count(*) FROM commands WHERE operation_id='operation' AND receipt=X'0123' AND state='terminal'").Scan(&count))
	if count != 1 {
		t.Fatal("changed deduplication receipt")
	}
}
