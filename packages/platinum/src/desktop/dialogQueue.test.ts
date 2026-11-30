import { describe, expect, it, vi } from 'vitest';
import { DialogQueue } from './dialogQueue';
import type { DialogRequest } from './dialogQueue';

describe('desktop dialogs', () => {
  it('cancels only its own active or waiting request and ignores a late confirmation', async () => {
    let shown: DialogRequest | undefined;
    const queue = new DialogQueue((request) => {
      shown = request;
    });
    const active = new AbortController();
    const waiting = new AbortController();
    const first = queue.open({ title: 'First' }, active.signal);
    const cancelled = queue.open({ title: 'Waiting' }, waiting.signal);
    const last = queue.open({ title: 'Last' });
    const stale = shown!;

    waiting.abort();
    expect(await cancelled).toBeNull();
    expect(shown).toBe(stale);
    active.abort();
    expect(await first).toBeNull();
    const choice = { button: 'accept', value: 'answer' };
    stale.resolve(choice);
    expect(shown?.options.title).toBe('Last');
    shown!.resolve(choice);
    expect(await last).toEqual(choice);
    expect(shown).toBeUndefined();
  });

  it('ignores an already cancelled request and releases listeners when the desktop closes', async () => {
    const show = vi.fn<(request?: DialogRequest) => void>();
    const queue = new DialogQueue(show);
    expect(
      await queue.open({ title: 'Cancelled' }, AbortSignal.abort()),
    ).toBeNull();
    expect(show).not.toHaveBeenCalled();
    const owner = new AbortController();
    const remove = vi.spyOn(owner.signal, 'removeEventListener');
    const first = queue.open({ title: 'First' }, owner.signal);
    const next = queue.open({ title: 'Second' }, owner.signal);
    queue.cancelAll();
    expect(await Promise.all([first, next])).toEqual([null, null]);
    expect(remove).toHaveBeenCalledTimes(2);
    expect(show).toHaveBeenCalledTimes(2);
    expect(show).toHaveBeenLastCalledWith(undefined);
  });
});
