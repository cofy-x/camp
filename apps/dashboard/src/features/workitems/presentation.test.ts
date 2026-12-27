import { describe, expect, it } from 'vitest';
import type { TaskSummary } from '../collaboration/api';
import {
  canReplaceWorkSnapshot,
  currentTaskRecovery,
  workItemExecutionError,
  workItemOverviewFallback,
  workItemQuestion,
  workItemRecovery,
  workItemStatus,
} from './presentation';

type PresentedWork = Parameters<typeof workItemStatus>[0];

const ready: PresentedWork = {
  currentDecision: null,
  status: 'open',
  execution: {
    taskId: 'latest-task',
    status: 'completed',
    revision: 4,
    summary: 'The weekly plan is ready.',
    error: '',
    currentAgentName: 'Writer',
    activeRunId: '',
    updatedAt: '2026-11-05T09:00:00Z',
  },
  result: {
    taskId: 'latest-task',
    summary: 'The weekly plan is ready.',
    resourceId: 'room-files',
    commit: 'saved-version',
    published: false,
    files: [{ path: 'weekly-plan.md', status: 'added' }],
  },
};

describe('saved files after interruption', () => {
  const item = {
    id: 'work',
    roomId: 'room',
    activeTaskId: 'latest-task',
    execution: {
      ...ready.execution!,
      status: 'needs_attention',
      checkpoint: {
        runId: 'last',
        commit: 'input',
        runStatus: 'interrupted',
        acceptedAt: '',
        editCalls: 1,
        commandCalls: 0,
      },
    },
  };
  const summary: TaskSummary = {
    task: {
      id: 'latest-task',
      workItemId: 'work',
      roomId: 'room',
      revision: 4,
      resourceId: 'room-files',
      turnsUsed: 1,
      maxTurns: 3,
      modelRequestsUsed: 1,
      maxModelRequests: 1,
      status: 'needs_attention',
      activeRunId: '',
    } as TaskSummary['task'],
    recoveryRun: {
      runId: 'last',
      commit: 'capture',
      fileCount: 1,
      agentName: 'Writer',
    },
  };
  it('offers exactly the captured version on the selected execution', () => {
    expect(currentTaskRecovery(item, summary)?.exhausted).toBe(true);
    expect(currentTaskRecovery(item, summary)?.files).toEqual({
      ...summary.recoveryRun,
      resourceId: 'room-files',
    });
    expect(
      currentTaskRecovery(item, { task: summary.task })?.files,
    ).toBeUndefined();
    expect(
      currentTaskRecovery(item, {
        ...summary,
        recoveryRun: { ...summary.recoveryRun!, runId: 'stale' },
      })?.files,
    ).toBeUndefined();
  });
  it.each([
    { revision: 5 },
    { roomId: 'other' },
    { workItemId: 'other' },
    { id: 'previous-task' },
    { activeRunId: 'next' },
  ])('hides a mismatched or active task %o', (patch) => {
    expect(
      currentTaskRecovery(item, {
        ...summary,
        task: { ...summary.task, ...patch },
      }),
    ).toBeUndefined();
  });
});

describe('work result status', () => {
  it.each<{
    name: string;
    changes: Partial<PresentedWork>;
    expected: string;
  }>([
    {
      name: 'completed latest team draft',
      changes: {},
      expected: 'Result ready',
    },
    {
      name: 'published result is available without completing the matter',
      changes: { result: { ...ready.result!, published: true } },
      expected: 'Result ready',
    },
    {
      name: 'normal open matter with no work yet',
      changes: { execution: undefined, result: undefined },
      expected: 'Open',
    },
    {
      name: 'completed task without a captured result',
      changes: { result: undefined },
      expected: 'Open',
    },
    {
      name: 'result without the latest execution projection',
      changes: { execution: undefined },
      expected: 'Open',
    },
    {
      name: 'older result does not describe the latest task',
      changes: { result: { ...ready.result!, taskId: 'earlier-task' } },
      expected: 'Open',
    },
    {
      name: 'missing task identity cannot establish a matching result',
      changes: {
        execution: { ...ready.execution!, taskId: '' },
        result: { ...ready.result!, taskId: '' },
      },
      expected: 'Open',
    },
    {
      name: 'active task remains active even with a completed projection',
      changes: { activeTaskId: 'latest-task' },
      expected: 'Open',
    },
    {
      name: 'current work supersedes an older completed result',
      changes: {
        status: 'running',
        activeTaskId: 'current-task',
        execution: {
          ...ready.execution!,
          taskId: 'current-task',
          status: 'running',
        },
      },
      expected: 'Working',
    },
    ...[
      ['queued', 'Paused'],
      ['publishing', 'Paused'],
      ['running', 'Pausing'],
    ].map(([status, expected]) => ({
      name: `dispatch hold while ${status}`,
      changes: {
        dispatchPaused: true,
        status: 'running',
        activeTaskId: 'latest-task',
        execution: { ...ready.execution!, status },
      },
      expected,
    })),
    ...[
      ['queued', 'Queued'],
      ['needs_attention', 'Needs attention'],
      ['waiting_for_person', 'Waiting'],
      ['interrupted', 'Interrupted'],
      ['publishing', 'Saving to Room files'],
      ['cancelling', 'Stopping'],
    ].map(([status, expected]) => ({
      name: `matching current task is ${status} while the matter is running`,
      changes: {
        status: 'running',
        activeTaskId: 'latest-task',
        execution: { ...ready.execution!, status },
      },
      expected,
    })),
    {
      name: 'an unrelated historical failure cannot replace current work',
      changes: {
        status: 'running',
        activeTaskId: 'current-task',
        execution: {
          ...ready.execution!,
          status: 'needs_attention',
          error: 'An earlier attempt failed.',
        },
      },
      expected: 'Working',
    },
    ...['completed', 'cancelled', 'stopping'].map((status) => ({
      name: `${status} matter takes precedence over a paused task`,
      changes: {
        status,
        activeTaskId: 'latest-task',
        execution: { ...ready.execution!, status: 'needs_attention' },
      },
      expected:
        status === 'completed'
          ? 'Completed'
          : status === 'cancelled'
            ? 'Cancelled'
            : 'Stopping',
    })),
    {
      name: 'failed latest work cannot make retained files ready',
      changes: {
        execution: {
          ...ready.execution!,
          status: 'needs_attention',
          error: 'Runner disconnected.',
        },
      },
      expected: 'Open',
    },
    {
      name: 'an execution error remains unresolved',
      changes: {
        execution: { ...ready.execution!, error: 'Result delivery failed.' },
      },
      expected: 'Open',
    },
    {
      name: 'matter question takes precedence over a ready result',
      changes: {
        currentDecision: {
          kind: 'judgment',
          text: 'Should we change the release date?',
        },
      },
      expected: 'Needs your judgment',
    },
    {
      name: 'waiting matter',
      changes: { status: 'waiting' },
      expected: 'Waiting',
    },
    {
      name: 'matter awaiting a person',
      changes: {
        status: 'waiting_for_person',
        currentDecision: { kind: 'judgment', text: 'Approve the plan?' },
      },
      expected: 'Needs your judgment',
    },
    {
      name: 'matter needing attention',
      changes: { status: 'needs_attention' },
      expected: 'Needs attention',
    },
    {
      name: 'stopping matter',
      changes: { status: 'stopping' },
      expected: 'Stopping',
    },
    {
      name: 'completed matter',
      changes: { status: 'completed' },
      expected: 'Completed',
    },
    {
      name: 'cancelled matter',
      changes: { status: 'cancelled' },
      expected: 'Cancelled',
    },
  ])('$name', ({ changes, expected }) => {
    expect(workItemStatus({ ...ready, ...changes })).toBe(expected);
  });
});

describe('current work question', () => {
  const waiting: PresentedWork = {
    ...ready,
    status: 'running',
    activeTaskId: 'latest-task',
    execution: {
      ...ready.execution!,
      status: 'waiting_for_person',
    },
    currentDecision: {
      kind: 'question',
      id: 'q',
      text: 'Which date?',
      options: [],
    },
  };

  it('shows the unanswered question from the matching current task', () => {
    expect(workItemStatus(waiting)).toBe('Needs your answer');
    expect(workItemQuestion(waiting)).toEqual({
      kind: 'question',
      id: 'q',
      text: 'Which date?',
      options: [],
    });
  });

  it('uses the recorded decision ahead of the execution status', () => {
    const item: PresentedWork = {
      ...waiting,
      currentDecision: {
        kind: 'completion',
        text: 'Confirm the saved result.',
      },
    };
    expect(workItemQuestion(item)).toEqual(item.currentDecision);
    expect(workItemStatus(item)).toBe('Needs confirmation');
    expect(workItemQuestion({ ...item, status: 'completed' })).toBeUndefined();
  });

  it('does not revive questions when the current projection reports no decision', () => {
    const item: PresentedWork = {
      ...waiting,
      currentDecision: null,
    };
    expect(workItemQuestion(item)).toBeUndefined();
    expect(workItemStatus(item)).toBe('Waiting');
  });

  it('keeps a newer task decision when a Work receipt has the same Work revision', () => {
    const before = {
      revision: 4,
      execution: { ...waiting.execution!, revision: 10 },
      currentDecision: null,
    };
    const after = {
      ...before,
      execution: { ...waiting.execution!, revision: 11 },
      currentDecision: {
        kind: 'question' as const,
        id: 'q',
        text: 'Which date?',
        options: [],
      },
    };
    expect(canReplaceWorkSnapshot(before, after)).toBe(true);
    expect(canReplaceWorkSnapshot(after, before)).toBe(false);
    expect(canReplaceWorkSnapshot(after, { ...before, revision: 5 })).toBe(
      true,
    );
  });

  it.each<Partial<PresentedWork>>([
    { status: 'completed' },
    { status: 'cancelled' },
    { status: 'stopping' },
  ])('does not show a historical or resolved question: %j', (changes) => {
    expect(workItemQuestion({ ...waiting, ...changes })).toBeUndefined();
  });
});

describe('current execution error', () => {
  const interrupted = {
    ...ready,
    status: 'needs_attention',
    execution: {
      ...ready.execution!,
      status: 'interrupted',
      error: 'Runner disconnected.',
    },
  };

  it('keeps the current paused session error and a terminal error needing attention', () => {
    expect(
      workItemExecutionError({
        ...interrupted,
        status: 'running',
        activeTaskId: 'latest-task',
      }),
    ).toBe(interrupted.execution.error);
    expect(workItemExecutionError(interrupted)).toBe(
      interrupted.execution.error,
    );
  });

  it.each<Partial<PresentedWork>>([
    { status: 'open' },
    { status: 'completed' },
    { status: 'cancelled' },
    { status: 'stopping', activeTaskId: 'latest-task' },
    {
      currentDecision: { kind: 'judgment', text: 'Is another session needed?' },
    },
    { status: 'running', activeTaskId: 'newer-task' },
  ])('keeps historical errors out of the current overview: %j', (change) => {
    expect(workItemExecutionError({ ...interrupted, ...change })).toBe('');
  });
});

describe('current Work recovery', () => {
  const blocked = {
    ...ready,
    status: 'needs_attention',
    workRecovery: {
      kind: 'increase_allowance' as const,
      message: 'This Work reached its assessment allowance.',
    },
  };

  it('uses the matching recovery only while it owns the next step', () => {
    expect(workItemRecovery(blocked)).toEqual(blocked.workRecovery);
    expect(
      workItemRecovery({ ...blocked, status: 'completed' }),
    ).toBeUndefined();
    expect(
      workItemRecovery({
        ...blocked,
        currentDecision: { kind: 'judgment', text: 'Which customer?' },
      }),
    ).toBeUndefined();
    expect(
      workItemRecovery({
        ...blocked,
        activeTaskId: 'latest-task',
        execution: {
          ...ready.execution!,
          status: 'waiting_for_person',
        },
        currentDecision: {
          kind: 'question',
          id: 'q',
          text: 'Which customer?',
          options: [],
        },
      }),
    ).toBeUndefined();
    expect(
      workItemRecovery({
        ...blocked,
        githubDelivery: {
          id: 'delivery',
          revision: 1,
          repository: 'example/notes',
          spec: {
            connectionId: 'source',
            connectionRevision: 1,
            baseBranch: 'main',
            mode: 'pr',
          },
          stage: 'checks',
          status: 'blocked',
        },
      }),
    ).toBeUndefined();
  });
});

describe('empty work overview', () => {
  const closed: Parameters<typeof workItemOverviewFallback>[0] = {
    currentDecision: null,
    status: 'completed',
    decisions: [
      {
        seq: 5,
        id: 'completion',
        kind: 'complete',
        reason: 'Confirmed the matter is complete.',
        reasonSource: 'system',
        actorKind: 'user',
        actorId: 'owner',
        evidenceIds: [],
        createdAt: '2026-11-05T08:51:40Z',
      },
    ],
  };

  it('uses the actual completion time without presenting a system note as a result', () => {
    expect(workItemOverviewFallback(closed, true)).toEqual({
      label: 'Marked complete',
      createdAt: closed.decisions[0].createdAt,
      note: undefined,
    });
  });

  it('retains the exact human comment from the latest matching record', () => {
    const latest = {
      ...closed.decisions[0],
      seq: 8,
      reasonSource: 'user' as const,
      reason: 'The owner checked the customer’s confirmation.\nReady to share.',
      createdAt: '2026-11-05T09:00:00Z',
    };
    expect(
      workItemOverviewFallback(
        { ...closed, decisions: [latest, ...closed.decisions] },
        true,
      ),
    ).toEqual({
      label: 'Marked complete',
      createdAt: latest.createdAt,
      note: latest.reason,
    });
  });

  it.each(['stop', 'cancel'])(
    'uses a recorded %s for an empty cancelled matter',
    (kind) => {
      expect(
        workItemOverviewFallback(
          {
            ...closed,
            status: 'cancelled',
            decisions: [{ ...closed.decisions[0], kind }],
          },
          true,
        ),
      ).toMatchObject({
        label: 'Stop recorded',
        createdAt: closed.decisions[0].createdAt,
      });
    },
  );

  it('does not invent a timestamp when the bounded records omit the closure', () => {
    expect(
      workItemOverviewFallback({ ...closed, decisions: [] }, true),
    ).toEqual({
      label: 'No result to show.',
    });
  });

  it('treats an empty result projection as empty without inferring no work occurred', () => {
    expect(
      workItemOverviewFallback(
        { ...closed, result: { ...ready.result!, commit: '', summary: '' } },
        true,
      )?.label,
    ).toBe('Marked complete');
  });

  it('shows the recorded closure when only an earlier error remains', () => {
    const execution = {
      ...ready.execution!,
      summary: '',
      error: 'Runner disconnected.',
    };
    expect(
      workItemOverviewFallback({ ...closed, execution }, true)?.label,
    ).toBe('Marked complete');
  });

  it.each<Partial<typeof closed>>([
    { execution: ready.execution },
    { waitCondition: 'Waiting for confirmed delivery receipts.' },
    { result: { ...ready.result!, summary: '' } },
    { result: { ...ready.result!, commit: '' } },
    { activeTaskId: 'current-task', result: ready.result },
    { status: 'stopping' },
  ])(
    'does not add a fallback beside current content or unfinished work: %j',
    (change) => {
      expect(
        workItemOverviewFallback({ ...closed, ...change }, true),
      ).toBeNull();
    },
  );

  it('keeps editable open work clear while giving empty read-only work a quiet fact', () => {
    const open = { ...closed, status: 'open', decisions: [] };
    expect(workItemOverviewFallback(open, true)).toBeNull();
    expect(workItemOverviewFallback(open, false)).toEqual({
      label: 'No result yet.',
    });
  });

  it('does not count earlier files and duplicate hidden progress as visible read-only content', () => {
    expect(
      workItemOverviewFallback(
        {
          ...closed,
          status: 'running',
          activeTaskId: 'current-task',
          execution: ready.execution,
          result: ready.result,
        },
        false,
      ),
    ).toEqual({ label: 'No result yet.' });
  });
});
