import { isRunnerResultStatus } from '../../shared/api/runnerResult';
import { compareServerTimestamps } from '../../shared/api/timestamp';
import { useEffect, useState } from 'react';
import { useRead, useReadPage } from '../../shared/reads/useRead';
import type { Run, RunActivityWindow, RunTimeline } from './api';

function newerRun<T extends Pick<Run, 'status' | 'updatedAt'>>(
  current: T | null,
  incoming: T,
): T {
  if (
    current &&
    (compareServerTimestamps(incoming.updatedAt, current.updatedAt) < 0 ||
      (isRunnerResultStatus(current.status) &&
        !isRunnerResultStatus(incoming.status)) ||
      (current.status === 'cancelling' &&
        !isRunnerResultStatus(incoming.status) &&
        incoming.status !== 'cancelling'))
  )
    return current;
  return incoming;
}

export interface RunOwner {
  workItemId: string;
  roomId: string;
  taskId: string;
}

export function useRunInspector(id: string, owner?: RunOwner) {
  const [acceptedRun, setRun] = useState<RunTimeline | null>(null);
  const [tab, setTab] = useState('');
  const [requestOpen, setRequestOpen] = useState(false);
  const [details, setDetails] = useState<Run | null>(null);
  const [position, setPosition] = useState('');
  const summary = useRead<{ run: RunTimeline }>(
    `/runs/${encodeURIComponent(id)}?view=summary`,
  );
  const incoming = summary.data?.run;
  const mismatch = Boolean(
    incoming &&
    (incoming.id !== id ||
      (owner &&
        (incoming.workItemId !== owner.workItemId ||
          incoming.roomId !== owner.roomId ||
          incoming.taskId !== owner.taskId))),
  );
  const run = incoming && !mismatch ? acceptedRun : null;
  const terminal = run !== null && isRunnerResultStatus(run.status);
  const wantsDetails =
    Boolean(run) &&
    (tab === 'files' ||
      tab === 'checks' ||
      (tab === 'overview' && requestOpen));
  const full = useRead<{ run: Run }>(`/runs/${encodeURIComponent(id)}`, {
    enabled: wantsDetails,
  });
  const activity = useReadPage<RunActivityWindow>(
    `/runs/${encodeURIComponent(id)}/activity?limit=50${position ? `&${position}` : ''}`,
    id,
    { enabled: Boolean(run) && tab === 'activity' },
  );
  useEffect(() => {
    if (!incoming || mismatch) {
      if (summary.accessDenied || mismatch) setRun(null);
      return;
    }
    setRun((current) => newerRun(current, incoming));
    setTab(
      (current) =>
        current ||
        (isRunnerResultStatus(incoming.status) ? 'overview' : 'activity'),
    );
  }, [incoming, mismatch, summary.accessDenied]);
  useEffect(() => {
    const incoming = full.data?.run;
    if (incoming) setDetails((current) => newerRun(current, incoming));
    else if (full.accessDenied) setDetails(null);
  }, [full.data, full.accessDenied]);
  const page = activity.displayed?.data;

  function activityPage(direction: 'earlier' | 'later') {
    const edge = direction === 'earlier' ? page?.items[0] : page?.items.at(-1);
    if (edge && page)
      setPosition(
        new URLSearchParams({
          [direction === 'earlier' ? 'before' : 'after']: String(edge.seq),
          through: String(page.through),
        }).toString(),
      );
  }

  const detailsReady = Boolean(
    full.data &&
    details?.id === id &&
    run &&
    (!terminal ||
      (isRunnerResultStatus(details.status) &&
        compareServerTimestamps(details.updatedAt, run.updatedAt) >= 0 &&
        details.resultCommit === run.resultCommit &&
        details.published === run.published)),
  );
  return {
    run,
    terminal,
    stopped(next: RunTimeline) {
      setRun((current) => current && newerRun(current, next));
    },
    error: mismatch
      ? 'This run does not belong to the selected work.'
      : summary.error,
    tab,
    setTab,
    requestOpen,
    setRequestOpen,
    details: detailsReady ? details : null,
    detailsError: full.error,
    detailsPending: wantsDetails && (full.loading || full.refreshing),
    events: page?.items ?? [],
    activityWindow: page,
    activityAnchored: Boolean(page && position),
    activityPage,
    pinActivity() {
      const last = page?.items.at(-1);
      if (!terminal && !position && page && last)
        setPosition(
          new URLSearchParams({
            before: String(last.seq + 1),
            through: String(page.through),
          }).toString(),
        );
    },
    latestActivity() {
      setPosition('');
      if (!position) void activity.refresh();
    },
    eventsPending:
      tab === 'activity' && (activity.loading || activity.refreshing),
    eventsError: activity.error,
    retry: summary.refresh,
    retryDetails: full.refresh,
    retryEvents: activity.refresh,
  };
}
