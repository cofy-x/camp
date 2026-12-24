import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import type { Preferences } from '../../apps/dashboard/src/features/appearance/preferences';
import {
  campDesktop,
  createRoom,
  inbox,
  inboxToggle,
  library,
  mutate,
  openApp,
  settings,
  signIn,
  work,
  workspace,
} from './team-helpers';

test('window picker keeps focus on choices and returns to the same Work draft', async ({
  page,
  isMobile,
}) => {
  await signIn(page, 'desktop');
  await campDesktop(page).getByRole('button', { name: 'New work…' }).click();
  const goal = work(page).getByLabel('What needs to happen?', { exact: true });
  await goal.fill('Keep this draft through window changes.');
  await inboxToggle(page).click();
  await openApp(page, 'Files');
  await expect(library(page)).toHaveClass(/is-active/);
  await openApp(page, 'Discussion');
  await openApp(page, 'Work');
  await expect(goal).toHaveValue('Keep this draft through window changes.');
  await openApp(page, 'Discussion');
  const menu = page
    .getByRole('menubar')
    .getByRole('menuitem', { name: 'Window', exact: true });
  const toggle = page.getByRole('button', { name: 'Show All Windows' });
  const show = async () => {
    if (isMobile) {
      await menu.tap();
      await page
        .getByRole('menu')
        .getByRole('menuitem', { name: 'Show All Windows' })
        .tap();
    } else await toggle.click();
  };
  await show();
  const picker = page.getByRole('group', { name: 'Choose a window' });
  const choice = picker.getByRole('button', { name: 'Switch to New Work' });
  await expect(picker.getByRole('button')).toHaveCount(2);
  await expect(picker.locator('[aria-current]')).toBeFocused();
  await expect(campDesktop(page)).toBeHidden();
  await expect(work(page)).toHaveAttribute('inert', '');
  await page.keyboard.press('Tab');

  await expect(choice).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(isMobile ? menu : toggle).toBeFocused();

  await show();
  await page.keyboard.press('Shift+Tab');
  await expect(choice).toBeFocused();
  if (isMobile) await choice.tap();
  else await page.keyboard.press('Enter');
  await expect(picker).toBeHidden();
  await expect(work(page)).toBeFocused();
  await expect(goal).toHaveValue('Keep this draft through window changes.');
});

test('Control Strip switches between open windows and the desktop without duplicate pages', async ({
  page,
  isMobile,
}, info) => {
  await signIn(page);
  const room = await createRoom(page, `Shortcut room ${info.project.name}`);
  const strip = page.getByRole('group', { name: 'Control Strip', exact: true });
  const launch = async (name: string | RegExp) => {
    const button = strip.getByRole('button', { name, exact: true });
    if (isMobile) await button.tap();
    else await button.press('Enter');
  };
  const composer = workspace(page).getByLabel(`Message ${room.name}`, {
    exact: true,
  });
  await composer.fill('Keep this Room draft while switching apps.');
  await launch('Desktop');
  await expect(campDesktop(page)).toBeVisible();
  await expect(composer).toBeHidden();
  await launch('Switch to Work');
  await expect(work(page)).toHaveClass(/is-active/);
  await inboxToggle(page).click();
  await expect(strip.getByRole('button', { name: /Switch to/ })).toHaveCount(1);
  await launch(/Switch to .*Discussion/);
  await expect(composer).toHaveValue(
    'Keep this Room draft while switching apps.',
  );
  await launch('Switch to Inbox');
  await inbox(page).getByRole('button', { name: 'Files', exact: true }).click();
  await expect(library(page)).toHaveClass(/is-active/);
  await expect(strip.getByRole('button', { name: /Switch to/ })).toHaveCount(1);
  if (isMobile) {
    await page.setViewportSize({ width: 320, height: 740 });
    const stripBounds = (await strip.boundingBox())!;
    expect(stripBounds.x + stripBounds.width).toBeLessThanOrEqual(320);
    await openApp(page, 'Discussion');
    await expect(composer).toHaveValue(
      'Keep this Room draft while switching apps.',
    );
  }

  const windows = page.getByRole('menubar').getByRole('menuitem', {
    name: 'Window',
    exact: true,
  });
  await windows.press('ArrowDown');
  await expect(page.getByRole('menu')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(windows).toBeFocused();
});

test('Control Strip visibility survives reload and keeps shortcuts after a failed save', async ({
  page,
}) => {
  await signIn(page);
  const strip = page.getByRole('group', { name: 'Control Strip', exact: true });
  const handle = strip.getByRole('button', { name: /Control Strip/ });
  await handle.click();
  await expect(handle).toHaveAttribute('aria-expanded', 'false');
  await page.reload();
  await expect(handle).toHaveAttribute('aria-expanded', 'false');
  await expect(
    strip.getByRole('button', { name: 'Desktop', exact: true }),
  ).toHaveCount(0);
  await handle.press('Enter');
  await expect(handle).toHaveAttribute('aria-expanded', 'true');

  await page.route('**/api/preferences', (route) =>
    route.fulfill({
      status: 503,
      json: { error: 'Desktop options could not be saved.' },
    }),
  );
  await handle.click();
  await expect(page.getByRole('dialog')).toContainText(
    'Desktop options could not be saved.',
  );
  await expect(handle).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('menubar').getByRole('status')).toHaveText(
    'Server connected',
  );
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'OK', exact: true })
    .click();
  await expect(handle).toBeFocused();
});

test('desktop preference edits from two tabs preserve each other', async ({
  page,
  context,
}) => {
  await signIn(page);
  const { preferences: original } = (await (
    await page.request.get('/api/bootstrap')
  ).json()) as { preferences: Preferences };
  const other = await context.newPage();
  try {
    const reset = await mutate(
      page,
      '/preferences',
      { ...original, wallpaper: 'lavender', controlStrip: true },
      'PUT',
    );
    expect(reset.ok()).toBeTruthy();
    await page.reload();
    await other.goto('/');
    await openApp(other, 'Work');
    await expect(work(other)).toBeVisible();

    await page.bringToFront();
    const handle = page
      .getByRole('group', { name: 'Control Strip', exact: true })
      .getByRole('button', { name: /Control Strip/ });
    await handle.click();
    await expect(handle).toHaveAttribute('aria-expanded', 'false');

    await other.bringToFront();
    await other
      .getByRole('menubar')
      .getByRole('menuitem', { name: 'View', exact: true })
      .click();
    await other
      .getByRole('menuitem', { name: 'Appearance…', exact: true })
      .click();
    await settings(other)
      .getByRole('button', { name: 'Graph Paper', exact: true })
      .click();
    await expect(settings(other)).toContainText('Saved.');
    const { preferences: saved } = await (
      await other.request.get('/api/bootstrap')
    ).json();
    expect(saved).toEqual({
      ...original,
      wallpaper: 'grid',
      controlStrip: false,
    });
    await expect(
      other
        .getByRole('group', { name: 'Control Strip', exact: true })
        .getByRole('button', { name: /Control Strip/ }),
    ).toHaveAttribute('aria-expanded', 'false');
  } finally {
    await other.close();
    const restored = await mutate(page, '/preferences', original, 'PUT');
    expect(restored.ok()).toBeTruthy();
  }
});

test('The menu bar reports Server health without opening a menu', async ({
  page,
}) => {
  await page.clock.install();
  await signIn(page);
  const status = page.getByRole('menubar').getByRole('status');
  await expect(status).toHaveText('Server connected');
  await page.route('**/api/health', (route) =>
    route.fulfill({ status: 503, json: { error: 'Health read failed.' } }),
  );
  await page.clock.runFor(15_001);
  await expect(status).toHaveText('Server offline');
  await expect(status).toBeInViewport();
  await page.unroute('**/api/health');
  await page.clock.runFor(15_001);
  await expect(status).toHaveText('Server connected');
});

test('Getting Ready and administrator panels follow the active account role', async ({
  page,
  browser,
  baseURL,
}) => {
  await signIn(page);
  const invitation = await mutate(page, '/team/invites', {});
  expect(invitation.ok()).toBe(true);
  const { token } = await invitation.json();
  const context = await browser.newContext({
    baseURL,
    viewport: page.viewportSize() ?? undefined,
  });
  try {
    const member = await context.newPage();
    await member.goto('/');
    const accepted = await mutate(member, '/auth/accept-invite', {
      token,
      username: `readiness-${randomUUID().slice(0, 8)}`,
      name: 'Readiness teammate',
      password: 'A synthetic readiness browser password',
    });
    expect(accepted.ok()).toBe(true);
    const { user } = await accepted.json();
    await member.reload();
    await expect(campDesktop(member)).toBeVisible();
    const help = member.getByRole('menubar').getByRole('menuitem', {
      name: 'Help',
      exact: true,
    });
    const gettingReady = member.getByRole('menuitem', {
      name: 'Getting Ready',
      exact: true,
    });
    await help.click();
    await expect(gettingReady).toHaveCount(0);
    await member.keyboard.press('Escape');

    const changeRole = async (role: 'admin' | 'member') => {
      expect(
        (
          await mutate(page, `/team/members/${user.id}`, { role }, 'PATCH')
        ).ok(),
      ).toBe(true);
    };
    await changeRole('admin');
    await expect
      .poll(async () => {
        await help.click();
        const visible = await gettingReady.isVisible();
        await member.keyboard.press('Escape');
        return visible;
      })
      .toBe(true);
    await help.click();
    await gettingReady.click();
    await expect(settings(member).locator('.p9-window-title')).toHaveText(
      'Getting Ready — Settings',
    );

    await changeRole('member');
    await expect(settings(member).locator('.p9-window-title')).toHaveText(
      'Account — Settings',
    );
    await help.click();
    await expect(gettingReady).toHaveCount(0);
    await member
      .getByRole('menuitem', { name: 'About This Desktop…', exact: true })
      .click();
    const about = member.getByRole('region', {
      name: 'About This Desktop',
      exact: true,
    });
    const favicon = await member
      .locator('link[rel="icon"]')
      .evaluate((link: HTMLLinkElement) => link.href);
    await expect
      .poll(() =>
        about
          .locator('img')
          .evaluate((image: HTMLImageElement) =>
            image.naturalWidth > 0 ? image.currentSrc : null,
          ),
      )
      .toBe(favicon);
  } finally {
    await context.close();
  }
});

test('Camp keeps one main surface and restores a draft after switching', async ({
  page,
}, info) => {
  await signIn(page);
  const goal = work(page).getByLabel('What needs to happen?', { exact: true });
  await goal.fill('Preserve this thought');
  const bounds = await work(page).boundingBox();
  await inboxToggle(page).click();
  await expect(inbox(page)).toBeVisible();
  await expect(work(page)).toBeHidden();
  expect(await inbox(page).boundingBox()).toEqual(bounds);
  await inbox(page)
    .getByRole('tab', { name: /^Activity/ })
    .click();
  await inbox(page).getByRole('button', { name: 'Files', exact: true }).click();
  await expect(library(page)).toBeVisible();
  await expect(inbox(page)).toBeHidden();
  expect(await library(page).boundingBox()).toEqual(bounds);
  await inboxToggle(page).click();
  await expect(
    inbox(page).getByRole('tab', { name: /^Activity/ }),
  ).toHaveAttribute('aria-selected', 'true');
  await page.screenshot({ path: info.outputPath('inbox-window.png') });
  await inbox(page).getByRole('button', { name: 'Work', exact: true }).click();
  await expect(goal).toHaveValue('Preserve this thought');
});

test('Room Work opens its application and Files history provides an explicit return', async ({
  page,
}, testInfo) => {
  await signIn(page);
  await createRoom(page, `Selected views ${testInfo.project.name}`);
  await workspace(page).getByRole('button', { name: 'Back to Work' }).click();
  await expect(work(page)).toHaveClass(/is-active/);
  await openApp(page, 'Discussion');
  await workspace(page)
    .getByRole('button', { name: 'Files', exact: true })
    .click();
  const history = library(page).getByRole('button', {
    name: 'History',
    exact: true,
  });
  await expect(history).toBeEnabled();
  await history.click();
  const back = library(page).getByRole('button', {
    name: 'Back to Files',
    exact: true,
  });
  await expect(back).toHaveCount(1);
  await expect(back).not.toHaveAttribute('aria-pressed');
  await expect(library(page).locator('.camp-library-history')).toBeVisible();
  await back.press('Enter');
  await expect(history).toBeVisible();
  await expect(library(page).locator('.camp-library-history')).toHaveCount(0);
});

test('touch targets extend beyond compact bevels without changing adjacent controls', async ({
  page,
  hasTouch,
}) => {
  test.skip(!hasTouch, 'Touch controls');
  await signIn(page, 'desktop');
  const window = work(page);
  const create = campDesktop(page).getByRole('button', { name: 'New work…' });
  const button = (await create.boundingBox())!;
  expect(button.height).toBe(28);
  await page.touchscreen.tap(button.x + button.width / 2, button.y - 2);
  await expect(window.getByRole('form', { name: 'New work' })).toBeVisible();
  const shade = window.getByRole('button', { name: 'Collapse New Work' });
  const control = (await shade.boundingBox())!;
  expect(control.width).toBe(13);
  await page.touchscreen.tap(control.x - 4, control.y + control.height / 2);
  await expect(
    window.getByRole('button', { name: 'Expand New Work' }),
  ).toBeVisible();
});

test('desktop isolates read errors and links a written report to its work', async ({
  page,
  isMobile,
}) => {
  await signIn(page);
  const { rooms } = await (await page.request.get('/api/rooms')).json();
  const room = rooms.find((item: { name: string }) => item.name === 'general');
  const goal = 'Compare the two proposed schedules';
  const created = await mutate(page, '/rooms/' + room.id + '/work-items', {
    goal,
    requestId: randomUUID(),
  });
  expect(created.ok()).toBeTruthy();
  const { item } = await created.json();
  let unavailable = true;
  await page.route('**/api/desktop/overview', (route) =>
    unavailable
      ? route.fulfill({
          status: 503,
          json: { error: 'Activity is temporarily unavailable.' },
        })
      : route.fulfill({
          json: {
            runningCount: 0,
            running: [],
            recentResults: [1, 2, 3].map((index) => ({
              workItemId: index === 3 ? item.id : 'example-' + index,
              goal: index === 3 ? goal : 'Review schedule ' + index,
              roomId: room.id,
              roomName: room.name,
              createdAt: item.createdAt,
              source: 'report',
              summary: 'Two milestones can be combined.',
            })),
          },
        }),
  );
  await openApp(page, 'Show Desktop');
  const surface = campDesktop(page);
  const results = surface.getByRole('region', { name: 'Recent results' });
  await expect(results.getByRole('alert')).toContainText(
    'Activity is temporarily unavailable.',
  );
  await expect(
    surface.getByRole('button', { name: 'Open Inbox' }),
  ).toBeEnabled();
  await expect(surface.getByRole('button', { name: 'Manage' })).toBeEnabled();
  unavailable = false;
  await results.getByRole('button', { name: 'Retry' }).click();
  const report = results.getByRole('button').filter({ hasText: goal });
  await expect(report).toBeHidden();
  const more = results.getByRole('button', { name: 'Show 1 more' });
  if (isMobile) await more.tap();
  else await more.click();
  await expect(report).toContainText('Two milestones');
  await report.click();
  await expect(work(page).getByRole('heading', { name: goal })).toBeVisible();
  await work(page).getByRole('button', { name: 'Back to Desktop' }).click();
  await expect(surface).toBeVisible();
});

test('Camp and Work share a private goal until explicitly recorded', async ({
  page,
}) => {
  await signIn(page, 'desktop');
  const desktop = campDesktop(page);
  const field = desktop.getByRole('textbox', { name: 'What needs to happen?' });
  const title = '整理本周的访谈记录';
  const changes: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/work-items'))
      changes.push(request.postDataJSON().goal);
  });
  await field.fill(title);
  await field.press('End');
  await field.press('Shift+Enter');
  await page.keyboard.insertText('保留原始录音');
  const text = title + '\n保留原始录音';
  await expect(field).toHaveValue(text);
  await field.press('Enter');
  const form = work(page).getByRole('form', { name: 'New work' });
  const goal = form.getByLabel('What needs to happen?', { exact: true });
  await expect(goal).toHaveValue(text);
  await goal.fill(title);
  await work(page).getByRole('button', { name: 'Back to Desktop' }).click();
  await expect(field).toHaveValue(title);
  await page.getByRole('button', { name: 'Close Camp', exact: true }).click();
  await expect(desktop).toBeHidden();
  await openApp(page, 'Show Desktop');
  await expect(field).toHaveValue(title);
  expect(changes).toEqual([]);
  await desktop.getByRole('button', { name: 'New work…' }).click();
  await expect(goal).toHaveValue(title);
  await form.getByRole('button', { name: 'Keep track', exact: true }).click();
  const detail = work(page).getByRole('region', { name: 'Work item detail' });
  await expect(detail).toContainText(title);
  expect(changes).toEqual([title]);
  await detail.getByRole('button', { name: 'Back to Desktop' }).click();
  await expect(field).toHaveValue('');
});

test('the Camp window can move, resize, zoom and shade without covering app icons', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'Phone windows fit the viewport');
  await signIn(page, 'desktop');
  const frame = page.getByRole('region', { name: 'Camp', exact: true });
  const original = (await frame.boundingBox())!;
  const drag = async (x: number, y: number, dx: number, dy: number) => {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 4 });
    await page.mouse.up();
  };
  const moved = { ...original, x: original.x + 48, y: original.y - 22 };
  await drag(original.x + 150, original.y + 10, 48, -22);
  await expect.poll(() => frame.boundingBox()).toEqual(moved);
  const resized = {
    ...moved,
    width: moved.width + 50,
    height: moved.height + 32,
  };
  await drag(moved.x + moved.width - 4, moved.y + moved.height - 4, 50, 32);
  await expect.poll(() => frame.boundingBox()).toEqual(resized);
  await frame.getByRole('button', { name: 'Zoom Camp' }).click();
  await expect(page.getByRole('group', { name: 'Desktop icons' })).toBeHidden();
  await frame.getByRole('button', { name: 'Restore Camp' }).click();
  await expect.poll(() => frame.boundingBox()).toEqual(resized);
  await frame.getByRole('button', { name: 'Collapse Camp' }).click();
  await expect(campDesktop(page)).toBeHidden();
  await frame.getByRole('button', { name: 'Expand Camp' }).click();
  await expect(campDesktop(page)).toBeVisible();
  const icons = page.getByRole('group', { name: 'Desktop icons' });
  await icons.getByRole('button', { name: 'Work', exact: true }).dblclick();
  await expect(work(page)).toBeVisible();
  await openApp(page, 'Show Desktop');
  await expect.poll(() => frame.boundingBox()).toEqual(resized);
});
