package layerfs

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"github.com/cofy-x/camp/apps/server/internal/workspace"
)

type ExportedArchive = workspace.Archive

var ErrArchiveLimit = errors.New("LayerFS result archive exceeds its byte budget")
var basenamePattern = regexp.MustCompile(`^[a-zA-Z0-9_.-]{1,128}$`)

type archiveWriter struct {
	io.Writer
	remaining int64
}

func (w *archiveWriter) Write(data []byte) (int, error) {
	if int64(len(data)) > w.remaining {
		return 0, ErrArchiveLimit
	}
	n, err := w.Writer.Write(data)
	w.remaining -= int64(n)
	return n, err
}

func (r *Runtime) Export(ctx context.Context, id, target string) (ExportedArchive, error) {
	return r.ExportWithPolicy(ctx, id, target, nil)
}

// The archive is produced inside the isolated command container. Camp
// treats every byte as untrusted until Server-side publication validation.
func (r *Runtime) ExportWithPolicy(ctx context.Context, id, target string, excluded []string) (ExportedArchive, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	w, err := r.active(id)
	if err != nil {
		return ExportedArchive{}, err
	}
	argv := []string{"/bin/tar", "--format=pax", "-C", w.MountPath}
	if len(excluded) > 64 {
		return ExportedArchive{}, errors.New("Too many archive exclusions")
	}
	for _, name := range excluded {
		if name == "." || name == ".." || !basenamePattern.MatchString(name) {
			return ExportedArchive{}, errors.New("Invalid archive exclusion")
		}
		argv = append(argv, "--exclude="+name)
	}
	argv = append(argv, "-cf", "-", ".")
	relative, err := filepath.Rel(r.config.DataRoot, target)
	if err != nil || !filepath.IsLocal(relative) {
		return ExportedArchive{}, errors.New("Archive target escapes Runner storage")
	}
	root, err := os.OpenRoot(r.config.DataRoot)
	if err != nil {
		return ExportedArchive{}, err
	}
	defer root.Close()
	if err := root.MkdirAll(filepath.Dir(relative), 0700); err != nil {
		return ExportedArchive{}, err
	}
	file, err := root.OpenFile(relative, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return ExportedArchive{}, err
	}
	hash := sha256.New()
	stream := &archiveWriter{Writer: io.MultiWriter(file, hash), remaining: r.config.MaxArchiveBytes}
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	diagnostic := &limitedBuffer{limit: 8192}
	code, err := r.Docker.Exec(ctx, w.ContainerID, commandUser, argv, stream, diagnostic)
	if err == nil && code != 0 {
		err = fmt.Errorf("Archive export failed (%d): %s", code, strings.TrimSpace(diagnostic.String()))
	}
	if err = errors.Join(err, file.Close()); err != nil {
		w.ready = false
		return ExportedArchive{}, errors.Join(err, root.Remove(relative))
	}
	return ExportedArchive{ArchivePath: target, Bytes: r.config.MaxArchiveBytes - stream.remaining, SHA256: hex.EncodeToString(hash.Sum(nil))}, nil
}
