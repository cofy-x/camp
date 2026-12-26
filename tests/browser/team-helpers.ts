import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readBrowserManifest, writeBrowserManifest } from './browser-fixture';
import type { WorkListPage } from '../../apps/dashboard/src/features/workitems/api';
import type { User } from '../../apps/dashboard/src/team/api';
import {
  expect,
  type Page,
  type BrowserContext,
  type Locator,
} from '@playwright/test';

export const owner = {
  username: 'browser-owner',
  name: 'Browser Owner',
  password: 'A private browser test password',
};

export const workspace = (page: Page) =>
  page.locator('[data-window-id="workspace:main"]');

export const work = (page: Page) =>
  page.locator('[data-window-id="work:main"]');

export async function roomWorkPage(
  page: Page,
  roomId: string,
): Promise<WorkListPage> {
  const query = new URLSearchParams({ scope: 'team', view: 'all', roomId });
  const response = await page.request.get(`/api/work-items?${query}`);
  expect(response.ok()).toBe(true);
  return response.json();
}

export const library = (page: Page) =>
  page.locator('[data-window-id="library:main"]');

export async function openMessageAction(
  page: Page,
  message: Locator,
  action: string,
) {
  await message
    .getByRole('button', { name: 'More message actions', exact: true })
    .click();
  await page.getByRole('menuitem', { name: action, exact: true }).click();
}

export async function openWorkAction(page: Page, action: string) {
  await work(page)
    .getByRole('button', { name: /^More work(?: list)? actions$/ })
    .click();
  if (
    ['Allowance and access…', 'Completion…', 'Automatic follow-up…'].includes(
      action,
    )
  )
    await page
      .getByRole('menuitem', { name: 'Work settings', exact: true })
      .click();
  await page.getByRole('menuitem', { name: action, exact: true }).click();
}

export async function openLibraryAction(
  page: Page,
  action: string,
  room?: string,
) {
  await expect(
    library(page).getByRole('region', { name: 'Selected file', exact: true }),
  ).toBeVisible();
  await library(page)
    .getByRole('button', { name: 'More Files actions', exact: true })
    .click();
  if (action === 'Request Review…' || action === 'Review history…')
    await page
      .getByRole('menuitem', { name: 'Human approval', exact: true })
      .click();
  await page
    .getByRole('menuitem', { name: room ? action + '…' : action, exact: true })
    .click();
  if (room) {
    const dialog = page.getByRole('dialog');
    await dialog
      .getByRole('combobox', { name: 'Room', exact: true })
      .selectOption({ label: room });
    if (action === 'Add to Message')
      await dialog
        .getByRole('button', { name: 'Add to Message', exact: true })
        .click();
  }
}

export const settings = (page: Page) =>
  page.locator('[data-window-id="settings:main"]');

export const inbox = (page: Page) =>
  page.locator('[data-window-id="inbox:main"]');

export const inboxToggle = (page: Page) =>
  page
    .getByRole('navigation', { name: 'Camp', exact: true })
    .getByRole('button', { name: 'Inbox', exact: true });

export async function openInboxActivity(page: Page) {
  await openApp(page, 'Inbox');
  const panel = inbox(page);
  await panel.getByRole('tab', { name: /^Activity(?: \(\d+\))?$/ }).click();
  return panel;
}

let ownerCookies: Awaited<ReturnType<BrowserContext['cookies']>> = [];

export const campDesktop = (page: Page) =>
  page.getByRole('main', { name: 'Camp desktop' });

export async function signIn(page: Page, start: 'work' | 'desktop' = 'work') {
  async function enter() {
    await expect(page.getByRole('menubar')).toBeVisible();
    if (start === 'desktop') {
      if (!(await campDesktop(page).isVisible()))
        await openApp(page, 'Show Desktop');
      await expect(campDesktop(page)).toBeVisible();
    } else {
      await openApp(page, 'Work');
      await expect(work(page)).toBeVisible();
    }
  }

  const { url, manifest } = await readBrowserManifest();
  // Browser projects share the runner's temporary server. Reuse its already
  // authenticated owner session instead of consuming the real sign-in limiter
  // for every browser. The private manifest is deleted when that server stops.
  if (!ownerCookies.length && manifest.ownerCookies)
    ownerCookies = manifest.ownerCookies;
  if (ownerCookies.length) {
    await page.context().addCookies(ownerCookies);
    await page.goto('/');
    await enter();
    return;
  }
  await page.goto('/');
  const status = await (await page.request.get('/api/auth/status')).json();
  if (status.setupRequired) {
    const token = (
      await readFile(join(manifest.dataDir, 'team-setup.token'), 'utf8')
    ).trim();
    await page
      .getByLabel('Team name', { exact: true })
      .fill('Camp browser team');
    await page.getByLabel(/^Setup token/).fill(token);
    await page.getByLabel('Your name', { exact: true }).fill(owner.name);
  }
  await page.getByLabel('Username', { exact: true }).fill(owner.username);
  await page.getByLabel(/^Password/).fill(owner.password);
  await page
    .getByRole('button', {
      name: status.setupRequired ? 'Create Team' : 'Sign In',
      exact: true,
    })
    .click();
  await enter();
  ownerCookies = await page.context().cookies();
  await writeBrowserManifest(url, { ...manifest, ownerCookies });
}

export async function mockMemberRole(page: Page) {
  const { user } = await (await page.request.get('/api/auth/status')).json();
  await page.route('**/api/auth/status', async (route) => {
    const response = await route.fetch();
    const status = await response.json();
    return route.fulfill({
      response,
      json: { ...status, user: { ...status.user, role: 'member' } },
    });
  });
  await page.route('**/api/team/members', async (route) => {
    const response = await route.fetch();
    const result: { members: User[] } = await response.json();
    return route.fulfill({
      response,
      json: {
        members: result.members.map((member) =>
          member.id === user.id ? { ...member, role: 'member' } : member,
        ),
      },
    });
  });
  return user as User;
}

export async function openApp(page: Page, name: string) {
  if (name === 'Agents' || name === 'Runners') {
    await openApp(page, 'Settings');
    const panel = settings(page);
    await expect(panel.getByRole('main')).toBeVisible();
    const chooser = panel.getByLabel('Control panel', { exact: true });
    if (await chooser.isVisible())
      await chooser.selectOption(name.toLowerCase());
    else
      await panel
        .getByRole('navigation', { name: 'Settings sections' })
        .getByRole('button', { name: name + '…', exact: true })
        .click();
    return;
  }
  await page
    .getByRole('menubar')
    .getByRole('menuitem', {
      name: name === 'Show Desktop' ? 'Window' : 'Desktop',
      exact: true,
    })
    .click();
  await page
    .getByRole('menu')
    .getByRole('menuitem', { name, exact: true })
    .click();
}

export async function openAccountSettings(page: Page) {
  await openApp(page, 'Settings');
  await expect(settings(page).getByRole('main')).toBeVisible();
  const chooser = settings(page).getByLabel('Control panel', {
    exact: true,
  });
  if (await chooser.isVisible()) await chooser.selectOption('account');
  else
    await settings(page)
      .getByRole('navigation', { name: 'Settings sections' })
      .getByRole('button', { name: 'Account', exact: true })
      .click();
}

export async function switchAccount(
  page: Page,
  account: { username: string; password: string },
) {
  await openAccountSettings(page);
  await settings(page)
    .getByRole('button', { name: 'Sign Out', exact: true })
    .click();
  await page.getByLabel('Username', { exact: true }).fill(account.username);
  await page.getByLabel(/^Password/).fill(account.password);
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await expect(page.getByRole('menubar')).toBeVisible();
}

export async function openRoomMore(page: Page, name: string) {
  await workspace(page)
    .getByRole('button', { name: 'Room actions', exact: true })
    .click();
  await page.getByRole('menuitem', { name, exact: true }).click();
}

export async function mutate(
  page: Page,
  path: string,
  data: unknown,
  method = 'POST',
) {
  return page.request.fetch(`/api${path}`, {
    method,
    headers: { Origin: new URL(page.url()).origin },
    data,
  });
}

export async function createRoom(page: Page, name: string) {
  if (
    !(await workspace(page).evaluateAll((nodes) =>
      nodes.some((node) => node.classList.contains('is-active')),
    ))
  )
    await openApp(page, 'Discussion');
  await workspace(page)
    .getByRole('button', { name: 'Room actions', exact: true })
    .click();
  await page.getByRole('menuitem', { name: 'New Room…', exact: true }).click();
  await page
    .getByRole('dialog')
    .getByLabel('Room name', { exact: true })
    .fill(name);
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Create Room', exact: true })
    .click();
  await expect(
    page.getByLabel(`Message ${name}`, { exact: true }),
  ).toBeVisible();
  const result = await (await page.request.get('/api/rooms')).json();
  return result.rooms.find((room: { name: string }) => room.name === name) as {
    id: string;
    resourceId: string;
    name: string;
  };
}

export async function post(page: Page, room: string, text: string) {
  const composer = page.getByRole('form', {
    name: room === 'thread' ? 'Thread composer' : 'Room composer',
  });
  await page.getByLabel(`Message ${room}`, { exact: true }).fill(text);
  await composer.getByRole('button', { name: 'Post', exact: true }).click();
  await expect(page.getByLabel(`Message ${room}`, { exact: true })).toHaveValue(
    '',
  );
  await expect(workspace(page).getByText(text, { exact: true })).toBeVisible();
}

export async function newDocument(page: Page, path: string, text: string) {
  await library(page)
    .getByRole('button', { name: 'New Document', exact: true })
    .click();
  await page
    .getByRole('dialog')
    .getByLabel('File path', { exact: true })
    .fill(path);
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Create Draft', exact: true })
    .click();
  await library(page)
    .getByLabel('Document content', { exact: true })
    .fill(text);
}
