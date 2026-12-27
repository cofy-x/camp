import {
  workStatus,
  type CurrentWorkDecision,
  type WorkItem,
  type WorkSchedule,
} from './api';
import type { TaskSummary } from '../collaboration/api';

// Work and Task refresh separately. Never offer a captured version from a
// different turn while either view is catching up.
export function currentTaskRecovery(
  item: Pick<WorkItem, 'id' | 'roomId' | 'activeTaskId' | 'execution'>,
  summary: TaskSummary | undefined,
) {
  const execution = item.execution;
  const task = summary?.task;
  const candidate = summary?.recoveryRun;
  if (
    !task ||
    task.id !== item.activeTaskId ||
    task.id !== execution?.taskId ||
    task.workItemId !== item.id ||
    task.roomId !== item.roomId ||
    task.revision !== execution.revision ||
    task.status !== 'needs_attention' ||
    execution.status !== task.status ||
    task.activeRunId ||
    execution.activeRunId
  )
    return;
  return {
    exhausted:
      task.turnsUsed >= task.maxTurns ||
      task.modelRequestsUsed >= task.maxModelRequests,
    files:
      task.resourceId &&
      candidate?.commit &&
      candidate.runId === execution.checkpoint?.runId
        ? { ...candidate, resourceId: task.resourceId }
        : undefined,
  };
}

const activityLabels: Record<string, string> = {
  create: 'Work created',
  execute: 'Work started',
  start: 'Work started',
  result: 'Result saved',
  complete: 'Completed',
  completion_pending: 'Waiting for delivery',
  completion: 'Completion settings changed',
  answer: 'Answer received',
  answer_continue: 'Work continued',
  wait: 'Waiting',
  request_judgment: 'Decision needed',
  handoff: 'Agent handoff',
  ask_person: 'Question asked',
  input: 'Instruction added',
  pause: 'Work paused',
  resume: 'Work resumed',
  archive: 'Work archived',
  unarchive: 'Work restored to Completed',
  schedule: 'AI schedule authorized',
  pause_schedule: 'Schedule paused',
  resume_schedule: 'Schedule resumed',
  end_schedule: 'Schedule ended',
  scheduled_start: 'Scheduled run started',
  scheduled_skip: 'Scheduled run skipped',
  scheduled_blocked: 'Scheduled run blocked',
  scheduled_finish: 'Scheduled run finished',
  stop: 'Work stopped',
  cancel: 'Work stopped',
  authorize: 'Allowance updated',
  allowance_released: 'Unused allowance released',
  delegate: 'Follow-up changed',
  evidence: 'Context added',
  attach: 'Context added',
  follow: 'Following conversation',
  unfollow: 'Stopped following',
  action_result: 'Delivery updated',
  superseded: 'New context received',
  ignore: 'Observation recorded',
};

export function workActivityLabel(kind: string, fallback = 'Work updated') {
  return Object.hasOwn(activityLabels, kind) ? activityLabels[kind] : fallback;
}

type WorkQuestionSource = Pick<
  WorkItem,
  'status' | 'activeTaskId' | 'execution' | 'currentDecision'
>;

type PresentedWork = WorkQuestionSource &
  Pick<
    WorkItem,
    | 'result'
    | 'githubDelivery'
    | 'completionWait'
    | 'dispatchPaused'
    | 'schedule'
  >;

type WorkSnapshot = Pick<WorkItem, 'revision' | 'execution'>;

export function canReplaceWorkSnapshot(
  current: WorkSnapshot | null,
  next: WorkSnapshot,
) {
  if (!current) return true;
  if (next.revision !== current.revision)
    return next.revision > current.revision;
  const before = current.execution;
  const after = next.execution;
  return !(
    before &&
    after &&
    before.taskId === after.taskId &&
    after.revision < before.revision
  );
}

export function currentExecution(
  item: Pick<WorkItem, 'activeTaskId' | 'execution' | 'status'>,
) {
  return item.activeTaskId &&
    item.execution?.taskId === item.activeTaskId &&
    !['completed', 'cancelled', 'stopping'].includes(item.status)
    ? item.execution
    : undefined;
}

export function workItemExecutionError(item: WorkQuestionSource) {
  const execution = item.execution;
  if (!execution?.error || workItemQuestion(item)) return '';
  if (currentExecution(item)) return execution.error;
  // A final interrupted or cancelled task releases its active link. Its
  // failure still describes unresolved Work until a newer question or decision.
  if (
    !item.activeTaskId &&
    item.status === 'needs_attention' &&
    ['interrupted', 'cancelled'].includes(execution.status)
  )
    return execution.error;
  return '';
}

export function workItemQuestion(
  item: WorkQuestionSource,
): CurrentWorkDecision | undefined {
  if (['completed', 'cancelled', 'stopping'].includes(item.status))
    return undefined;
  return item.currentDecision ?? undefined;
}

export function workDeliveryActive(item: Pick<WorkItem, 'githubDelivery'>) {
  const delivery = item.githubDelivery;
  return Boolean(
    delivery &&
    delivery.stage !== 'result' &&
    delivery.status !== 'stopped' &&
    delivery.status !== 'succeeded',
  );
}

export function workItemRecovery(
  item: WorkQuestionSource & Pick<WorkItem, 'workRecovery' | 'githubDelivery'>,
) {
  if (
    item.workRecovery &&
    !['completed', 'cancelled', 'stopping'].includes(item.status) &&
    !workItemQuestion(item) &&
    !workDeliveryActive(item)
  )
    return item.workRecovery;
}

export function workItemStatus(item: PresentedWork, delivery = true) {
  const question = workItemQuestion(item);
  if (question)
    return {
      question: 'Needs your answer',
      judgment: 'Needs your judgment',
      completion: 'Needs confirmation',
    }[question.kind];
  if (delivery && item.githubDelivery?.reconcile)
    return 'Delivery not confirmed';
  if (delivery && item.githubDelivery?.status === 'blocked')
    return 'Delivery needs attention';
  if (item.completionWait === 'work_result') return 'Awaiting work result';
  if (item.completionWait === 'delivery') return 'Awaiting delivery';
  const execution = currentExecution(item);
  if (item.dispatchPaused && execution) {
    if (execution.status === 'running') return 'Pausing';
    if (['queued', 'publishing'].includes(execution.status)) return 'Paused';
  }
  const executionStatus =
    execution &&
    {
      queued: 'Queued',
      running: 'Working',
      waiting_for_person: execution.activeRunId ? 'Working' : 'Waiting',
      needs_attention: 'Needs attention',
      interrupted: 'Interrupted',
      publishing: 'Saving to Room files',
      cancelling: 'Stopping',
    }[execution.status];
  if (executionStatus) return executionStatus;
  if (item.schedule && (item.status === 'waiting' || item.status === 'open'))
    return item.schedule.paused
      ? 'Schedule paused'
      : item.schedule.storageHold
        ? 'Waiting for space'
        : item.schedule.waitingForFiles
          ? 'Waiting for files'
          : 'Scheduled';
  if (
    item.status === 'open' &&
    !item.activeTaskId &&
    item.execution?.status === 'completed' &&
    !item.execution.error &&
    item.result?.taskId &&
    item.result.taskId === item.execution.taskId
  )
    return 'Result ready';
  if (item.status === 'waiting_for_person') return 'Waiting';
  return workStatus[item.status] ?? item.status;
}

export function workItemOverviewFallback(
  item: WorkQuestionSource &
    Pick<WorkItem, 'waitCondition' | 'result' | 'decisions'>,
  editable: boolean,
): { label: string; createdAt?: string; note?: string } | null {
  const earlierResult =
    item.result &&
    item.activeTaskId &&
    item.result.taskId !== item.activeTaskId;
  const visibleSummary =
    item.execution?.summary && item.execution.summary !== item.result?.summary;
  const visibleResult =
    !earlierResult && (item.result?.commit || item.result?.summary);
  if (
    item.status === 'stopping' ||
    (editable && item.activeTaskId) ||
    workItemQuestion(item) ||
    workItemExecutionError(item) ||
    visibleSummary ||
    item.waitCondition ||
    visibleResult
  )
    return null;

  if (!['completed', 'cancelled'].includes(item.status))
    return editable ? null : { label: 'No result yet.' };

  const kinds = item.status === 'completed' ? ['complete'] : ['stop', 'cancel'];
  const record = item.decisions
    .filter((decision) => kinds.includes(decision.kind))
    .reduce<WorkItem['decisions'][number] | undefined>(
      (latest, decision) =>
        !latest || decision.seq > latest.seq ? decision : latest,
      undefined,
    );
  if (!record) return { label: 'No result to show.' };
  return {
    label: item.status === 'completed' ? 'Marked complete' : 'Stop recorded',
    createdAt: record.createdAt,
    note:
      record.actorKind === 'user' && record.reasonSource === 'user'
        ? record.reason
        : undefined,
  };
}

export function scheduleStartLabel(plan: WorkSchedule, next: string) {
  return plan.waitingForFiles ||
    (plan.storageHold && Date.parse(next) <= Date.now())
    ? 'Due'
    : 'Next';
}

export function storageHost(plan: WorkSchedule) {
  return plan.storageHold === 'server'
    ? 'Camp Server'
    : plan.runnerName || 'the Runner';
}
