import { useEffect, useId, useState } from 'react';
import { useRead } from '../../shared/reads/useRead';
import { useAccount } from '../../team/AuthContext';
import { usePrivateDraft } from '../../team/usePrivateDraft';
import type { AutomationPolicy } from '../automation/api';
import type { Agent, WorkspaceStatus } from '../workspace/api';
import { utcDateTime, workParticipants } from './workSettings';
import { useWorkDefaults } from './useWorkDefaults';
import { useWorkExecution } from './useWorkExecution';
import type { WorkOperation } from './useWorkItemOperation';
import type { WorkActionInput, WorkActionName, WorkItem } from './api';
import { workItemQuestion } from './presentation';
import { confirmedWorkAction } from './workRequestRecovery';
import {
  workManagementForIntent,
  workSectionIntent,
  type WorkActionDraft,
} from './workActionDraft';

export function useWorkAction({
  item,
  readsActive,
  members,
  policies,
  contextReady,
  availability,
  operation,
  view,
  managementSection,
  recoveryActive,
  readOnly,
}: {
  item: WorkItem;
  readsActive: boolean;
  members: Agent[];
  policies: AutomationPolicy[];
  contextReady: boolean;
  availability?: Pick<WorkspaceStatus, 'available' | 'reason'>;
  operation: WorkOperation;
  view: string;
  managementSection: string;
  recoveryActive: boolean;
  readOnly: boolean;
}) {
  const { user } = useAccount();
  const [reminderError, setReminderError] = useState('');
  const contentId = useId();
  const questionTextId = useId();
  const waitConditionId = useId();
  const question = workItemQuestion(item);
  const questionId = question?.kind === 'question' ? question.id : undefined;
  const hasQuestion = Boolean(question);
  const completionQuestion = question?.kind === 'completion';
  const draft = usePrivateDraft<WorkActionDraft | null>(
    'conversation',
    `work-item-decision:${item.id}`,
    null,
  );
  const values: WorkActionDraft = draft.value ?? {
    revision: item.revision,
    intent: hasQuestion && !completionQuestion ? 'answer' : '',
    questionId,
  };
  const savedIntent = values.intent ?? '';
  const section =
    managementSection || workManagementForIntent(savedIntent) || 'allowance';
  const selectedIntent =
    view === 'manage'
      ? workSectionIntent(section, savedIntent)
      : view === 'overview'
        ? completionQuestion
          ? ''
          : hasQuestion
            ? 'answer'
            : recoveryActive ||
                values.section ||
                workManagementForIntent(savedIntent)
              ? ''
              : savedIntent
        : '';
  const intent =
    (item.schedule && !['stop', 'input', 'answer'].includes(selectedIntent)) ||
    (item.completionWait && selectedIntent === 'complete') ||
    (!hasQuestion &&
      (selectedIntent === 'answer' || selectedIntent === 'answer_continue'))
      ? ''
      : selectedIntent;
  const content = values.content ?? '';
  const comment = values.comment ?? '';
  const newExecution = intent === 'start' || intent === 'answer_continue';
  const settings = useWorkDefaults(
    item.policyId ? '' : item.roomId,
    '',
    readsActive && !readOnly && newExecution && contextReady,
  );
  const rule = policies.find((policy) => policy.id === item.policyId);
  const limits = rule ?? settings.defaults?.execution;
  const { participants, first } = workParticipants(
    values,
    rule ?? settings.defaults,
  );
  const contextDependent = newExecution || intent === 'delegate';
  const invalidParticipants =
    !participants.length ||
    participants.some(
      (id) => !members.some((agent) => agent.id === id && agent.enabled),
    );
  const remaining =
    item.budget.maxModelRequests - item.usage.reservedModelRequests;
  const expired = Date.parse(item.expiresAt) <= Date.now();
  const exhausted = item.usage.tasks >= item.budget.maxTasks || remaining <= 0;
  const disabled =
    readOnly ||
    item.status === 'stopping' ||
    operation.blocked ||
    !draft.loaded ||
    Boolean(draft.error);
  const stale =
    values.revision !== item.revision || values.questionId !== questionId;
  const active = Boolean(item.activeTaskId);
  const availablePolicies = policies.filter(
    (policy) =>
      policy.enabled &&
      policy.mode === 'auto' &&
      policy.ownerUserId === user.id,
  );
  const chosenPolicyId = values.policyId ?? item.policyId ?? '';
  const policy = policies.find((policy) => policy.id === chosenPolicyId);
  const execution = useWorkExecution(
    item.roomId,
    participants,
    item.completionMode,
    readsActive &&
      !readOnly &&
      contextReady &&
      newExecution &&
      Boolean(limits) &&
      !invalidParticipants &&
      !active &&
      availability?.available !== false,
  );
  const resource = newExecution && item.manualFiles?.[0]?.resourceId;
  const shared = useRead<{ files: string[]; commit: string }>(
    resource ? `/resources/${encodeURIComponent(resource)}/files` : null,
    { enabled: readsActive && !readOnly },
  );
  // The choice and the commit the owner saw travel together. A live refresh
  // can invalidate this decision, but can never opt into a newer baseline.
  const inputsReady =
    !resource ||
    Boolean(
      values.inputFiles &&
      values.baselineCommit &&
      values.baselineCommit === shared.data?.commit &&
      !shared.error &&
      !shared.refreshing,
    );
  const executionUnavailable =
    !inputsReady ||
    availability?.available === false ||
    active ||
    expired ||
    exhausted ||
    !limits ||
    !execution.ready;
  const futureReminder = Date.parse(values.resumeAt ?? '') > Date.now();
  const repeat =
    intent === 'wait' && !item.policyId && !item.usage.tasks
      ? values.repeat
      : undefined;
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const reminderPreview = useRead<{ dates: string[] }>(
    repeat && futureReminder && values.resumeAt
      ? `/work-items/${encodeURIComponent(item.id)}/reminder-preview?${new URLSearchParams({ repeat, timeZone, resumeAt: utcDateTime(values.resumeAt) })}`
      : null,
  );

  const clearDraft = draft.setValue;
  const readDraft = draft.getValue;
  useEffect(() => {
    const saved = operation.confirmation;
    const action = confirmedWorkAction(saved);
    if (action === 'complete') {
      const local = readDraft();
      if (local && local.intent !== 'complete') return;
    }
    if (
      action &&
      !action.endsWith('_reminder') &&
      !action.endsWith('_schedule') &&
      !['authorize', 'unfollow', 'pause', 'resume', 'schedule'].includes(action)
    )
      clearDraft(null);
  }, [operation.confirmation, clearDraft, readDraft]);

  function edit(change: Partial<WorkActionDraft>) {
    draft.setValue({
      ...values,
      intent,
      section: view === 'manage' ? section : '',
      ...change,
    });
  }

  function choose(intent: WorkActionName | '') {
    edit({ intent, policyId: chosenPolicyId });
  }

  function current() {
    edit({
      revision: item.revision,
      questionId,
    });
  }

  const canSubmit = Boolean(
    intent &&
    !disabled &&
    !stale &&
    (!contextDependent || contextReady) &&
    (!newExecution || !executionUnavailable) &&
    (intent !== 'input' ||
      (active && !expired && values.instruction?.trim())) &&
    (intent !== 'answer' || !expired) &&
    (!(intent === 'answer' || intent === 'answer_continue') ||
      content.trim()) &&
    (intent !== 'wait' ||
      (futureReminder &&
        (!repeat ||
          (reminderPreview.data?.dates.length && !reminderPreview.error)))) &&
    (!(intent === 'attach' || intent === 'follow') ||
      values.evidenceIds?.length) &&
    (intent !== 'delegate' ||
      !chosenPolicyId ||
      availablePolicies.some((policy) => policy.id === chosenPolicyId)),
  );

  function submit() {
    if (!intent || !canSubmit) return;
    if (
      intent === 'wait' &&
      !(Date.parse(values.resumeAt ?? '') > Date.now())
    ) {
      setReminderError('Choose a future time for this reminder.');
      return;
    }
    const body: Omit<WorkActionInput, 'requestId'> = {
      revision: values.revision,
    };
    if (intent === 'input') body.content = values.instruction;
    if (intent === 'answer' || intent === 'answer_continue') {
      Object.assign(body, {
        content,
        questionId: values.questionId,
      });
    } else if (
      (intent === 'start' || intent === 'complete' || intent === 'stop') &&
      comment.trim()
    )
      body.comment = comment;
    if (newExecution)
      Object.assign(body, {
        participantAgentIds: participants,
        firstAgentId: first,
      });
    if (resource) {
      body.inputFiles = values.inputFiles;
      body.baselineCommit = values.baselineCommit;
    }
    if (intent === 'wait')
      Object.assign(body, {
        waitCondition: values.waitCondition,
        resumeAt: utcDateTime(values.resumeAt ?? ''),
        ...(repeat ? { repeat, timeZone } : {}),
      });
    if (intent === 'attach' || intent === 'follow')
      Object.assign(body, {
        evidenceIds: values.evidenceIds,
        sourceEventId:
          intent === 'follow' ? values.evidenceIds?.[0] : undefined,
      });
    if (intent === 'completion')
      Object.assign(body, {
        completionMode:
          values.completionMode ??
          (item.completionMode === 'automatic' ? 'automatic' : 'human'),
        completionCriteria:
          values.completionCriteria ?? item.completionCriteria,
      });
    if (intent === 'delegate')
      Object.assign(body, {
        policyId: chosenPolicyId,
        policyRevision: policy?.revision,
      });
    void operation.act(item.id, intent, body);
  }

  const labels: Partial<Record<WorkActionName, string>> = {
    input: 'Add input',
    start: 'Start work',
    answer: questionId ? 'Answer and continue' : 'Send answer',
    answer_continue: 'Answer and start work',
    wait: 'Save reminder',
    complete: 'Mark done',
    completion: 'Save completion settings',
    stop: 'Stop work',
    attach: 'Add context',
    follow: 'Add context and follow',
    delegate: 'Save automatic follow-up',
  };

  return {
    canSubmit,
    settings,
    limits,
    question,
    hasQuestion,
    completionQuestion,
    draft,
    values,
    savedIntent,
    section,
    intent,
    content,
    comment,
    participants,
    first,
    newExecution,
    shared,
    execution,
    remaining,
    expired,
    exhausted,
    disabled,
    stale,
    active,
    availablePolicies,
    chosenPolicyId,
    policy,
    futureReminder,
    reminderError,
    reminderPreview,
    timeZone,
    setReminderError,
    contentId,
    questionTextId,
    waitConditionId,
    edit,
    choose,
    current,
    submit,
    labels,
  };
}

export type WorkAction = ReturnType<typeof useWorkAction>;
