import { describe, expect, it } from 'vitest';
import {
  canonicalJSON,
  matchesCreationDraft,
  recordingInput,
} from './creationDraft';
import { initialWorkBudget, workParticipants } from './workSettings';

describe('Work participants', () => {
  const proposal = {
    participantAgentIds: ['writer', 'reviewer'],
    firstAgentId: 'reviewer',
  };

  it('keeps the proposed first Agent even when listed second', () => {
    expect(workParticipants({}, proposal)).toEqual({
      participants: ['writer', 'reviewer'],
      first: 'reviewer',
    });
  });

  it('keeps explicit choices until the owner edits them', () => {
    expect(
      workParticipants({ participantAgentIds: ['offline'] }, proposal),
    ).toEqual({ participants: ['offline'], first: 'offline' });
    expect(workParticipants({ participantAgentIds: [] }, proposal)).toEqual({
      participants: [],
      first: '',
    });
  });
});

describe('creation draft cleanup', () => {
  const original = {
    goal: 'Prepare the proposal',
    budget: { maxTasks: 4, maxActions: 8 },
    participantAgentIds: ['writer', 'reviewer'],
  };
  const snapshot = JSON.stringify(original);

  it('recognizes the submitted private draft after JSON storage reorders keys', () => {
    expect(
      matchesCreationDraft(
        {
          participantAgentIds: ['writer', 'reviewer'],
          budget: { maxActions: 8, maxTasks: 4 },
          goal: 'Prepare the proposal',
        },
        snapshot,
      ),
    ).toBe(true);
  });

  it('produces identical canonical JSON for nested objects with reordered keys', () => {
    const first = {
      roomId: 'room-1',
      enabled: true,
      budget: { maxTasks: 4, maxModelRequests: 20, maxActions: 8 },
      githubDelivery: { mode: 'pr', baseBranch: 'main', connectionId: 'gh-1' },
    };
    const reordered = {
      githubDelivery: { connectionId: 'gh-1', baseBranch: 'main', mode: 'pr' },
      enabled: true,
      budget: { maxActions: 8, maxModelRequests: 20, maxTasks: 4 },
      roomId: 'room-1',
    };
    expect(canonicalJSON(first)).toBe(canonicalJSON(reordered));
    expect(canonicalJSON(first)).not.toBe(
      canonicalJSON({ ...reordered, enabled: false }),
    );
  });

  it('preserves a newer draft even when its goal has not changed', () => {
    expect(
      matchesCreationDraft(
        { ...original, budget: { maxTasks: 5, maxActions: 8 } },
        snapshot,
      ),
    ).toBe(false);
    expect(
      matchesCreationDraft(
        { ...original, participantAgentIds: ['reviewer', 'writer'] },
        snapshot,
      ),
    ).toBe(false);
  });

  it('preserves a different goal or an unidentifiable legacy draft', () => {
    expect(
      matchesCreationDraft(
        { ...original, goal: 'Prepare a different proposal' },
        snapshot,
      ),
    ).toBe(false);
    expect(matchesCreationDraft(original)).toBe(false);
    expect(matchesCreationDraft(original, 'invalid JSON')).toBe(false);
  });
});

describe('recording a goal', () => {
  it('keeps the reviewed context without granting hidden execution or delivery settings', () => {
    const context = {
      goal: 'Prepare a release note',
      dueAt: '2027-01-29',
      evidenceIds: ['review'],
      completionCriteria: 'The reviewer signs off.',
    };
    const input = recordingInput({
      ...context,
      completionMode: 'automatic',
      projectRevision: 3,
      firstAgentId: 'writer',
      participantAgentIds: ['writer'],
      budget: initialWorkBudget,
      expiresAt: '2027-02-01T00:00:00Z',
      githubDelivery: {
        connectionId: 'release',
        connectionRevision: 1,
        baseBranch: 'main',
        mode: 'release',
        tag: 'v1',
      },
      policyId: 'auto',
      policyRevision: 1,
      follow: true,
      start: true,
    });
    expect(input).toEqual({ ...context, start: false });
  });

  it('keeps the explicit link to the message the user started from', () => {
    const values = { goal: 'Read responses', follow: true };
    expect(recordingInput(values, 'thread-root')).toMatchObject({
      ...values,
      messageId: 'thread-root',
      start: false,
    });
  });
});
