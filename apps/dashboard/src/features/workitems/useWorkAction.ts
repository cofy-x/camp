import { useEffect, useId, useState } from 'react';
import { useAccount } from '../../team/AuthContext';
import { usePrivateDraft } from '../../team/usePrivateDraft';
import type { AutomationPolicy } from '../automation/api';
import type { Agent, WorkspaceStatus } from '../workspace/api';
import { suggestedParticipants } from './WorkGrant';
import { utcDateTime } from './workSettings';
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
  defaultAgentId,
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
  defaultAgentId?: string;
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
  const taskQuestion = question?.kind === 'task' ? question : undefined;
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
    taskId: taskQuestion?.taskId,
    taskRevision: taskQuestion?.taskRevision,
    questionId: taskQuestion?.id,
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
    (item.completionWait && selectedIntent === 'complete') ||
    (!hasQuestion &&
      (selectedIntent === 'answer' || selectedIntent === 'answer_continue'))
      ? ''
      : selectedIntent;
  const content = values.content ?? '';
  const comment = values.comment ?? '';
  const newExecution = intent === 'start' || intent === 'answer_continue';
  const settings = useWorkDefaults(
    item.roomId,
    '',
    readsActive && !readOnly && newExecution && contextReady,
  );
  const participants =
    values.participantAgentIds ??
    suggestedParticipants(members, settings.defaults, defaultAgentId);
  const first = participants.includes(values.firstAgentId ?? '')
    ? values.firstAgentId!
    : (participants[0] ?? '');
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
  const taskChanged = taskQuestion
    ? values.taskId !== taskQuestion.taskId ||
      values.taskRevision !== taskQuestion.taskRevision ||
      values.questionId !== taskQuestion.id
    : Boolean(values.taskId);
  const stale = values.revision !== item.revision || taskChanged;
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
      Boolean(settings.defaults) &&
      !invalidParticipants &&
      !active &&
      availability?.available !== false,
  );
  const executionUnavailable =
    availability?.available === false ||
    active ||
    expired ||
    exhausted ||
    !settings.defaults ||
    !execution.ready;
  const futureReminder = Date.parse(values.resumeAt ?? '') > Date.now();

  const clearDraft = draft.setValue;
  const readDraft = draft.getValue;
  useEffect(() => {
    const saved = operation.confirmation;
    const action = confirmedWorkAction(saved);
    if (action === 'complete') {
      const local = readDraft();
      if (local && local.intent !== 'complete') return;
    }
    if (action && action !== 'authorize' && action !== 'unfollow')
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
      taskId: taskQuestion?.taskId,
      taskRevision: taskQuestion?.taskRevision,
      questionId: taskQuestion?.id,
    });
  }

  const canSubmit = Boolean(
    intent &&
    !disabled &&
    !stale &&
    (!contextDependent || contextReady) &&
    (!newExecution || !executionUnavailable) &&
    (intent !== 'answer' || !expired) &&
    (!(intent === 'answer' || intent === 'answer_continue') ||
      content.trim()) &&
    (intent !== 'wait' || futureReminder) &&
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
    if (intent === 'answer' || intent === 'answer_continue') {
      Object.assign(body, {
        content,
        taskId: values.taskId,
        taskRevision: values.taskRevision,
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
    if (intent === 'wait')
      Object.assign(body, {
        waitCondition: values.waitCondition,
        resumeAt: utcDateTime(values.resumeAt ?? ''),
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
    start: 'Start work',
    answer: taskQuestion ? 'Answer and continue' : 'Send answer',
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
