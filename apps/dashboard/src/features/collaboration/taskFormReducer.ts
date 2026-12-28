export interface PendingTaskRequest {
  key: string;
  kind: 'input' | 'continue';
  requestId: string;
  revision: number;
  content: string;
  agentId: string;
  addTurns: number;
  addModelRequests: number;
  fromLatest: boolean;
  fromRunId?: string;
  refreshModelSettings?: boolean;
  participantAgentIds?: string[];
}

export interface TaskFormState {
  error: string;
  notice: string;
  pending: boolean;
  content: string;
  agentId: string;
  continueOpen: boolean;
  fromLatest: boolean;
  fromRunId: string;
  refreshRoutes: boolean;
  refreshModelSettings: boolean;
  addTurns: number;
  addModelRequests: number;
  retryAvailable: boolean;
  participantIds: string[] | null;
}

export type TaskFormAction =
  | { type: 'set_field'; patch: Partial<TaskFormState> }
  | { type: 'submit_start' }
  | { type: 'submit_success'; notice: string }
  | { type: 'submit_error'; error: string; uncertain: boolean };

export function initialTaskFormState(
  savedRequest: PendingTaskRequest | null,
): TaskFormState {
  return {
    error: savedRequest ? 'A previous action is awaiting confirmation.' : '',
    notice: '',
    pending: false,
    content: savedRequest?.content ?? '',
    agentId: savedRequest?.agentId ?? '',
    continueOpen: savedRequest?.kind === 'continue',
    fromLatest: savedRequest?.fromLatest ?? false,
    fromRunId: savedRequest?.fromRunId ?? '',
    refreshRoutes: Boolean(savedRequest?.participantAgentIds),
    refreshModelSettings: savedRequest?.refreshModelSettings ?? false,
    addTurns: savedRequest?.addTurns ?? 0,
    addModelRequests: savedRequest?.addModelRequests ?? 0,
    retryAvailable: Boolean(savedRequest),
    participantIds: savedRequest?.participantAgentIds ?? null,
  };
}

export function taskFormReducer(
  state: TaskFormState,
  action: TaskFormAction,
): TaskFormState {
  switch (action.type) {
    case 'set_field':
      return { ...state, ...action.patch };
    case 'submit_start':
      return { ...state, pending: true, error: '', notice: '' };
    case 'submit_success':
      return {
        ...state,
        pending: false,
        error: '',
        notice: action.notice,
        content: '',
        continueOpen: false,
        addTurns: 0,
        addModelRequests: 0,
        fromLatest: false,
        fromRunId: '',
        refreshRoutes: false,
        refreshModelSettings: false,
        participantIds: null,
        retryAvailable: false,
      };
    case 'submit_error':
      return {
        ...state,
        pending: false,
        error: action.error,
        retryAvailable: action.uncertain,
      };
  }
}
