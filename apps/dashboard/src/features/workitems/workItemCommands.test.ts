import { describe, expect, it, vi } from 'vitest';
import type { WorkItem } from './api';
import { initialWorkBudget } from './workSettings';
import {
  canScheduleAI,
  isTrackingWork,
  workItemCommands,
} from './workItemCommands';
import { workItemStatus } from './presentation';

const recorded: WorkItem = {
  seq: 1,
  id: 'notes',
  ownerUserId: 'owner',
  roomId: 'general',
  revision: 1,
  status: 'open',
  goal: 'Prepare the agenda',
  completionMode: 'human',
  completionCriteria: '',
  currentDecision: null,
  expiresAt: '',
  createdAt: '',
  updatedAt: '',
  usage: {
    tasks: 0,
    evaluations: 0,
    actions: 0,
    followUps: 0,
    modelRequests: 0,
    reservedModelRequests: 0,
  },
  budget: initialWorkBudget,
  watches: [],
  actions: [],
  tasks: [],
  timers: [],
  decisions: [],
  evidence: [],
};

function actions(changes: Partial<WorkItem>, userId = 'owner') {
  const item = { ...recorded, ...changes };
  const manage = vi.fn();
  const commands = workItemCommands({
    item,
    manage,
    user: { id: userId, role: 'member' },
    policies: [],
    contextReady: true,
    view: 'overview',
    openRecords: vi.fn(),
    openActivity: vi.fn(),
    openRecoveryView: (open) => open(),
    onOpenTask: vi.fn(),
    onReviewRule: vi.fn(),
    refresh: vi.fn(),
  });
  return { item, manage, ...commands, menu: commands.menuItems() };
}

describe('Work actions', () => {
  it('offers AI scheduling to the owner of open, independent Work only', () => {
    expect(canScheduleAI(recorded, 'owner')).toBe(true);
    expect(canScheduleAI(recorded, 'reader')).toBe(false);
    for (const change of [
      { policyId: 'rule' },
      { activeTaskId: 'active' },
      { status: 'waiting' },
      { watches: [{ sourceId: 'room', threadKey: 'thread', enabled: true }] },
      {
        workRecovery: { kind: 'review_activity' as const, message: 'Review.' },
      },
    ])
      expect(canScheduleAI({ ...recorded, ...change }, 'owner')).toBe(false);
  });

  it('keeps the right to stop while a schedule owns future starts', () => {
    const schedule: NonNullable<WorkItem['schedule']> = {
      repeat: 'daily',
      timeZone: 'UTC',
      resumeAt: '2027-01-01T09:00:00Z',
      agentId: 'a',
      agentName: 'Reader',
      access: 'read',
      runnerName: 'Desk',
      model: 'model',
      runs: 2,
      requestsPerRun: 8,
      maxTurns: 3,
      started: 0,
      skipped: 0,
      expiresAt: '2027-01-15T00:00:00Z',
      dates: [],
    };
    const { item, menu } = actions({ schedule, status: 'waiting' });
    expect(isTrackingWork(item)).toBe(false);
    expect(workItemStatus(item)).toBe('Scheduled');
    expect(
      workItemStatus({
        ...item,
        schedule: { ...schedule, access: 'write', waitingForFiles: true },
      }),
    ).toBe('Waiting for files');
    expect(
      workItemStatus({ ...item, schedule: { ...schedule, paused: true } }),
    ).toBe('Schedule paused');
    expect(workItemStatus({ ...item, status: 'needs_attention' })).toBe(
      'Needs attention',
    );
    expect(
      workItemStatus({
        ...item,
        currentDecision: { kind: 'judgment', text: 'Which list?' },
      }),
    ).toBe('Needs your judgment');
    const labels = menu.map((entry) => entry.label);
    expect(labels).toContain('Stop work…');
    expect(labels).not.toContain('Set reminder…');
    expect(labels).not.toContain('Work settings');
    expect(labels).not.toContain('Mark done…');
  });

  it('keeps tracking controls on the item and shows only linked conversations', () => {
    const { item, menu } = actions({
      watches: [{ sourceId: 'room', threadKey: 'thread', enabled: false }],
    });
    expect(isTrackingWork(item)).toBe(true);
    const labels = menu.map((entry) => entry.label);
    expect(labels).toContain('Set reminder…');
    expect(labels).not.toContain('Add context…');
    expect(labels).not.toContain('Mark done…');
    expect(labels).not.toContain('Linked conversations…');
    const linked = actions({
      watches: [{ sourceId: 'room', threadKey: 'thread', enabled: true }],
    });
    linked.menu
      .find((entry) => entry.label === 'Linked conversations…')
      ?.action?.();
    expect(linked.manage).toHaveBeenCalledWith('following');
  });

  it('keeps Stop available during execution and removes incompatible changes', () => {
    const { item, menu, manage } = actions({
      activeTaskId: 'task',
      status: 'running',
    });
    expect(isTrackingWork(item)).toBe(false);
    expect(menu.map((entry) => entry.label)).not.toContain('Set reminder…');
    const settings = menu.find((entry) => entry.label === 'Work settings');
    expect(settings?.children?.map((entry) => entry.label)).toEqual([
      'Allowance and access…',
    ]);
    menu.find((entry) => entry.label === 'Stop work…')?.action?.();
    expect(manage).toHaveBeenCalledWith('stop');
  });

  it('keeps authorization recovery accessible while an item needs attention', () => {
    const { item, recoveryControl, manage } = actions({
      status: 'needs_attention',
      workRecovery: {
        kind: 'renew_authorization',
        message: 'Review the expiry.',
      },
    });
    expect(isTrackingWork(item)).toBe(false);
    recoveryControl?.open();
    expect(manage).toHaveBeenCalledWith('allowance');
  });

  it('requires renewal before reviewing a paused session, even at its request limit', () => {
    const paused: Partial<WorkItem> = {
      status: 'running',
      activeTaskId: 'session',
      execution: {
        taskId: 'session',
        status: 'needs_attention',
        activeRunId: '',
        currentAgentName: 'Auditor',
        error: 'Check the last command.',
        revision: 2,
        summary: '',
        updatedAt: '',
      },
      workRecovery: {
        kind: 'renew_authorization',
        taskId: 'session',
        message: 'Authorization expired.',
      },
    };
    const expired = actions({
      ...paused,
      usage: {
        ...recorded.usage,
        modelRequests: recorded.budget.maxModelRequests,
      },
    });
    expect(expired.recoveryMessage).toBe('Authorization expired.');
    expect(expired.recoveryControl?.label).toBe('Review authorization…');
    expired.recoveryControl?.open();
    expect(expired.manage).toHaveBeenCalledWith('allowance');
    expect(expired.menu.map((entry) => entry.label)).toContain('Stop work…');
    expect(actions(paused, 'reader').recoveryControl).toBeUndefined();
    const renewed = actions({ ...paused, workRecovery: undefined });
    expect(renewed.recoveryMessage).toBe('Check the last command.');
    expect(renewed.recoveryControl?.label).toBe('Review and continue…');
  });

  it.each(['daily_limit', 'review_rule', 'reminder'] as const)(
    'lets the owner resolve a manual %s without starting AI',
    (kind) => {
      const changes: Partial<WorkItem> = {
        status: 'needs_attention',
        workRecovery: { kind, message: 'Follow up.' },
      };
      const { recoveryControl, menu, manage } = actions(changes);
      expect(recoveryControl?.label).toBe('Mark done…');
      recoveryControl?.open();
      expect(manage).toHaveBeenCalledWith('complete');
      const labels = menu.map((entry) => entry.label);
      expect(labels).not.toContain('Mark done…');
      expect(labels).toContain('Start work…');
      expect(actions(changes, 'reader').recoveryControl?.target).not.toBe(
        'complete',
      );
    },
  );

  it('keeps rule review primary for delegated Work', () => {
    const { recoveryControl } = actions({
      status: 'needs_attention',
      policyId: 'rule',
      workRecovery: { kind: 'daily_limit', message: 'Limit reached.' },
    });
    expect(recoveryControl?.label).toBe('Review rule…');
  });

  it('offers no changes to a reader or for completed work', () => {
    for (const { menu } of [
      actions({}, 'reader'),
      actions({ status: 'completed' }),
    ]) {
      expect(menu.map((entry) => entry.label)).toEqual(['Records', 'Refresh']);
    }
  });
});
