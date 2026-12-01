package remoteruns

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"

	p "github.com/cofy-x/camp/apps/server/internal/runnerprotocol"
)

func (m *Manager) operationDir(id string) string {
	return filepath.Join(m.config.DataDir, "remote", id)
}

// Receipts preserve their original absolute path across a stopped Server restore.
// Filesystem access always derives the operation path from the current data directory.
func (m *Manager) archiveReceiptPath(id, name, savedDigest, savedPath string) (string, error) {
	if savedDigest == "" && savedPath == "" {
		return filepath.Join(m.operationDir(id), name), nil
	}
	suffix := string(filepath.Separator) + filepath.Join("remote", id, name)
	if len(savedDigest) != 64 || !filepath.IsAbs(savedPath) || filepath.Clean(savedPath) != savedPath || !strings.HasSuffix(savedPath, suffix) {
		return "", problem("invalid_artifact", "The saved archive does not belong to this operation.")
	}
	return savedPath, nil
}

func (m *Manager) openUploadedArchive(id, savedPath, hash string, expectedBytes *int64) (*os.File, error) {
	name, err := resultArchiveName(hash)
	if err != nil {
		return nil, err
	}
	if _, err := m.archiveReceiptPath(id, name, hash, savedPath); err != nil {
		return nil, err
	}
	file, err := os.OpenInRoot(m.config.DataDir, filepath.Join("remote", id, name))
	if err != nil {
		return nil, err
	}
	manifest, err := readArtifactManifest(file)
	if err == nil && (manifest.SHA256 != hash || expectedBytes != nil && manifest.Bytes != *expectedBytes) {
		err = problem("invalid_artifact", "The stored archive failed integrity verification.")
	}
	if err == nil {
		_, err = file.Seek(0, io.SeekStart)
	}
	if err != nil {
		file.Close()
		return nil, err
	}
	return file, nil
}

func resultArchiveName(hash string) (string, error) {
	if raw, err := hex.DecodeString(hash); err != nil || len(raw) != sha256.Size {
		return "", problem("invalid_artifact", "Archive digest is invalid.")
	}
	return "result-" + hash + ".tar", nil
}

func readArtifactManifest(input io.Reader) (p.Artifact, error) {
	h := sha256.New()
	size, err := io.Copy(h, input)
	return p.Artifact{SHA256: hex.EncodeToString(h.Sum(nil)), Bytes: size}, err
}

func writeArtifact(path, retainedDigest string, write func(io.Writer) error) (p.Artifact, error) {
	// A pre-activation input receipt can outlive the process that prepared it.
	if retainedDigest != "" {
		manifest, err := checkedArtifactManifest(path, retainedDigest)
		if !errors.Is(err, os.ErrNotExist) {
			return manifest, err
		}
	}
	f, err := os.CreateTemp(filepath.Dir(path), ".artifact-")
	if err != nil {
		return p.Artifact{}, err
	}
	defer os.Remove(f.Name())
	defer f.Close()
	if err = write(f); err != nil {
		return p.Artifact{}, err
	}
	if err = f.Sync(); err != nil {
		return p.Artifact{}, err
	}
	if err = f.Close(); err != nil {
		return p.Artifact{}, err
	}
	manifest, err := checkedArtifactManifest(f.Name(), retainedDigest)
	if err != nil {
		return p.Artifact{}, err
	}
	if err = os.Rename(f.Name(), path); err != nil {
		return p.Artifact{}, err
	}
	dir, err := os.Open(filepath.Dir(path))
	if err != nil {
		return p.Artifact{}, err
	}
	err = dir.Sync()
	dir.Close()
	if err != nil {
		return p.Artifact{}, err
	}
	return manifest, nil
}

func checkedArtifactManifest(path, expected string) (p.Artifact, error) {
	f, err := os.Open(path)
	if err != nil {
		return p.Artifact{}, err
	}
	defer f.Close()
	manifest, err := readArtifactManifest(f)
	if err == nil && expected != "" && manifest.SHA256 != expected {
		return p.Artifact{}, problem("request_conflict", "The project archive differs from the saved input digest.")
	}
	return manifest, err
}
