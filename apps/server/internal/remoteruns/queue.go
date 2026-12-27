package remoteruns

import (
	"context"
	"encoding/json"
	"maps"

	p "github.com/cofy-x/camp/apps/server/internal/runnerprotocol"
	"github.com/cofy-x/camp/apps/server/internal/storage"
)

const waitingForRunner = "Waiting for the assigned runner to connect."

// WaitingReason reports the latest scheduler observation, never an execution
// guarantee. A newly queued Run may not have been considered yet.
func (m *Manager) WaitingReason(id string) string {
	if current := m.waiting.Load(); current != nil {
		return (*current)[id]
	}
	return ""
}

func (m *Manager) scheduleQueued(ctx context.Context, active int) error {
	queued, err := m.store.ListQueuedRuns(ctx)
	if err != nil {
		return err
	}
	preparing := m.currentPreparation() != nil
	var preparingAgent string
	reasons := make(map[string]string, len(queued))
	for _, run := range queued {
		switch {
		case run.Paused:
			reasons[run.ID] = "Paused by the owner."
		case !m.IsOnline(run.RunnerID):
			reasons[run.ID] = waitingForRunner
		case run.AgentBusy || run.AgentID == preparingAgent:
			reasons[run.ID] = "This Agent is already working."
		case active >= m.config.Concurrency:
			reasons[run.ID] = "All Server execution slots are in use."
		case preparing:
			reasons[run.ID] = "The Server is preparing another turn."
		default:
			runner, err := m.store.GetRunner(ctx, run.RunnerID)
			if err != nil {
				return err
			}
			var caps p.Capabilities
			_ = json.Unmarshal(runner.Capabilities, &caps)
			if !runner.Enabled || runner.Revoked || !caps.Ready || (caps.Executor == "fixture" && !m.config.AllowFixture) {
				reasons[run.ID] = "The assigned Runner is not ready."
				continue
			}
			claimed, attempt, err := m.store.ClaimRemoteRun(ctx, run.ID, run.RunnerID, m.config.LeaseDuration)
			if err != nil {
				switch errorCode(err) {
				case "run_busy", "resource_busy":
					reasons[run.ID] = err.Error()
				case "runner_unavailable":
					reasons[run.ID] = "The assigned Runner is unavailable."
				case "agent_unavailable":
					reasons[run.ID] = "The assigned Agent is unavailable."
				case "run_finished":
					// A concurrent cancellation has already invalidated the Run.
				default:
					return err
				}
				continue
			}
			if err = m.startPreparation(ctx, claimed, attempt); err != nil {
				if ctx.Err() != nil {
					return ctx.Err()
				}
				if _, err = m.store.InterruptAttempt(ctx, attempt.ID, "Execution input could not be prepared: "+m.redact(err.Error())); err != nil {
					return err
				}
				continue
			}
			preparing, preparingAgent = true, run.AgentID
		}
	}
	return m.publishWaits(ctx, queued, reasons)
}

// Only the scheduler publishes observations. Removals already have a durable
// claim or cancellation event. Repeated ticks while blocked cause no writes.
func (m *Manager) publishWaits(ctx context.Context, queued []storage.QueuedRun, next map[string]string) error {
	prev := m.waiting.Load()
	var previous map[string]string
	if prev != nil {
		previous = *prev
	}
	if maps.Equal(previous, next) {
		return nil
	}
	var changed []storage.Run
	for _, item := range queued {
		if reason := next[item.ID]; reason != "" && reason != previous[item.ID] {
			changed = append(changed, item.Run)
		}
	}
	m.waiting.Store(&next)
	if err := m.store.NotifyQueueChanges(ctx, changed); err != nil {
		m.waiting.Store(prev)
		return err
	}
	return nil
}
