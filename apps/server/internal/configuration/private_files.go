package configuration

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
)

func preparePrivateDirectory(name, invalidDirectory string) error {
	if err := os.MkdirAll(name, 0700); err != nil {
		return err
	}
	info, err := os.Lstat(name)
	if err != nil {
		return err
	}
	if !info.IsDir() {
		return errors.New(invalidDirectory)
	}
	return os.Chmod(name, 0700)
}

const credentialRefBytes = 24

// A rotation creates a new file before its reference is committed in SQLite.
func writeCredential(directory string, record any) (string, error) {
	var identity [credentialRefBytes]byte
	if _, err := rand.Read(identity[:]); err != nil {
		return "", err
	}
	ref := hex.EncodeToString(identity[:])
	if err := writePrivateJSON(filepath.Join(directory, ref+".json"), record); err != nil {
		return "", err
	}
	return ref, nil
}

func credentialPath(directory, ref string) (string, bool) {
	if len(ref) != hex.EncodedLen(credentialRefBytes) {
		return "", false
	}
	if _, err := hex.DecodeString(ref); err != nil {
		return "", false
	}
	return filepath.Join(directory, ref+".json"), true
}

func readPrivateJSON(name string, value any) error {
	info, err := os.Lstat(name)
	if err != nil {
		return err
	}
	if !info.Mode().IsRegular() || info.Mode().Perm()&0077 != 0 || info.Size() > 1<<20 {
		return errors.New("Private settings must be regular files within 1 MiB with owner-only permissions")
	}
	data, err := os.ReadFile(name)
	if err != nil {
		return err
	}
	return json.Unmarshal(data, value)
}

func writePrivateJSON(name string, record any) error {
	data, err := json.Marshal(record)
	if err != nil {
		return err
	}
	file, err := os.CreateTemp(filepath.Dir(name), ".settings-")
	if err != nil {
		return err
	}
	defer os.Remove(file.Name())
	_, writeErr := file.Write(data)
	err = errors.Join(writeErr, file.Sync(), file.Close())
	if err != nil {
		return err
	}
	if err := os.Rename(file.Name(), name); err != nil {
		return err
	}
	dir, err := os.Open(filepath.Dir(name))
	if err != nil {
		return err
	}
	defer dir.Close()
	return dir.Sync()
}
