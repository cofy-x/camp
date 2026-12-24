import { describe, expect, it, vi } from 'vitest';
import type { WorkItem } from './api';
import { initialWorkBudget } from './workSettings';
import { isTrackingWork, workItemCommands } from './workItemCommands';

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

  it('offers no changes to a reader or for completed work', () => {
    for (const { menu } of [
      actions({}, 'reader'),
      actions({ status: 'completed' }),
    ]) {
      expect(menu.map((entry) => entry.label)).toEqual(['Records', 'Refresh']);
    }
  });
});
