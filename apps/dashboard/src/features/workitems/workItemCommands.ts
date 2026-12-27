import type { MenuItem } from '@cofy-x/camp-platinum';
import type { AutomationPolicy } from '../automation/api';
import type { WorkItem } from './api';
import {
  currentExecution,
  workItemExecutionError,
  workItemQuestion,
  workItemRecovery,
} from './presentation';

type WorkCommands = {
  item: WorkItem | null;
  canContinueSchedule?: boolean;
  user: { id: string; role: string };
  policies: AutomationPolicy[];
  contextReady: boolean;
  view: string;
  manage: (section: string) => void;
  openRecords: () => void;
  openActivity: () => void;
  openRecoveryView: (action: () => void) => void;
  onOpenTask: (taskId: string) => void;
  onReviewRule: (sourceId?: string) => void;
  onOpenRoom?: () => void;
  refresh: () => void;
};

type RecoveryControl = {
  label: string;
  open: () => void;
  target?: 'activity' | 'complete';
};

export function isTrackingWork(item: WorkItem) {
  return (
    (item.status === 'open' || item.status === 'waiting') &&
    !item.schedule &&
    !item.policyId &&
    !item.activeTaskId &&
    !item.result &&
    !item.execution &&
    !item.githubDelivery &&
    !item.completionWait &&
    !item.currentDecision &&
    !item.workRecovery
  );
}

export function canScheduleAI(item: WorkItem, userId: string) {
  return (
    item.ownerUserId === userId &&
    item.status === 'open' &&
    !item.activeTaskId &&
    !item.currentDecision &&
    !item.completionWait &&
    !item.workRecovery &&
    !item.reminder &&
    !item.schedule &&
    !item.policyId &&
    !item.githubDelivery &&
    !item.manualFiles?.length &&
    !item.watches?.some((watch) => watch.enabled)
  );
}

export function workItemCommands({
  item,
  canContinueSchedule = false,
  user,
  policies,
  contextReady,
  view,
  manage,
  openRecords,
  openActivity,
  openRecoveryView,
  onOpenTask,
  onReviewRule,
  onOpenRoom,
  refresh,
}: WorkCommands) {
  const reviewOnly = Boolean(item?.schedule && !canContinueSchedule);
  const owner = item?.ownerUserId === user.id;
  const editable = Boolean(item && (owner || user.role === 'admin'));
  const closing = Boolean(
    item && ['completed', 'cancelled', 'stopping'].includes(item.status),
  );
  const selectedView =
    (!editable || closing) && view === 'manage' ? 'overview' : view;
  const question = item && workItemQuestion(item);
  const recovery = item && workItemRecovery(item);
  const executionError = item && workItemExecutionError(item);
  const execution = item && currentExecution(item);
  const pausedTaskId =
    execution &&
    !execution.activeRunId &&
    ['needs_attention', 'interrupted'].includes(execution.status)
      ? execution.taskId
      : '';
  const workAllowanceUsed = Boolean(
    pausedTaskId &&
    item &&
    !item.schedule &&
    item.usage.modelRequests >= item.budget.maxModelRequests,
  );

  function recoveryAction(): RecoveryControl | undefined {
    const activity: RecoveryControl = {
      target: 'activity',
      label: 'View activity',
      open: () => openRecoveryView(openActivity),
    };
    if (!recovery) {
      if (!editable || !pausedTaskId) return;
      return {
        label: workAllowanceUsed
          ? 'Increase allowance…'
          : reviewOnly
            ? 'Review execution'
            : 'Review and continue…',
        open: () =>
          workAllowanceUsed
            ? openRecoveryView(() => manage('model-allowance'))
            : onOpenTask(pausedTaskId),
      };
    }
    if (
      editable &&
      item &&
      !item.activeTaskId &&
      !item.completionWait &&
      !item.result &&
      !item.policyId &&
      (recovery.kind === 'reminder' ||
        recovery.kind === 'review_rule' ||
        recovery.kind === 'daily_limit')
    )
      return {
        target: 'complete',
        label: 'Mark done…',
        open: () => openRecoveryView(() => manage('complete')),
      };
    switch (recovery.kind) {
      case 'review_rule':
      case 'daily_limit':
        return {
          label: 'Review rule…',
          open: () => onReviewRule(recovery.sourceId),
        };
      case 'increase_allowance':
      case 'renew_authorization':
        if (editable && !item?.schedule)
          return {
            label:
              recovery.kind === 'renew_authorization'
                ? 'Review authorization…'
                : 'Increase allowance…',
            open: () => openRecoveryView(() => manage('allowance')),
          };
        return;
      case 'review_execution':
        if (recovery.taskId && recovery.taskId === item?.execution?.taskId) {
          const taskId = recovery.taskId;
          return {
            label:
              editable && taskId === pausedTaskId && !reviewOnly
                ? 'Review and continue…'
                : 'Review execution',
            open: () => onOpenTask(taskId),
          };
        }
        return activity;
      case 'review_activity':
        return activity;
      case 'reminder':
        return activity;
    }
  }

  const recoveryMessage =
    recovery?.message ??
    (item &&
    workAllowanceUsed &&
    executionError?.startsWith('The observed model step limit (')
      ? `This attempt reached its step limit and used all ${item.budget.maxModelRequests} model requests for this Work.`
      : executionError);
  const recoveryControl = question ? undefined : recoveryAction();

  function menuItems() {
    const items: MenuItem[] = [];
    if (editable && !closing && item && !item.schedule) {
      const trackingOverview =
        selectedView === 'overview' && isTrackingWork(item);
      if (!item.activeTaskId) {
        if (question?.kind === 'completion') {
          items.push({ label: 'Reply…', action: () => manage('reply') });
        } else if (recovery && !item.result && !item.reminder) {
          items.push({ label: 'Start work…', action: () => manage('start') });
        } else if (item.result) {
          items.push({
            label: 'Request changes…',
            action: () => manage('changes'),
          });
        }
        if (
          !trackingOverview &&
          !(
            selectedView === 'overview' &&
            recoveryControl?.target === 'complete'
          ) &&
          !item.completionWait &&
          question?.kind !== 'completion' &&
          (!item.result || item.completionMode !== 'human')
        )
          items.push({ label: 'Mark done…', action: () => manage('complete') });
        if (!item.completionWait && !question)
          items.push({
            label: item.policyId ? 'Schedule follow-up…' : 'Set reminder…',
            action: () => manage('reminder'),
          });
      }
      if (!trackingOverview)
        items.push({ label: 'Add context…', action: () => manage('context') });
      if (item.watches?.some((watch) => watch.enabled))
        items.push({
          label: 'Linked conversations…',
          action: () => manage('following'),
        });
      const settings: MenuItem[] = [
        { label: 'Allowance and access…', action: () => manage('allowance') },
      ];
      if (!item.activeTaskId)
        settings.push({
          label: 'Completion…',
          action: () => manage('completion'),
        });
      if (
        !item.reminder &&
        (item.policyId ||
          policies.some(
            (policy) =>
              policy.enabled &&
              policy.mode === 'auto' &&
              policy.ownerUserId === user.id,
          ))
      )
        settings.push({
          label: 'Automatic follow-up…',
          disabled: !contextReady,
          action: () => manage('automatic'),
        });
      items.push({ label: 'Work settings', children: settings });
      items.push({ separator: true });
    }
    const delivery = item?.githubDelivery;
    if (
      delivery?.pullRequestUrl &&
      (delivery.releaseUrl || delivery.deploymentUrl) &&
      delivery.pullRequestUrl.startsWith('https://')
    )
      items.push({
        label: 'Open pull request',
        action: () => {
          window.open(delivery.pullRequestUrl, '_blank', 'noopener,noreferrer');
        },
      });
    if (
      delivery?.releaseUrl &&
      delivery.deploymentUrl &&
      delivery.releaseUrl.startsWith('https://')
    )
      items.push({
        label: 'Open release',
        action: () => {
          window.open(delivery.releaseUrl, '_blank', 'noopener,noreferrer');
        },
      });
    if (selectedView !== 'records')
      items.push({
        label: 'Records',
        action: openRecords,
      });
    if (onOpenRoom) items.push({ label: 'Open Room', action: onOpenRoom });
    items.push({
      label: 'Refresh',
      action: refresh,
    });

    if (editable && !closing) {
      items.push(
        { separator: true },
        { label: 'Stop work…', action: () => manage('stop') },
      );
    }
    return items;
  }

  return {
    owner,
    editable,
    closing,
    selectedView,
    question,
    recovery,
    pausedTaskId,
    recoveryMessage,
    recoveryControl,
    menuItems,
  };
}
