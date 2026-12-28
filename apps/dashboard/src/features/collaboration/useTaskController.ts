import { useEffect, useReducer, useRef, useState } from 'react';
import { useAccount } from '../../team/AuthContext';
import { APIError } from '../../shared/api/http';
import {
  receiptKey,
  readSessionReceipt,
  writeSessionReceipt,
  clearSessionReceipt,
} from '../../shared/sessionReceipt';
import { useTeam } from '../../team/TeamContext';
import { useRead } from '../../shared/reads/useRead';
import type { Agent } from '../workspace/api';
import { tasksApi, taskSummaryPath, type TaskSummary, type Task } from './api';
import {
  initialTaskFormState,
  taskFormReducer,
  type PendingTaskRequest,
} from './taskFormReducer';

function isPendingAction(value: unknown): value is PendingTaskRequest {
  if (!value || typeof value !== 'object') return false;
  const record = value as Partial<PendingTaskRequest>;
  return (
    ['input', 'continue'].includes(record.kind ?? '') &&
    ['key', 'requestId', 'content', 'agentId'].every(
      (key) => typeof record[key as keyof PendingTaskRequest] === 'string',
    ) &&
    Number.isInteger(record.revision) &&
    Number.isInteger(record.addTurns) &&
    Number.isInteger(record.addModelRequests) &&
    typeof record.fromLatest === 'boolean' &&
    (record.fromRunId === undefined || typeof record.fromRunId === 'string') &&
    (record.refreshModelSettings === undefined ||
      typeof record.refreshModelSettings === 'boolean') &&
    (record.participantAgentIds === undefined ||
      (Array.isArray(record.participantAgentIds) &&
        record.participantAgentIds.every((id) => typeof id === 'string')))
  );
}

// Owns reads, mutations and recovery for this mounted view.
export function useTaskController(
  id: string,
  ownerId: string,
  ownerRoom: string,
) {
  const team = useTeam();
  const { user } = useAccount();
  const key = receiptKey(user.id, 'task-action', id);
  const [savedRequest] = useState(() =>
    readSessionReceipt(key, isPendingAction),
  );
  const [acceptedTask, setTask] = useState<Task | null>(null);
  const [form, dispatch] = useReducer(
    taskFormReducer,
    savedRequest,
    initialTaskFormState,
  );
  const {
    error,
    notice,
    pending,
    content,
    agentId,
    continueOpen,
    fromLatest,
    fromRunId,
    refreshRoutes,
    refreshModelSettings,
    addTurns,
    addModelRequests,
    retryAvailable,
    participantIds,
  } = form;
  const taskRead = useRead<TaskSummary>(taskSummaryPath(id));
  const snapshot = taskRead.data?.task;
  const mismatch =
    snapshot &&
    (snapshot.id !== id ||
      snapshot.roomId !== ownerRoom ||
      snapshot.workItemId !== ownerId);
  const task = snapshot && !mismatch ? acceptedTask : null;
  const recoveryLoaded = Boolean(
    task && taskRead.data?.task.revision === task.revision,
  );
  const loadError = mismatch
    ? 'This session does not belong to the selected work.'
    : taskRead.error;
  const request = useRef<PendingTaskRequest | null>(savedRequest);

  const roomId = task?.roomId;
  const activeRunId = task?.activeRunId;
  const needsMembers = continueOpen && refreshRoutes && !activeRunId;
  const membersRead = useRead<{ members: Agent[] }>(
    roomId ? `/rooms/${encodeURIComponent(roomId)}/members` : null,
    { enabled: needsMembers },
  );
  const membersError = membersRead.error;
  const roomAgents = needsMembers ? (membersRead.data?.members ?? null) : null;
  const selectedParticipantIds =
    participantIds ?? task?.participants.map(({ agent }) => agent.id) ?? [];
  const nextAgents = refreshRoutes
    ? (roomAgents ?? []).filter(
        (agent) => agent.enabled && selectedParticipantIds.includes(agent.id),
      )
    : (task?.participants.map(({ agent }) => agent) ?? []);
  const nextAgentId = agentId || task?.currentAgentId || '';
  const invalidParticipants =
    refreshRoutes &&
    (Boolean(activeRunId) ||
      !roomAgents ||
      Boolean(membersError) ||
      !selectedParticipantIds.length ||
      selectedParticipantIds.some(
        (id) => !roomAgents.some((agent) => agent.id === id && agent.enabled),
      ) ||
      !nextAgents.some((agent) => agent.id === nextAgentId));
  const participantOptions = [
    ...(roomAgents ?? []).filter((agent) => agent.enabled),
    ...(task?.participants
      .map(({ agent }) => agent)
      .filter(
        (agent) =>
          !roomAgents?.some(
            (current) => current.id === agent.id && current.enabled,
          ),
      ) ?? []),
  ];

  useEffect(() => {
    const result = taskRead.data;
    if (!result || mismatch) {
      if (taskRead.accessDenied || mismatch) setTask(null);
      return;
    }
    setTask((current) =>
      !current || result.task.revision >= current.revision
        ? result.task
        : current,
    );
  }, [taskRead.data, taskRead.accessDenied, mismatch]);

  async function submit(kind: 'input' | 'continue', retry = false) {
    if (
      !task ||
      pending ||
      (retryAvailable && !retry) ||
      (!retry && kind === 'continue' && invalidParticipants)
    )
      return;
    const actionKey = JSON.stringify({
      kind,
      content,
      agentId: kind === 'continue' ? agentId || task.currentAgentId : undefined,
      fromLatest: kind === 'continue' ? fromLatest : undefined,
      fromRunId: kind === 'continue' && fromRunId ? fromRunId : undefined,
      refreshModelSettings:
        kind === 'continue' && refreshModelSettings ? true : undefined,
      participantAgentIds:
        kind === 'continue' && refreshRoutes
          ? selectedParticipantIds
          : undefined,
      addTurns: kind === 'continue' ? addTurns : undefined,
      addModelRequests: kind === 'continue' ? addModelRequests : undefined,
    });
    // Preserve the original request and revision across uncertain responses,
    // including when live updates have already advanced the task.
    if (!retry && request.current?.key !== actionKey)
      request.current = {
        key: actionKey,
        kind,
        requestId: crypto.randomUUID(),
        revision: task.revision,
        content,
        agentId: agentId || task.currentAgentId,
        addTurns,
        addModelRequests,
        fromLatest,
        fromRunId: kind === 'continue' && fromRunId ? fromRunId : undefined,
        refreshModelSettings:
          kind === 'continue' && refreshModelSettings ? true : undefined,
        participantAgentIds: refreshRoutes ? selectedParticipantIds : undefined,
      };
    const saved = request.current;
    if (!saved) return;
    kind = saved.kind;
    const common = {
      requestId: saved.requestId,
      revision: saved.revision,
    };
    dispatch({ type: 'submit_start' });
    try {
      writeSessionReceipt(key, saved);
      const result =
        kind === 'continue'
          ? await tasksApi.continue(id, {
              ...common,
              agentId: saved.agentId,
              content: saved.content,
              addTurns: saved.addTurns,
              addModelRequests: saved.addModelRequests,
              fromLatest: saved.fromLatest,
              fromRunId: saved.fromRunId,
              refreshModelSettings: saved.refreshModelSettings,
              participantAgentIds: saved.participantAgentIds,
            })
          : await tasksApi.input(id, {
              requestId: common.requestId,
              content: saved.content,
            });
      setTask((current) =>
        current && result.task.revision >= current.revision
          ? result.task
          : current,
      );
      clearSessionReceipt(key);
      request.current = null;
      dispatch({
        type: 'submit_success',
        notice:
          kind === 'input'
            ? 'Input saved for the next turn.'
            : 'Continuation requested.',
      });
      team.refresh();
    } catch (error) {
      const uncertain =
        !(error instanceof APIError) ||
        error.status === 0 ||
        error.status >= 500;
      if (!uncertain) {
        clearSessionReceipt(key);
        request.current = null;
      }
      if (
        error instanceof APIError &&
        ['revision_conflict', 'question_answered', 'task_finished'].includes(
          error.code,
        )
      )
        team.refresh();
      dispatch({
        type: 'submit_error',
        uncertain,
        error:
          error instanceof Error
            ? error.message
            : 'The action could not be saved.',
      });
    }
  }

  async function retry() {
    if (request.current) await submit(request.current.kind, true);
  }

  return {
    team,
    user,
    task,
    error,
    loadError,
    notice,
    pending,
    content,
    setContent: (value: string) =>
      dispatch({ type: 'set_field', patch: { content: value } }),
    setAgentId: (value: string) =>
      dispatch({ type: 'set_field', patch: { agentId: value } }),
    continueOpen,
    setContinueOpen: (value: boolean) =>
      dispatch({ type: 'set_field', patch: { continueOpen: value } }),
    fromLatest,
    setFromLatest: (value: boolean) =>
      dispatch({ type: 'set_field', patch: { fromLatest: value } }),
    fromRunId,
    setFromRunId: (value: string) =>
      dispatch({ type: 'set_field', patch: { fromRunId: value } }),
    recoveryRun: recoveryLoaded ? taskRead.data?.recoveryRun : undefined,
    recoveryLoaded,
    refreshRoutes,
    setRefreshRoutes: (value: boolean) =>
      dispatch({ type: 'set_field', patch: { refreshRoutes: value } }),
    refreshModelSettings,
    setRefreshModelSettings: (value: boolean) =>
      dispatch({ type: 'set_field', patch: { refreshModelSettings: value } }),
    addTurns,
    setAddTurns: (value: number) =>
      dispatch({ type: 'set_field', patch: { addTurns: value } }),
    addModelRequests,
    setAddModelRequests: (value: number) =>
      dispatch({ type: 'set_field', patch: { addModelRequests: value } }),
    retryAvailable,
    setParticipantIds: (value: string[] | null) =>
      dispatch({ type: 'set_field', patch: { participantIds: value } }),
    roomAgents,
    membersError,
    retryMembers: () => void membersRead.refresh(),
    selectedParticipantIds,
    nextAgents,
    nextAgentId,
    invalidParticipants,
    participantOptions,
    submit,
    retry,
  };
}
