import { isRunnerResultStatus } from '../../shared/api/runnerResult';
import { isActiveRun } from '../../shared/api/runStatus';
import { useElapsedLabel } from '../../shared/content/useElapsed';
import { useRead } from '../../shared/reads/useRead';
import type { Run, RunActivityWindow } from './api';
import { summarizeActivity } from './activity';

export function WorkActivity({
  run,
}: {
  run: Pick<Run, 'id' | 'status' | 'waitingReason'> & { createdAt?: string };
}) {
  const queued = run.status === 'queued';
  const active = isActiveRun(run);
  const elapsed = useElapsedLabel(run.createdAt, active);
  const activity = useRead<RunActivityWindow>(
    `/runs/${encodeURIComponent(run.id)}/activity?limit=6`,
    { enabled: !queued && active },
  );
  const error = Boolean(activity.error);
  const recent = activity.data?.items.map(summarizeActivity) ?? [];
  const latest = recent.at(-1);
  const stage =
    run.status === 'preparing'
      ? 'Preparing room files'
      : run.status === 'checking'
        ? 'Running checks'
        : run.status === 'cancelling'
          ? 'Stopping work and cleaning up'
          : '';
  const statusText = isRunnerResultStatus(run.status)
    ? 'Work ended.'
    : stage ||
      latest?.label ||
      (queued
        ? run.waitingReason || 'Waiting for the Server to schedule this turn…'
        : 'Waiting for Agent activity…');
  return (
    <div className="workspace-work-activity">
      <p>
        {statusText}
        {elapsed && ` · ${elapsed}`}
      </p>
      {active && !stage && latest?.detail && <code>{latest.detail}</code>}
      {recent.length > 0 && (
        <details>
          <summary>Recent activity</summary>
          <ol>
            {recent.map((item) => (
              <li key={item.seq}>
                <span>{item.label}</span>
                {item.detail && <code>{item.detail}</code>}
              </li>
            ))}
          </ol>
        </details>
      )}
      {error && active && (
        <p className="workspace-description">
          Reconnecting to activity. The last reported state is shown.
        </p>
      )}
    </div>
  );
}
