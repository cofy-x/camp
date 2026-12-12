import type { RunnerResultStatus } from './runnerResult';

const progressLabels = {
  queued: 'Queued',
  preparing: 'Preparing',
  running: 'Working',
  checking: 'Checking',
  cancelling: 'Stopping',
};

export type RunStatus = keyof typeof progressLabels | RunnerResultStatus;

const labels: Record<RunStatus, string> = {
  ...progressLabels,
  succeeded: 'Completed',
  failed: 'Failed',
  cancelled: 'Cancelled',
  interrupted: 'Interrupted',
};

export function runStatusLabel(status: string, fallback = status): string {
  return Object.hasOwn(labels, status) ? labels[status as RunStatus] : fallback;
}

export function isActiveRun(run: { status: RunStatus }) {
  return Object.hasOwn(progressLabels, run.status);
}
