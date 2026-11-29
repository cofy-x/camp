import { afterEach, expect, it, vi } from 'vitest';
import type { DesktopLayout } from '@cofy-x/camp-platinum';
import { desktopApi } from './api';
import { workspaceApi } from '../features/workspace/api';
import { teamApi } from '../team/api';

afterEach(() => vi.unstubAllGlobals());

function captureRequests() {
  const calls: { path: RequestInfo | URL; init: RequestInit }[] = [];
  vi.stubGlobal('fetch', (path: RequestInfo | URL, init: RequestInit) => {
    calls.push({ path, init });
    return Promise.resolve(Response.json({ ok: true }));
  });
  return calls;
}

it('distinguishes a JSON deletion, an empty object and a bodyless deletion', async () => {
  const calls = captureRequests();
  await teamApi.deleteDraft('conversation', 'a/b', 7);
  await teamApi.logout();
  await teamApi.revokeInvite('a/b');
  expect(
    calls.map(({ path, init }) => [
      path,
      init.method,
      new Headers(init.headers).get('content-type'),
      init.body,
    ]),
  ).toEqual([
    [
      '/api/me/drafts/conversation',
      'DELETE',
      'application/json',
      '{"key":"a/b","revision":7}',
    ],
    ['/api/auth/logout', 'POST', 'application/json', '{}'],
    ['/api/team/invites/a%2Fb', 'DELETE', null, undefined],
  ]);
});

it('leaves the upload boundary to the browser and forwards its signal and file', async () => {
  const calls = captureRequests();
  const signal = new AbortController().signal;
  const file = new File(['original'], 'note.txt');
  await workspaceApi.upload('room/one', 'original-request', file, signal);
  const [{ path, init }] = calls;
  expect(path).toBe('/api/rooms/room%2Fone/uploads');
  expect(init.signal).toBe(signal);
  expect(new Headers(init.headers).has('content-type')).toBe(false);
  expect(init.body).toBeInstanceOf(FormData);
  const form = init.body as FormData;
  expect(form.get('requestId')).toBe('original-request');
  expect(form.get('file')).toBe(file);
});

it('measures keepalive against the serialized UTF-8 layout and still sends larger layouts', async () => {
  const calls = captureRequests();
  vi.stubGlobal('localStorage', { getItem: () => 'browser', setItem: vi.fn() });
  const layout: DesktopLayout = {
    version: 1,
    windows: [],
    activeWindowId: null,
    icons: {},
  };
  const empty = JSON.stringify({
    clientId: 'browser',
    layout: { ...layout, activeWindowId: '' },
  });
  const remaining = 60_000 - new TextEncoder().encode(empty).byteLength;
  const exact =
    '猫'.repeat(Math.floor(remaining / 3)) + 'a'.repeat(remaining % 3);
  for (const activeWindowId of [exact, exact + 'a']) {
    await desktopApi.layout({ ...layout, activeWindowId });
  }
  expect(
    calls.map(({ init }) => [
      new TextEncoder().encode(init.body as string).byteLength,
      init.keepalive,
    ]),
  ).toEqual([
    [60_000, true],
    [60_001, false],
  ]);
});
