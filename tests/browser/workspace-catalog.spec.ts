import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import {
  createRoom,
  mutate,
  openMessageAction,
  openRoomMore,
  post,
  signIn,
  workspace,
} from './team-helpers';

async function replaceCatalog(page: Page, remainingId: string) {
  await page.route('**/api/rooms', async (route) => {
    const response = await route.fetch();
    const { rooms } = await response.json();
    await route.fulfill({
      response,
      json: {
        rooms: rooms.filter((room: { id: string }) => room.id === remainingId),
      },
    });
  });
  await page.evaluate(() =>
    document.dispatchEvent(new Event('visibilitychange')),
  );
}

test('removing the selected Room never opens its message draft under the fallback Room', async ({
  page,
}, info) => {
  await signIn(page);
  const fallback = await createRoom(
    page,
    `Remaining Room ${randomUUID().slice(0, 8)}`,
  );
  const original = await createRoom(
    page,
    `Original Room ${randomUUID().slice(0, 8)}`,
  );
  const content = 'Keep this source and its provenance in the original Room.';
  await post(page, original.name, content);
  const win = workspace(page);
  const message = win.locator('[data-message-id]').filter({ hasText: content });
  const messageId = await message.getAttribute('data-message-id');
  expect(messageId).toBeTruthy();
  await openMessageAction(page, message, 'Remember this…');
  await expect(win.getByLabel('Note', { exact: true })).toHaveValue(content);

  const draftKeys: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (
      url.pathname === '/api/me/drafts/conversation' &&
      request.method() === 'GET'
    )
      draftKeys.push(url.searchParams.get('key') ?? '');
  });
  await replaceCatalog(page, fallback.id);
  await expect(
    win.getByLabel(`Message ${fallback.name}`, { exact: true }),
  ).toBeVisible();
  await openRoomMore(page, 'Team notes…');
  await expect(
    win.getByRole('button', { name: 'New note…', exact: true }),
  ).toBeVisible();
  await expect(win.getByLabel('Note', { exact: true })).toHaveCount(0);
  await expect(win).not.toContainText(content);
  expect(draftKeys).not.toContain(`memory:${fallback.id}:new:${messageId}`);
  await win.screenshot({ path: info.outputPath('fallback-room-notes.png') });
});

test('a late source lookup cannot reselect a Room removed from the catalog', async ({
  page,
}) => {
  await signIn(page);
  const fallback = await createRoom(
    page,
    `Remaining discussion ${randomUUID().slice(0, 8)}`,
  );
  const original = await createRoom(
    page,
    `Source discussion ${randomUUID().slice(0, 8)}`,
  );
  const win = workspace(page);
  const content = 'Source for the delayed navigation.';
  await post(page, original.name, content);
  const message = win.locator('[data-message-id]').filter({ hasText: content });
  const messageId = await message.getAttribute('data-message-id');
  const saved = await mutate(page, `/rooms/${original.id}/memories`, {
    requestId: randomUUID(),
    revision: 0,
    content: 'Retain the original source.',
    provenance: { kind: 'message', messageId },
  });
  expect(saved.ok()).toBe(true);
  await openRoomMore(page, 'Team notes…');
  const path = `**/api/rooms/${original.id}/messages/${messageId}`;
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(path, async (route) => {
    const response = await route.fetch();
    await held;
    await route.fulfill({ response });
  });
  try {
    const requested = page.waitForRequest(path);
    await win
      .getByRole('button', { name: 'Original message', exact: true })
      .click();
    await requested;
    await replaceCatalog(page, fallback.id);
    const composer = win.getByLabel(`Message ${fallback.name}`, {
      exact: true,
    });
    await expect(composer).toBeEnabled();
    const returned = page.waitForResponse(path);
    release();
    await (await returned).finished();
    await composer.fill('Continue writing in the remaining Room.');
    await expect(composer).toHaveValue(
      'Continue writing in the remaining Room.',
    );
    await expect(win.locator('[data-message-id].is-source')).toHaveCount(0);
  } finally {
    release();
  }
});
