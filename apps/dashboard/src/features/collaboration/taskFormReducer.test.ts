import { describe, expect, it } from 'vitest';
import {
  initialTaskFormState,
  taskFormReducer,
  type PendingTaskRequest,
} from './taskFormReducer';

const savedContinue: PendingTaskRequest = {
  key: 'saved',
  kind: 'continue',
  requestId: 'req-1',
  revision: 3,
  content: 'Retry with the saved draft.',
  agentId: 'agent-2',
  addTurns: 2,
  addModelRequests: 5,
  fromLatest: false,
  fromRunId: 'run-9',
  refreshModelSettings: true,
  participantAgentIds: ['agent-1', 'agent-2'],
};

describe('taskFormReducer', () => {
  it('initializes clean defaults without a saved request', () => {
    const state = initialTaskFormState(null);
    expect(state).toMatchObject({
      error: '',
      notice: '',
      pending: false,
      content: '',
      agentId: '',
      continueOpen: false,
      fromLatest: false,
      fromRunId: '',
      refreshRoutes: false,
      refreshModelSettings: false,
      addTurns: 0,
      addModelRequests: 0,
      retryAvailable: false,
      participantIds: null,
    });
  });

  it('restores continuation fields and retry flag from a saved request', () => {
    const state = initialTaskFormState(savedContinue);
    expect(state).toMatchObject({
      error: 'A previous action is awaiting confirmation.',
      content: savedContinue.content,
      agentId: savedContinue.agentId,
      continueOpen: true,
      fromRunId: 'run-9',
      refreshRoutes: true,
      refreshModelSettings: true,
      addTurns: 2,
      addModelRequests: 5,
      retryAvailable: true,
      participantIds: ['agent-1', 'agent-2'],
    });
  });

  it('updates fields via set_field and clears feedback on submit_start', () => {
    const dirty = taskFormReducer(initialTaskFormState(null), {
      type: 'set_field',
      patch: {
        content: 'Follow up',
        error: 'old error',
        notice: 'old notice',
      },
    });
    const started = taskFormReducer(dirty, { type: 'submit_start' });
    expect(started.pending).toBe(true);
    expect(started.error).toBe('');
    expect(started.notice).toBe('');
    expect(started.content).toBe('Follow up');
  });

  it('resets continuation inputs and retry state on submit_success', () => {
    const pending = taskFormReducer(initialTaskFormState(savedContinue), {
      type: 'submit_start',
    });
    const done = taskFormReducer(pending, {
      type: 'submit_success',
      notice: 'Continuation requested.',
    });
    expect(done).toMatchObject({
      pending: false,
      error: '',
      notice: 'Continuation requested.',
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
      agentId: 'agent-2',
    });
  });

  it('preserves draft inputs on submit_error and toggles retryAvailable', () => {
    const base = initialTaskFormState(savedContinue);
    const uncertain = taskFormReducer(
      taskFormReducer(base, { type: 'submit_start' }),
      {
        type: 'submit_error',
        error: 'Network timeout',
        uncertain: true,
      },
    );
    expect(uncertain.pending).toBe(false);
    expect(uncertain.error).toBe('Network timeout');
    expect(uncertain.retryAvailable).toBe(true);
    expect(uncertain.content).toBe(savedContinue.content);

    const definitive = taskFormReducer(uncertain, {
      type: 'submit_error',
      error: 'Revision conflict',
      uncertain: false,
    });
    expect(definitive.retryAvailable).toBe(false);
    expect(definitive.content).toBe(savedContinue.content);
  });
});
