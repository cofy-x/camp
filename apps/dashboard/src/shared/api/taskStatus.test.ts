import { describe, expect, it } from 'vitest';
import {
  taskAcceptsFollowedContext,
  taskFinished,
  taskStatusLabel,
  type TaskStatus,
} from './taskStatus';

describe('collaboration status', () => {
  it('stops following context while cancellation still awaits a result', () => {
    const states = {
      queued: [false, true],
      running: [false, true],
      waiting_for_person: [false, true],
      needs_attention: [false, true],
      publishing: [false, true],
      cancelling: [false, false],
      completed: [true, false],
      cancelled: [true, false],
      interrupted: [true, false],
    } satisfies Record<
      TaskStatus,
      [finished: boolean, followsContext: boolean]
    >;
    for (const status of Object.keys(states) as TaskStatus[])
      expect([
        taskFinished(status),
        taskAcceptsFollowedContext(status),
      ]).toEqual(states[status]);
  });
  it('lets historical records supply their own fallback for unknown values', () => {
    expect(taskStatusLabel('cancelling')).toBe('Stopping');
    expect(taskStatusLabel('completed')).toBe('Work completed');
    expect(taskStatusLabel('future_status')).toBeUndefined();
    expect(taskStatusLabel('constructor')).toBeUndefined();
  });
});
