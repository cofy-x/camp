package remoteruns

import (
	"context"
	"errors"
	"time"

	"github.com/cofy-x/camp/apps/server/internal/storage"
)

func (m *Manager) recover(ctx context.Context) error {
	previous, err := m.store.ListActiveAttempts(ctx)
	if err != nil {
		return err
	}
	for _, attempt := range previous {
		if attempt.ModelInFlight {
			if _, err = m.store.InterruptAttempt(ctx, attempt.ID, "The server restarted during a model stream. The stream cannot resume and the request was not retried."); err != nil {
				return err
			}
		}
	}
	return nil
}
func (m *Manager) schedule() {
	defer close(m.done)
	// Store and Server ownership outlive every private file builder.
	defer m.preparationWG.Wait()
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	for {
		if err := m.tick(m.ctx); err != nil && m.ctx.Err() == nil {
			m.logger.Error("Remote scheduler could not reconcile durable state", "code", errorCode(err))
		}
		select {
		case <-m.ctx.Done():
			return
		case <-m.wake:
		case <-ticker.C:
		}
	}
}
func (m *Manager) tick(ctx context.Context) error {
	// Reconciliation commits one task at a time. A failed publication retains
	// its checkpoint for the next tick. Keep servicing independent rooms,
	// including lease expiry, cancellation and already committed commands.
	var failures []error
	if err := m.advancePreparation(ctx); err != nil {
		failures = append(failures, err)
	}
	if ctx.Err() != nil {
		return ctx.Err()
	}
	taskIDs, e := m.store.ListReconcileTaskIDs(ctx)
	if e != nil {
		return e
	}
	for _, id := range taskIDs {
		if e = m.store.ReconcileTask(ctx, id); e != nil {
			if ctx.Err() != nil {
				return ctx.Err()
			}
			failures = append(failures, e)
		}
	}
	if time.Since(m.lastGC) > time.Minute {
		if err := m.collectTerminalScratch(ctx); err != nil {
			failures = append(failures, err)
		}
		m.lastGC = time.Now()
	}
	active, err := m.store.ListActiveAttempts(ctx)
	if err != nil {
		return err
	}
	count := 0
	for _, a := range active {
		if a.CancelRequested {
			m.stopProxy(a.ID)
		}
		if !a.CancelRequested {
			if _, checkErr := m.store.ValidateAttempt(ctx, a.ID, a.RunnerID, false); errorCode(checkErr) == "run_cancelled" {
				if _, err = m.store.CancelRemoteRun(ctx, a.RunID, "Execution authority changed before completion."); err != nil {
					return err
				}
				m.stopProxy(a.ID)
				a.CancelRequested = true
			}
		}
		terminal, err := m.reconcileAttemptLease(ctx, a)
		if err != nil {
			return err
		}
		if terminal {
			continue
		}
		count++
		if len(a.Command) == 0 && !a.CancelRequested && m.currentPreparation() == nil {
			run, e := m.store.GetRun(ctx, a.RunID)
			if e == nil {
				e = m.startPreparation(ctx, run, a)
			}
			if e != nil {
				if ctx.Err() != nil {
					return ctx.Err()
				}
				if _, err = m.store.InterruptAttempt(ctx, a.ID, "Execution input could not be prepared: "+m.redact(e.Error())); err != nil {
					return err
				}
			}
		}
	}
	if err = m.scheduleQueued(ctx, count); err != nil {
		failures = append(failures, err)
	}
	if err = m.scheduleSources(ctx); err != nil {
		failures = append(failures, err)
	}
	if ctx.Err() != nil {
		return ctx.Err()
	}
	m.mu.Lock()
	peers := make([]*peer, 0, len(m.peers))
	for _, peer := range m.peers {
		peers = append(peers, peer)
	}
	m.mu.Unlock()
	for _, peer := range peers {
		if err = m.dispatch(ctx, peer); err != nil {
			peer.close()
		}
	}
	return errors.Join(failures...)
}

func (m *Manager) reconcileAttemptLease(ctx context.Context, a storage.Attempt) (bool, error) {
	runner, err := m.store.GetRunner(ctx, a.RunnerID)
	if err != nil {
		return false, err
	}
	if !expired(a.LeaseUntil) && runner.Enabled && !runner.Revoked {
		return false, nil
	}
	terminal, err := m.store.ReconcileAttemptLease(ctx, a.ID)
	if terminal {
		m.stopProxy(a.ID)
	}
	return terminal, err
}

func (m *Manager) Cancel(ctx context.Context, id string) (storage.Run, error) {
	run, err := m.store.CancelRemoteRun(ctx, id, "Cancellation requested.")
	if err == nil {
		if run.AttemptID != "" {
			m.stopProxy(run.AttemptID)
			m.stopPreparation(run.AttemptID)
		}
		m.Wake()
	}
	return run, err
}
