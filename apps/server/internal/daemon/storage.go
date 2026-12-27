package daemon

import (
	"context"
	"encoding/json"
	"path/filepath"
	"time"

	"github.com/cofy-x/camp/apps/server/internal/diskspace"
	p "github.com/cofy-x/camp/apps/server/internal/runnerprotocol"
)

const storageObservationInterval = 5 * time.Minute

// The monitor joins before the executor closes. Sampling never holds the
// transport/lease loop and an unavailable observation never changes Ready.
func (d *Daemon) observeStorage(ctx context.Context) {
	if d.native == nil {
		return
	}
	// Free space can change quickly. Rescan the session tree only on a
	// threshold crossing or the normal five-minute interval.
	timer := time.NewTicker(5 * time.Second)
	next := time.Now().Add(storageObservationInterval)
	defer timer.Stop()
	for {
		d.mu.Lock()
		last := d.storage
		d.mu.Unlock()
		free, err := diskspace.Available(d.config.DataDir)
		if last == nil || time.Now().After(next) || (err != nil) != (last.FreeBytes == nil) ||
			(err == nil && last.FreeBytes != nil && (free < diskspace.MinimumFree) != (*last.FreeBytes < diskspace.MinimumFree)) {
			d.sampleStorage(ctx)
			next = time.Now().Add(storageObservationInterval)
		}
		select {
		case <-ctx.Done():
			return
		case <-timer.C:
		}
	}
}

func (d *Daemon) sampleStorage(ctx context.Context) {
	sampleCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	observed, err := sampleRecoveryStorage(sampleCtx, d.config.DataDir)
	cancel()
	if ctx.Err() != nil {
		return
	}
	if err != nil {
		observed = &p.StorageHealth{Schema: 1, ObservedAt: time.Now().UTC().Format(time.RFC3339Nano), Level: "notice", Warnings: []string{"observation-unavailable"}}
	}
	d.mu.Lock()
	d.storage = observed
	d.mu.Unlock()
	_ = writeStorageObservation(d.config, observed)
}

type storedStorageObservation struct {
	RunnerID  string           `json:"runnerId"`
	StorageID string           `json:"storageId"`
	Storage   *p.StorageHealth `json:"storage"`
}

func writeStorageObservation(config Config, value *p.StorageHealth) error {
	data, err := json.Marshal(storedStorageObservation{RunnerID: config.RunnerID, StorageID: config.StorageID, Storage: value})
	if err != nil {
		return err
	}
	return writePrivate(filepath.Join(config.DataDir, "storage-observation.json"), data)
}
