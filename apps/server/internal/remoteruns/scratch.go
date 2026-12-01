package remoteruns

import (
	"context"
	"encoding/hex"
	"os"
	"path/filepath"
	"time"
)

// Terminal receipts live in SQLite and published bytes live in Git. Transfer
// copies are retained briefly for concurrent handlers, then removed independently
// of a daemon's acknowledgement. A lost response still replays the same receipt.
func (m *Manager) collectTerminalScratch(ctx context.Context) error {
	entries, err := os.ReadDir(filepath.Join(m.config.DataDir, "remote"))
	if err != nil {
		return err
	}
	before := time.Now().Add(-time.Minute)
	for _, entry := range entries {
		if !entry.IsDir() || len(entry.Name()) != 32 {
			continue
		}
		if _, err := hex.DecodeString(entry.Name()); err != nil {
			continue
		}
		id := entry.Name()
		if job := m.currentPreparation(); job != nil && job.attempt.ID == id {
			continue
		}
		eligible, unregisteredResource, err := m.store.CollectibleTransfer(ctx, id, before)
		if err != nil {
			return err
		}
		if !eligible {
			continue
		}
		if unregisteredResource != "" {
			if _, err = m.store.GetResource(ctx, unregisteredResource); errorCode(err) == "not_found" {
				if err = m.files.DiscardImported(unregisteredResource); err != nil {
					return err
				}
			} else if err != nil {
				return err
			}
		}
		if err = os.RemoveAll(m.operationDir(id)); err != nil {
			return err
		}
	}
	return nil
}
