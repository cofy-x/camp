import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { DesktopAPI } from '@cofy-x/camp-platinum';
import { describe, expect, it, vi } from 'vitest';
import { TaskDetail } from './TaskDetail';

const state = vi.hoisted(() => ({ controller: {}, item: {} }));

vi.mock('./useTaskController', () => ({
  useTaskController: () => state.controller,
}));
vi.mock('../../shared/reads/useRead', () => ({
  useRead: () => ({ data: { item: state.item } }),
}));
vi.mock('./TaskHistory', () => ({ TaskHistory: () => null }));

const saved = {
  agentName: 'Writer',
  fileCount: 2,
  reviewPath: 'notes.md',
  commit: 'saved-version',
  runId: 'last-run',
};

function render(overrides = {}, owner = {}) {
  state.item = {
    id: 'work',
    roomId: 'room',
    activeTaskId: 'task',
    ...owner,
  };
  state.controller = {
    user: { id: 'owner', role: 'member' },
    task: {
      id: 'task',
      requestedByUserId: 'owner',
      goal: 'Prepare the release notes',
      status: 'needs_attention',
      checkpointCommit: 'draft-version',
      participants: [],
      maxTurns: 2,
      turnsUsed: 1,
      maxModelRequests: 6,
      modelRequestsUsed: 6,
    },
    content: 'Check the saved edits.',
    nextAgents: [],
    recoveryLoaded: true,
    recoveryRun: saved,
    ...overrides,
  };
  return renderToStaticMarkup(
    createElement(TaskDetail, {
      id: 'task',
      desktop: {} as DesktopAPI,
      onClose: vi.fn(),
      onInspect: vi.fn(),
      ownerId: 'work',
      roomId: 'room',
    }),
  );
}

describe('saved files from an interrupted session', () => {
  it('offers review and explicit selection before opening Continue', () => {
    const html = render();
    expect(html).toContain('Writer saved changes to 2 files');
    expect(html).toContain('separate from the task draft');
    expect(html).toContain('Review Saved Files');
    expect(html).toContain('Use Saved Files…');
    expect(html).toContain('Model request allowance exhausted (6/6)');
    expect(html).not.toContain('Starting files');
    expect(render({ recoveryRun: null })).not.toContain('Review Saved Files');
  });

  it('sends deletion-only captures to the run instead of an unrelated file', () => {
    const html = render({ recoveryRun: { ...saved, reviewPath: undefined } });
    expect(html).toContain('Only file deletions were captured.');
    expect(html).toContain('Inspect Deletions');
    expect(html).not.toContain('Review Saved Files');
    expect(html).toContain('Use Saved Files…');
  });

  it('keeps the draft default and identifies a selected or stale attempt', () => {
    const open = { continueOpen: true };
    expect(render(open)).toMatch(/selected=""[^>]*>Task draft/);
    const selected = render({ ...open, fromRunId: saved.runId });
    expect(selected).toContain('Selected as starting files');
    expect(selected).toContain('Checks have not passed');
    expect(selected).toContain('Review Saved Files');
    const stale = render({ ...open, fromRunId: 'earlier-run' });
    expect(stale).toContain('Choose starting files again.');
    expect(stale).toMatch(/<button[^>]+disabled=""[^>]*>Continue work/);
    expect(stale).not.toContain('Review Saved Files');
    expect(render({ ...open, fromLatest: true })).not.toContain(
      'Review Saved Files',
    );
  });

  it('keeps owner, schedule and uncertain request restrictions', () => {
    const viewer = render({ user: { id: 'other', role: 'member' } });
    expect(viewer).not.toContain('Review Saved Files');
    expect(viewer).not.toContain('Use Saved Files…');
    for (const html of [
      render({}, { schedule: {} }),
      render({}, { activeTaskId: 'another-task' }),
      render({ retryAvailable: true }),
    ]) {
      expect(html).toContain('Review Saved Files');
      expect(html).not.toContain('Use Saved Files…');
    }
  });
});
