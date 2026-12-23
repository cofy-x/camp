import { afterEach, describe, expect, it, vi } from 'vitest';
import { workItemsApi } from './api';
import {
  confirmedWorkAction,
  isPending,
  submitRetainedWorkRequest,
} from './workRequestRecovery';
import {
  workActionDraftPreview,
  workManagementForIntent,
} from './workActionDraft';

afterEach(() => vi.restoreAllMocks());

describe('retained Work requests', () => {
  it('replays the exact creation without adding automatic completion', async () => {
    const request = {
      kind: 'create' as const,
      roomId: 'room',
      body: { requestId: 'original', goal: 'Save the original plan' },
    };
    const create = vi
      .spyOn(workItemsApi, 'create')
      .mockResolvedValue({ item: {} as never });
    expect(isPending(request)).toBe(true);
    await submitRetainedWorkRequest(request);
    expect(create).toHaveBeenCalledWith('room', request.body);
    expect(create.mock.calls[0][1]).not.toHaveProperty('completionMode');
  });

  it('keeps the original action, request ID, revision and authored comment', async () => {
    const request = {
      kind: 'action' as const,
      action: 'complete' as const,
      itemId: 'matter',
      body: {
        requestId: 'lost-reply',
        revision: 7,
        comment: 'The customer confirmed it.',
      },
    };
    const act = vi
      .spyOn(workItemsApi, 'act')
      .mockResolvedValue({ item: {} as never });
    expect(isPending(request)).toBe(true);
    await submitRetainedWorkRequest(request);
    expect(act).toHaveBeenCalledWith('matter', 'complete', request.body);
    expect(confirmedWorkAction(request)).toBe('complete');
  });

  it('previews the completion note when an earlier private answer is still saved', () => {
    const saved = {
      revision: 3,
      intent: 'complete' as const,
      comment: 'I checked the appendix.',
      content: 'Previous answer',
    };
    expect(workActionDraftPreview(saved)).toBe(saved.comment);
    expect(workActionDraftPreview({ ...saved, comment: '' })).toBe('');
  });

  it('maps active decisions to their management sections', () => {
    expect(workManagementForIntent('completion')).toBe('completion');
    expect(workManagementForIntent('wait')).toBe('reminder');
  });
});
