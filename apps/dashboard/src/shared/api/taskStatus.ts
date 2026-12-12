const finishedLabels = {
  completed: 'Work completed',
  cancelled: 'Cancelled',
  interrupted: 'Interrupted',
};

const labels = {
  ...finishedLabels,
  queued: 'Waiting for Runner',
  running: 'Working',
  waiting_for_person: 'Needs your answer',
  needs_attention: 'Needs attention',
  publishing: 'Saving to Room files',
  cancelling: 'Stopping',
};

export type TaskStatus = keyof typeof labels;

export function taskStatusLabel(status: string): string | undefined {
  return Object.hasOwn(labels, status)
    ? labels[status as TaskStatus]
    : undefined;
}

export function taskFinished(status: TaskStatus) {
  return Object.hasOwn(finishedLabels, status);
}

export function taskAcceptsFollowedContext(status: TaskStatus) {
  return status !== 'cancelling' && !taskFinished(status);
}
