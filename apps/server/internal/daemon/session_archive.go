package daemon

import (
	"bytes"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
	"io"
	"net/url"
	"os"
	"path/filepath"
	"syscall"
)

// Only the pinned DSH format is eligible. Other versions, workspaces and
// unconfirmed sessions stay untouched. A Resume uses the same decoder.
const (
	sessionLog     = "session.v4.jsonl"
	sessionArchive = sessionLog + ".camp.gz"
	sessionLimit   = 64 << 20
)

type ArchiveStats struct {
	Files, Skipped int
	Before, After  int64
}

var errNoSession = errors.New("No supported session log")
var errSessionArchive = errors.New("Cannot verify the private session. Keep the Runner directory intact and check the local backup.")

// ArchiveSessions holds the same exclusive registration lock as runner run.
// Preview performs the identical round trip in memory without changing files.
func ArchiveSessions(ctx context.Context, directory string, apply, restore bool) (ArchiveStats, error) {
	var stats ArchiveStats
	reg, err := OpenRegistration(directory)
	if err != nil {
		return stats, err
	}
	defer reg.Close()
	if reg.Config.Executor != "native" {
		return stats, errors.New("Session archiving requires a native Runner")
	}
	name := filepath.Join(reg.Config.DataDir, "journal.sqlite")
	db, err := sql.Open("sqlite", (&url.URL{Scheme: "file", Path: name, RawQuery: "mode=ro"}).String())
	if err != nil {
		return stats, err
	}
	defer db.Close()
	var pending bool
	if err := db.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM commands WHERE state<>'terminal')
	 OR EXISTS(SELECT 1 FROM events WHERE acknowledged=0) OR EXISTS(SELECT 1 FROM coordination_intents)`).Scan(&pending); err != nil {
		return stats, err
	}
	if pending {
		return stats, errors.New("Finish pending Runner recovery before archiving sessions")
	}
	rows, err := db.QueryContext(ctx, "SELECT substr(key,9),value FROM metadata WHERE key GLOB 'session:*'")
	if err != nil {
		return stats, err
	}
	defer rows.Close()
	for rows.Next() {
		var key, id string
		if err := rows.Scan(&key, &id); err != nil {
			return stats, err
		}
		if _, err := processSession(reg.Config, key, id, apply, restore, &stats); errors.Is(err, errNoSession) {
			stats.Skipped++
		} else if err != nil {
			return stats, errSessionArchive
		}
	}
	return stats, rows.Err()
}

// A resumed command must find exactly one matching generation. Returning
// the encoding here prevents DSH from opening a new log over a lost session.
func processSession(config Config, key, id string, apply, restore bool, stats *ArchiveStats) (plain bool, err error) {
	if !filepath.IsLocal(id) || filepath.Base(id) != id || id == "." {
		return false, errSessionArchive
	}
	base, err := os.OpenRoot(config.DataDir)
	if err != nil {
		return false, err
	}
	defer base.Close()
	tree := filepath.Join("sessions", sourceRevision(key), "sessions")
	for _, part := range []string{"sessions", filepath.Dir(tree), tree} {
		info, err := base.Lstat(part)
		if errors.Is(err, os.ErrNotExist) {
			return false, errNoSession
		}
		if err != nil || !info.IsDir() {
			return false, errSessionArchive
		}
	}
	parent, err := base.Open(tree)
	if err != nil {
		return false, err
	}
	defer parent.Close()
	projects, err := parent.ReadDir(257)
	if (err != nil && !errors.Is(err, io.EOF)) || len(projects) > 256 {
		return false, errSessionArchive
	}
	var dir string
	for _, project := range projects {
		if !project.IsDir() {
			continue
		}
		path := filepath.Join(tree, project.Name(), id)
		info, err := base.Lstat(path)
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil || !info.IsDir() || dir != "" {
			return false, errSessionArchive
		}
		dir = path
	}
	if dir == "" {
		return false, errNoSession
	}
	root, err := base.OpenRoot(dir)
	if err != nil {
		return false, err
	}
	defer root.Close()
	var compressed bool
	for _, name := range []string{sessionLog, sessionArchive, sessionLog + ".zstd"} {
		info, err := root.Lstat(name)
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil || !info.Mode().IsRegular() || info.Size() == 0 || info.Sys().(*syscall.Stat_t).Nlink != 1 {
			return false, errSessionArchive
		}
		if name == sessionLog+".zstd" {
			compressed = true
		} else {
			plain = true
		}
	}
	if !plain && !compressed {
		return false, errNoSession
	}
	if compressed {
		if plain {
			return false, errSessionArchive
		}
		stats.Skipped++
		return false, nil
	}
	return true, convertSession(root, config.StorageID+"\x00"+dir, apply, restore, stats)
}

func sessionBytes(root *os.Root, name string) ([]byte, error) {
	info, err := root.Lstat(name)
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() || info.Sys().(*syscall.Stat_t).Nlink != 1 || info.Size() > sessionLimit {
		return nil, errSessionArchive
	}
	f, err := root.Open(name)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, sessionLimit+1))
	if err != nil || int64(len(data)) != info.Size() {
		return nil, errSessionArchive
	}
	return data, nil
}

func sessionChecksum(identity string, data []byte) string {
	h := sha256.New()
	io.WriteString(h, identity+"\x00")
	h.Write(data)
	return "camp-session-v1:" + hex.EncodeToString(h.Sum(nil))
}

func unpackSession(identity string, packed []byte) ([]byte, error) {
	g, err := gzip.NewReader(bytes.NewReader(packed))
	if err != nil {
		return nil, errSessionArchive
	}
	data, err := io.ReadAll(io.LimitReader(g, sessionLimit+1))
	if closeErr := g.Close(); err != nil || closeErr != nil || len(data) > sessionLimit || g.Comment != sessionChecksum(identity, data) {
		return nil, errSessionArchive
	}
	return data, nil
}

func convertSession(root *os.Root, identity string, apply, restore bool, stats *ArchiveStats) error {
	from, to := sessionLog, sessionArchive
	if restore {
		from, to = to, from
	}
	info, err := root.Lstat(from)
	if errors.Is(err, os.ErrNotExist) || (!restore && err == nil && info.Mode().IsRegular() && info.Size() > sessionLimit) {
		stats.Skipped++
		return nil
	}
	src, err := sessionBytes(root, from)
	if err != nil {
		return err
	}
	other, err := sessionBytes(root, to)
	exists := err == nil
	if !exists && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	var dst []byte
	if restore {
		dst, err = unpackSession(identity, src)
		if err != nil || exists && !bytes.Equal(dst, other) {
			return errSessionArchive
		}
	} else {
		dst = other
		if !exists {
			var b bytes.Buffer
			z := gzip.NewWriter(&b)
			z.Comment = sessionChecksum(identity, src)
			if _, err := z.Write(src); err != nil {
				return err
			}
			if err := z.Close(); err != nil {
				return err
			}
			dst = b.Bytes()
			if len(dst) >= len(src) {
				stats.Skipped++
				return nil
			}
		}
		ok, err := unpackSession(identity, dst)
		if err != nil || !bytes.Equal(ok, src) {
			return errSessionArchive
		}
	}
	if apply {
		if err := replaceSession(root, from, to, src, dst, exists); err != nil {
			return err
		}
	}
	stats.Files++
	stats.Before += int64(len(src)) + int64(len(other))
	stats.After += int64(len(dst))
	return nil
}

// Publish a verified copy and sync its directory before retiring the source.
// A crash can leave both forms. Only an identical pair can be reconciled.
func replaceSession(root *os.Root, from, to string, src, dst []byte, exists bool) error {
	dir, err := root.Open(".")
	if err != nil {
		return err
	}
	defer dir.Close()
	if !exists {
		tmp := ".camp-" + randomID() + ".tmp"
		f, err := root.OpenFile(tmp, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
		if err != nil {
			return err
		}
		defer root.Remove(tmp)
		_, err = f.Write(dst)
		if err = errors.Join(err, f.Sync(), f.Close()); err != nil {
			return err
		}
		if data, err := sessionBytes(root, tmp); err != nil || !bytes.Equal(data, dst) {
			return errSessionArchive
		}
		if _, err := root.Lstat(to); !errors.Is(err, os.ErrNotExist) {
			return errSessionArchive
		}
		if err := root.Rename(tmp, to); err != nil {
			return err
		}
	}
	if err := dir.Sync(); err != nil {
		return err
	}
	for name, want := range map[string][]byte{from: src, to: dst} {
		if data, err := sessionBytes(root, name); err != nil || !bytes.Equal(data, want) {
			return errSessionArchive
		}
	}
	if err := root.Remove(from); err != nil {
		return err
	}
	return dir.Sync()
}
