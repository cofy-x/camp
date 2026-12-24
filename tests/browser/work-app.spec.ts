import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import type { WorkItem } from '../../apps/dashboard/src/features/workitems/api';
import { watchPageErrors } from './page-errors';
import {
  campDesktop,
  createRoom,
  mutate,
  openApp,
  openMessageAction,
  openInboxActivity,
  settings,
  signIn,
  work,
  openWorkAction,
  workspace,
} from './team-helpers';

const detail = (page: Page) =>
  work(page).getByRole('region', { name: 'Work item detail', exact: true });
const roomFilter = (page: Page) =>
  work(page).getByRole('combobox', { name: 'Room', exact: true });
const viewFilter = (page: Page) =>
  work(page).getByRole('combobox', { name: 'View', exact: true });

async function createMatter(page: Page, roomId: string, goal: string) {
  const response = await mutate(page, `/rooms/${roomId}/work-items`, {
    requestId: randomUUID(),
    goal,
  });
  expect(response.ok()).toBe(true);
  return ((await response.json()) as { item: WorkItem }).item;
}

async function newMatterInRoom(page: Page, roomId: string, global = false) {
  await openApp(page, 'Work');
  await roomFilter(page).selectOption(global ? '' : roomId);
  await openWorkAction(page, 'New work…');
  if (global && roomId) await roomFilter(page).selectOption(roomId);
  await expect(
    work(page).getByRole('form', { name: 'New work', exact: true }),
  ).toBeVisible();
}

test('the evidence chooser revalidates its frozen page and retains selected draft identities', async ({
  page,
}, info) => {
  await signIn(page);
  const room = await createRoom(
    page,
    `Evidence picker ${randomUUID().slice(0, 8)}`,
  );
  let status = 200;
  const reads: string[] = [];
  await page.route(`**/api/rooms/${room.id}/automation-events?**`, (route) => {
    const query = new URL(route.request().url()).searchParams;
    reads.push(query.toString());
    if (status !== 200)
      return route.fulfill({
        status,
        json: { error: `Evidence read ${status}` },
      });
    const older = query.has('before');
    return route.fulfill({
      json: {
        items: [
          {
            id: older ? 'event-older' : 'event-latest',
            preview: older ? 'Earlier review' : 'Latest review',
            actorId: 'reviewer',
          },
        ],
        hasMore: !older,
        through: 18,
        nextBefore: older ? null : 12,
      },
    });
  });
  await newMatterInRoom(page, room.id);
  const form = work(page).getByRole('form', { name: 'New work', exact: true });
  const goal = form.getByLabel('What needs to happen?', { exact: true });
  await goal.fill('Review the evidence');
  await form.getByText('Details', { exact: true }).click();
  const summary = form.locator('summary').filter({ hasText: /^Evidence/ });
  await summary.click();
  await form.getByRole('checkbox', { name: /Latest review/ }).check();
  await form.getByRole('button', { name: 'Older Evidence' }).click();
  const older = form.getByRole('checkbox', { name: /Earlier review/ });
  await expect(older).toBeVisible();
  const frozen = 'direction=desc&limit=20&before=12&through=18';
  expect(reads.at(-1)).toBe(frozen);
  await summary.click();
  status = 503;
  await summary.click();
  const retry = form.getByRole('button', { name: 'Retry Evidence' });
  await expect(retry).toBeVisible();
  await expect(older).toBeVisible();
  status = 403;
  await retry.click();
  await expect(
    form.getByRole('alert').filter({ hasText: 'Evidence read 403' }),
  ).toBeVisible();
  await work(page).screenshot({ path: info.outputPath('denied-evidence.png') });
  await expect(older).toHaveCount(0);
  await expect(
    form.getByRole('button', { name: 'Newer Evidence' }),
  ).toHaveCount(0);
  await expect(summary).toHaveText('Evidence (1 selected)');
  await expect(goal).toHaveValue('Review the evidence');
  status = 200;
  await retry.click();
  await expect(older).toBeVisible();
  expect(reads.at(-1)).toBe(frozen);
  await form.getByRole('button', { name: 'Newer Evidence' }).click();
  await expect(
    form.getByRole('checkbox', { name: /Latest review/ }),
  ).toBeChecked();
});

test('New Work separates model setup from recording and keeps its draft on return', async ({
  page,
}, info) => {
  await signIn(page);
  const room = await createRoom(
    page,
    `Record without a model ${randomUUID().slice(0, 8)}`,
  );
  await page.route('**/api/workspace/status', (route) =>
    route.fulfill({
      json: {
        available: false,
        reason: 'Configure a model connection in Settings.',
        budget: { maxTokens: 4096, maxSteps: 8, timeoutSeconds: 180 },
        maxConcurrent: 2,
      },
    }),
  );
  await newMatterInRoom(page, room.id);
  const form = work(page).getByRole('form', { name: 'New work', exact: true });
  const goal = form.getByLabel('What needs to happen?', { exact: true });
  const title = 'Confirm the editorial handoff';
  await goal.fill(title);
  await form.getByRole('checkbox', { name: 'Delegate to AI' }).check();
  const start = form.getByRole('button', { name: 'Start work', exact: true });
  const record = form.getByRole('button', { name: 'Keep track', exact: true });
  await expect(start).toBeDisabled();
  await expect(start).toHaveAccessibleDescription(/Start work unavailable/);
  await expect(record).toBeEnabled();
  await expect(record).toHaveAccessibleDescription(
    'Keep track saves the goal without starting an Agent.',
  );
  const effects = form.locator('.work-grant-effects');
  await expect(effects).toContainText('AI can mark this work complete');
  expect(
    await effects.evaluate((node) =>
      parseFloat(getComputedStyle(node).fontSize),
    ),
  ).toBeGreaterThanOrEqual(13);
  await work(page).screenshot({ path: info.outputPath('work-delegation.png') });
  await form
    .getByRole('button', { name: 'Open Getting Ready', exact: true })
    .click();
  await expect(settings(page).locator('.p9-window-title')).toHaveText(
    'Getting Ready — Settings',
  );
  await openApp(page, 'Work');
  await expect(goal).toHaveValue(title);
  const submitted = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' &&
      new URL(response.url()).pathname === `/api/rooms/${room.id}/work-items`,
  );
  await record.click();
  const response = await submitted;
  expect(response.ok()).toBe(true);
  expect(response.request().postDataJSON().start).toBe(false);
  await expect(detail(page)).toContainText(title);
  await expect(
    detail(page).getByRole('button', { name: 'Add context…' }),
  ).toBeEnabled();
  await expect(
    detail(page).getByRole('button', { name: 'Mark done…' }),
  ).toBeEnabled();
  await expect(
    detail(page).getByRole('button', { name: 'Start work…' }),
  ).toHaveCount(0);
  await detail(page).getByRole('button', { name: 'Delegate to AI…' }).click();
  await detail(page)
    .getByRole('button', { name: 'Open Getting Ready' })
    .click();
  await expect(settings(page)).toHaveClass(/is-active/);
});

test('recording opens the confirmed Work while its detail refreshes', async ({
  page,
}, info) => {
  await signIn(page);
  const room = await createRoom(
    page,
    `Confirmed Work ${randomUUID().slice(0, 8)}`,
  );
  const goal = 'Record the editorial handoff';
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let responseStatus = 503;
  await page.route('**/api/work-items/*', async (route) => {
    await held;
    return route.fulfill({
      status: responseStatus,
      json: {
        error: responseStatus === 503 ? 'Detail unavailable' : 'Access revoked',
      },
    });
  });
  try {
    await newMatterInRoom(page, room.id);
    const win = work(page);
    await win.getByLabel('What needs to happen?', { exact: true }).fill(goal);
    const firstRead = page.waitForRequest('**/api/work-items/*');
    await win.getByRole('button', { name: 'Keep track', exact: true }).click();
    await firstRead;
    await expect(detail(page)).toContainText(goal);
    await expect(detail(page)).not.toContainText('Loading work…');
    await win.screenshot({
      path: info.outputPath('work-recorded-receipt.png'),
    });

    release();
    await expect(detail(page)).toContainText('Detail unavailable');
    await expect(detail(page)).toContainText(goal);

    responseStatus = 403;
    await detail(page)
      .getByRole('button', { name: 'Retry work', exact: true })
      .click();
    await expect(detail(page)).toContainText('Access revoked');
    await expect(detail(page)).not.toContainText(goal);
  } finally {
    release();
  }
});

test('starting opens queued progress from the confirmed receipt before reading detail', async ({
  page,
}, info) => {
  // Discussion reads this shared status as soon as the desktop opens.
  await page.route('**/api/workspace/status', async (route) => {
    const response = await route.fetch();
    return route.fulfill({
      response,
      json: { ...(await response.json()), available: true, reason: '' },
    });
  });
  await signIn(page);
  const room = await createRoom(
    page,
    `Queued Work ${randomUUID().slice(0, 8)}`,
  );
  const goal = 'Prepare the draft for the editorial handoff';
  const recorded = await createMatter(page, room.id, goal);
  const taskId = randomUUID();
  const runId = randomUUID();
  const item: WorkItem = {
    ...recorded,
    status: 'running',
    revision: recorded.revision + 1,
    activeTaskId: taskId,
    execution: {
      taskId,
      status: 'queued',
      revision: 1,
      summary: '',
      error: '',
      currentAgentName: 'Assistant',
      activeRunId: runId,
      updatedAt: new Date().toISOString(),
    },
  };
  let reads = 0;
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(`**/api/rooms/${room.id}/work-execution?*`, (route) =>
    route.fulfill({ json: {} }),
  );
  let posts = 0;
  await page.route(`**/api/rooms/${room.id}/work-items`, (route) => {
    expect(route.request().postDataJSON()).toMatchObject({ goal, start: true });
    posts++;
    return route.fulfill({ status: 201, json: { item } });
  });
  await page.route(
    `**/api/work-items/${item.id}?view=current`,
    async (route) => {
      reads++;
      await held;
      return route.fulfill({
        json: {
          item: {
            ...item,
            execution: { ...item.execution, revision: 2, status: 'running' },
          },
        },
      });
    },
  );
  try {
    await newMatterInRoom(page, room.id);
    const win = work(page);
    await win.getByLabel('What needs to happen?', { exact: true }).fill(goal);
    await win.getByRole('checkbox', { name: 'Delegate to AI' }).check();
    await win.getByRole('button', { name: 'Start work', exact: true }).click();
    await expect.poll(() => reads).toBeGreaterThan(0);
    await expect(detail(page)).toContainText(goal);
    await expect(detail(page)).toContainText(/Queued · Assistant/);
    await expect(
      detail(page).getByRole('button', { name: 'View progress', exact: true }),
    ).toBeVisible();
    await win.screenshot({
      path: info.outputPath('work-start-queued-receipt.png'),
    });

    release();
    await expect(detail(page)).toContainText('Working · Assistant');
    expect(posts).toBe(1);
  } finally {
    release();
  }
});

for (const recover of [false, true]) {
  test(`a global Work receipt preserves another Room's draft ${recover ? 'during explicit recovery' : 'on a delayed reply'}`, async ({
    page,
  }) => {
    await signIn(page);
    const stamp = randomUUID().slice(0, 8);
    const original = await createRoom(page, `Originating Work ${stamp}`);
    const selected = await createRoom(page, `Another Work Room ${stamp}`);
    const goal = 'Prepare the Room handoff';
    const win = work(page);
    await newMatterInRoom(page, selected.id, true);
    await win.getByText('Details', { exact: true }).click();
    await win.getByLabel('Due date', { exact: true }).fill('2030-03-05');
    await roomFilter(page).selectOption(original.id);
    await win.getByLabel('What needs to happen?', { exact: true }).fill(goal);

    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let committed!: () => void;
    const accepted = new Promise<void>((resolve) => {
      committed = resolve;
    });
    await page.route(
      `**/api/rooms/${original.id}/work-items`,
      async (route) => {
        const response = await route.fetch();
        expect(response.ok()).toBeTruthy();
        committed();
        await held;
        return recover ? route.abort('failed') : route.fulfill({ response });
      },
    );

    const record = win.getByRole('button', { name: 'Keep track', exact: true });
    try {
      await record.click();
      await accepted;
      await roomFilter(page).selectOption(selected.id);
      await expect(roomFilter(page)).toHaveValue(selected.id);
      release();
      if (recover) {
        await win
          .getByRole('button', { name: 'Check status', exact: true })
          .click();
        await expect(win.locator('.p9-window-title')).toHaveText(
          `${original.name} — Work`,
        );
        await expect(detail(page)).toContainText(goal);
      } else {
        await expect(record).toBeEnabled();
        await expect(roomFilter(page)).toHaveValue(selected.id);
        await expect(
          win.getByLabel('What needs to happen?', { exact: true }),
        ).toHaveValue(goal);
      }
      const key = encodeURIComponent('work-item-create::manual');
      const response = await page.request.get(
        `/api/me/drafts/conversation?key=${key}`,
      );
      expect(response.ok()).toBeTruthy();
      const { draft } = await response.json();
      expect(draft.value).toMatchObject({
        goal,
        rooms: { [selected.id]: { dueAt: '2030-03-05' } },
      });
      expect(draft.value.rooms).not.toHaveProperty(original.id);
      const cleanup = await mutate(
        page,
        '/me/drafts/conversation',
        { key: 'work-item-create::manual', revision: draft.revision },
        'DELETE',
      );
      expect(cleanup.ok()).toBeTruthy();
    } finally {
      release();
    }
  });
}

test('Work prioritizes attention across Rooms and Room and Inbox shortcuts reuse its single window', async ({
  page,
  browserName,
}, info) => {
  const errors = watchPageErrors(page, browserName);
  await signIn(page);
  const first = await createRoom(
    page,
    `Work intake ${randomUUID().slice(0, 8)}`,
  );
  const second = await createRoom(
    page,
    `Work delivery ${randomUUID().slice(0, 8)}`,
  );
  const needsMe = await createMatter(page, first.id, 'Confirm the launch date');
  const question = 'Which launch date should we use?';
  const asked = await mutate(
    page,
    `/work-items/${needsMe.id}/actions/request_judgment`,
    {
      requestId: randomUUID(),
      revision: needsMe.revision,
      comment: 'The launch date has two viable options.',
      question,
    },
  );
  expect(asked.ok()).toBe(true);
  const active = await createMatter(
    page,
    second.id,
    'Prepare the launch checklist',
  );
  const completed = await createMatter(
    page,
    first.id,
    'Archive the approved launch plan',
  );
  const closed = await mutate(
    page,
    `/work-items/${completed.id}/actions/complete`,
    {
      requestId: randomUUID(),
      revision: completed.revision,
      comment: 'The approved plan has been archived.',
    },
  );
  expect(closed.ok()).toBe(true);

  const queries: URLSearchParams[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.pathname === '/api/work-items') queries.push(url.searchParams);
  });
  await openApp(page, 'Work');
  await expect(work(page).locator('.p9-window-title')).toHaveText('Work');
  await expect(viewFilter(page)).toHaveValue('mine');
  await expect(roomFilter(page)).toHaveValue('');
  const rows = work(page).locator('.work-item-list > li');
  await expect(rows.first()).toContainText(needsMe.goal);
  await expect(rows.first()).toContainText(first.name);
  await expect(rows.first()).toContainText(question);
  expect(queries.at(-1)?.get('scope')).toBe('mine');
  expect(queries.some((query) => query.get('view') === 'active')).toBe(true);

  await openApp(page, 'Inbox');
  const attentionRows = page
    .getByRole('list', { name: 'Needs me', exact: true })
    .locator(':scope > li');
  await expect(
    attentionRows
      .filter({ hasText: needsMe.goal })
      .filter({ hasText: first.name }),
  ).toContainText(question);
  await expect(
    attentionRows
      .filter({ hasText: active.goal })
      .filter({ hasText: second.name }),
  ).toHaveCount(0);
  await openApp(page, 'Work');
  await viewFilter(page).selectOption({ label: 'Completed' });
  await expect(rows.first()).toContainText(completed.goal);
  expect(queries.at(-1)?.get('view')).toBe('done');
  await viewFilter(page).selectOption({ label: 'All work' });
  await roomFilter(page).selectOption(second.id);
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText(active.goal);
  expect(queries.at(-1)?.get('scope')).toBe('team');
  expect(queries.at(-1)?.get('view')).toBe('all');
  expect(queries.at(-1)?.get('roomId')).toBe(second.id);
  await work(page).screenshot({
    path: info.outputPath('work-room-filter.png'),
  });

  await openApp(page, 'Discussion');
  const shortcut = workspace(page).getByRole('button', {
    name: 'Back to Work',
    exact: true,
  });
  await expect(shortcut).not.toHaveAttribute('aria-pressed');
  await shortcut.click();
  await expect(work(page)).toHaveClass(/is-active/);
  await expect(work(page)).toHaveCount(1);
  await expect(roomFilter(page)).toHaveValue(second.id);
  await expect(viewFilter(page)).toHaveValue('all');
  await rows.getByRole('button').filter({ hasText: active.goal }).click();
  await expect(detail(page)).toContainText(active.goal);
  await openWorkAction(page, 'Open Room');
  await expect(workspace(page)).toHaveClass(/is-active/);
  await expect(
    workspace(page).getByLabel(`Message ${second.name}`, { exact: true }),
  ).toBeVisible();

  await expect
    .poll(async () => {
      const { items } = await (await page.request.get('/api/me/inbox')).json();
      return items.some(
        (item: { workItemId?: string }) => item.workItemId === needsMe.id,
      );
    })
    .toBe(true);
  const inbox = await openInboxActivity(page);
  const notice = inbox
    .getByRole('button')
    .filter({ hasText: needsMe.goal })
    .filter({ hasText: first.name });
  await expect(notice).toContainText(question);
  await notice.click();
  await expect(work(page)).toHaveClass(/is-active/);
  await expect(work(page)).toHaveCount(1);
  await expect(detail(page)).toContainText(needsMe.goal);
  await expect(detail(page)).toContainText(question);
  await expect(detail(page).getByLabel('Your answer')).toBeInViewport();
  await work(page).screenshot({ path: info.outputPath('work-reply.png') });
  expect(errors.errors).toEqual([]);
});

test('Work list keeps a status column on desktop and full-width titles on narrow screens', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1360, height: 900 });
  await signIn(page);
  const room = await createRoom(page, `Work list ${randomUUID().slice(0, 8)}`);
  const first = await createMatter(
    page,
    room.id,
    '# Prepare a supplier packet · 供应商资料\n\nInclude all requirements and keep the supporting notes alongside the original outline.',
  );
  const second = await createMatter(
    page,
    room.id,
    'Check the delivery contact',
  );
  const question =
    'Which contact should receive the confirmed delivery? ' +
    'Check with the receiving team and confirm their preferred delivery address. '
      .repeat(3)
      .trim();
  await page.route('**/api/work-items?*', (route) =>
    route.fulfill({
      json: {
        items: [
          {
            ...first,
            roomName: room.name,
            dueAt: '2026-12-03',
            needsYou: false,
          },
          {
            ...second,
            roomName: room.name,
            status: 'waiting_for_person',
            currentDecision: { kind: 'judgment', text: question },
            needsYou: true,
          },
        ],
        nextCursor: '',
        hasMore: false,
      },
    }),
  );
  await openApp(page, 'Work');
  const window = work(page);
  const list = window.locator('.work-list');
  const rows = list.getByRole('button');
  await expect(rows).toHaveCount(2);
  await expect(
    window.getByRole('heading', { name: 'Needs me', exact: true }),
  ).toBeVisible();
  await expect(
    window.getByRole('button', { name: 'New work…', exact: true }),
  ).toHaveCount(0);
  await expect(rows.nth(1)).toHaveAccessibleName(
    'Prepare a supplier packet · 供应商资料 Open',
  );
  await expect(rows.nth(1)).toHaveAccessibleDescription(
    `${room.name} · Due 2026-12-03`,
  );
  await expect(rows.nth(1)).not.toContainText('Include all requirements');
  await expect(rows.nth(0)).toHaveAccessibleName(
    `Check the delivery contact Answer… ${question}`,
  );
  await expect(rows.locator('.p9-pixel-icon')).toHaveCount(2);
  await expect(rows.nth(1).locator('.work-item-row-title')).toHaveCSS(
    'font-size',
    '15px',
  );
  await expect(window.locator('.work-app')).toHaveCSS(
    'background-color',
    'rgb(255, 255, 255)',
  );
  const search = window.getByRole('searchbox', { name: 'Find a goal' });
  const goal = window.getByLabel('What needs to happen?', { exact: true });
  await expect(search).toHaveCSS('width', '222px');
  await expect(search).toHaveCSS('height', '26px');
  await expect(goal).toHaveCSS('height', '34px');
  for (const control of [search, goal]) {
    await expect(control).toHaveCSS('background-image', /^url\(/);
    expect(
      await control.evaluate((node) =>
        parseFloat(getComputedStyle(node).paddingLeft),
      ),
    ).toBeGreaterThan(25);
  }
  const title = (await rows
    .nth(1)
    .locator('.work-item-row-title')
    .boundingBox())!;
  const context = (await rows
    .nth(1)
    .locator('.work-item-row-context')
    .boundingBox())!;
  const status = (await rows
    .nth(1)
    .locator('.work-list-status')
    .boundingBox())!;
  expect(context.y).toBeGreaterThanOrEqual(title.y + title.height);
  expect(Math.abs(context.x - title.x)).toBeLessThanOrEqual(1);
  expect(status.x).toBeGreaterThanOrEqual(title.x + title.width);
  await window.screenshot({ path: info.outputPath('work-list-wide.png') });

  for (const [scene, width, height, frameWidth] of [
    ['757', 765, 900, 757],
    ['390', 390, 844, 382],
    ['320', 320, 600, 312],
  ] as const) {
    await page.setViewportSize({ width, height });
    await expect
      .poll(async () => (await window.boundingBox())?.width)
      .toBe(frameWidth);
    const titles = await list.locator('.work-item-row-title').all();
    const statuses = await list.locator('.work-list-status').all();
    const rightEdges: number[] = [];
    for (const [index, status] of statuses.entries()) {
      const title = (await titles[index].boundingBox())!;
      const bounds = (await status.boundingBox())!;
      if (width <= 390) {
        expect(bounds.y).toBeGreaterThanOrEqual(title.y + title.height);
        expect(title.width).toBeGreaterThan(width - 90);
        expect(bounds.height).toBeLessThan(20);
        continue;
      }
      expect(bounds.x).toBeGreaterThanOrEqual(title.x + title.width);
      const row = (await rows.nth(index).boundingBox())!;
      expect(
        Math.abs(bounds.y + bounds.height / 2 - row.y - row.height / 2),
      ).toBeLessThanOrEqual(1);
      rightEdges.push(bounds.x + bounds.width);
    }
    if (width > 390)
      expect(
        Math.max(...rightEdges) - Math.min(...rightEdges),
      ).toBeLessThanOrEqual(1);
    else {
      const filters = window.getByRole('combobox');
      const view = (await filters.first().boundingBox())!;
      const room = (await filters.last().boundingBox())!;
      expect(view.y).toBe(room.y);
      const step = list.locator('.work-item-row-decision');
      const style = await step.evaluate((node) => {
        const { fontSize, lineHeight } = getComputedStyle(node);
        return {
          fontSize: parseFloat(fontSize),
          lineHeight: parseFloat(lineHeight),
        };
      });
      expect(style.fontSize).toBeGreaterThanOrEqual(13);
      expect((await step.boundingBox())!.height).toBeLessThanOrEqual(
        2 * style.lineHeight + 1,
      );
      await expect(window.getByRole('searchbox')).toBeHidden();
      const trigger = window.getByRole('button', {
        name: 'Show search',
        exact: true,
      });
      await expect(trigger).toBeVisible();
      expect((await trigger.boundingBox())!.y).toBeLessThan(
        view.y + view.height,
      );
    }
    expect(
      await list.evaluateAll((elements) =>
        elements.every((element) => element.scrollWidth <= element.clientWidth),
      ),
    ).toBe(true);
    await window.screenshot({
      path: info.outputPath(`work-list-${scene}.png`),
    });
  }
  await page.route('**/api/work-items?*', (route) => {
    if (new URL(route.request().url()).searchParams.get('scope') !== 'team')
      return route.fallback();
    return route.fulfill({
      json: {
        items: [
          {
            ...second,
            roomName: room.name,
            ownerUserId: 'teammate',
            status: 'waiting_for_person',
            currentDecision: { kind: 'judgment', text: question },
            needsYou: false,
          },
        ],
        nextCursor: '',
        hasMore: false,
      },
    });
  });
  await viewFilter(page).selectOption('all');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toHaveAccessibleName(
    `Check the delivery contact Awaiting decision ${question}`,
  );
  await rows.first().press('Enter');
  await expect(detail(page)).toBeVisible();
});

test('Work keeps the selected row visible when a resumed read reorders the cached list', async ({
  page,
}) => {
  await signIn(page);
  const room = await createRoom(
    page,
    `Work return ${randomUUID().slice(0, 8)}`,
  );
  const selected = await createMatter(page, room.id, 'Follow up with the team');
  await openApp(page, 'Work');
  await roomFilter(page).selectOption(room.id);
  await page.setViewportSize({ width: 844, height: 390 });
  const rows = work(page).locator('[data-work-row]');
  const row = work(page).locator(`[data-work-row="${selected.id}"]`);
  await row.click();
  await expect(detail(page)).toBeVisible();
  for (let index = 0; index < 8; index++)
    await createMatter(page, room.id, `Additional request ${index}`);
  await detail(page).getByRole('button', { name: 'Back to Work' }).click();
  await expect(rows).toHaveCount(9);
  await expect(rows.last()).toHaveAttribute('data-work-row', selected.id);
  await expect(row).toBeFocused();
  await expect(row).toBeInViewport({ ratio: 0.99 });
});

test('Work keeps a paged frontier during background updates and explicitly refreshes to newest work', async ({
  page,
  browserName,
}) => {
  const errors = watchPageErrors(page, browserName);
  await signIn(page);
  const room = await createRoom(page, `Work pages ${randomUUID().slice(0, 8)}`);
  const goals: string[] = [];
  for (let index = 1; index <= 21; index++) {
    const goal = `Recorded matter ${String(index).padStart(2, '0')}`;
    await createMatter(page, room.id, goal);
    goals.push(goal);
  }
  const cursors: string[] = [];
  page.on('response', (response) => {
    const url = new URL(response.url());
    if (
      url.pathname === '/api/work-items' &&
      url.searchParams.get('roomId') === room.id &&
      url.searchParams.get('scope') === 'mine' &&
      url.searchParams.get('view') === 'active' &&
      response.ok()
    )
      cursors.push(url.searchParams.get('cursor') || '');
  });
  await openApp(page, 'Work');
  await expect(viewFilter(page)).toHaveValue('mine');
  await roomFilter(page).selectOption(room.id);
  const titles = work(page).locator('.work-item-row-title');
  await expect(titles).toHaveText(goals.slice(1).reverse());
  const pane = work(page).locator('.work-app-body');
  const lastRow = work(page).locator('.work-list button').last();
  await lastRow.scrollIntoViewIfNeeded();
  const offset = await pane.evaluate((node) => node.scrollTop);
  expect(offset).toBeGreaterThan(0);
  await lastRow.click();
  await detail(page).getByRole('button', { name: 'Back to Work' }).click();
  await expect(lastRow).toBeFocused();
  expect(await pane.evaluate((node) => node.scrollTop)).toBeCloseTo(offset, 0);
  const pages = work(page).getByRole('navigation', { name: 'Work pages' });
  await expect(pages).toContainText('1–20');
  const previous = work(page).getByRole('button', {
    name: 'Previous',
    exact: true,
  });
  await expect(previous).toHaveCount(0);
  await work(page).getByRole('button', { name: 'Next', exact: true }).click();
  await expect(titles).toHaveText([goals[0]]);
  await expect(pages).toContainText('21');
  await expect(previous).toBeVisible();
  const cursor = cursors.at(-1)!;
  expect(cursor).not.toBe('');
  const backgroundReads = cursors.filter((value) => value === cursor).length;
  const newest = 'Recorded after the page frontier';
  await createMatter(page, room.id, newest);
  await expect
    .poll(() => cursors.filter((value) => value === cursor).length)
    .toBeGreaterThan(backgroundReads);
  await expect(titles).toHaveText([goals[0]]);
  await expect(previous).toBeVisible();
  expect(cursors.at(-1)).toBe(cursor);

  await openWorkAction(page, 'Refresh');
  await expect(titles).toHaveText([newest, ...goals.slice(2).reverse()]);
  await expect(previous).toHaveCount(0);
  expect(cursors.at(-1)).toBe('');
  expect(errors.errors).toEqual([]);
});

test('message follow-up opens Work with exact source context and returns to the Room draft', async ({
  page,
  browserName,
}) => {
  const errors = watchPageErrors(page, browserName);
  await signIn(page);
  const room = await createRoom(
    page,
    `Work source ${randomUUID().slice(0, 8)}`,
  );
  const content = 'Follow the customer acceptance of release 4.2.';
  const posted = await mutate(page, `/rooms/${room.id}/messages`, {
    requestId: randomUUID(),
    content,
    postOnly: true,
  });
  expect(posted.ok()).toBe(true);
  const { message } = await posted.json();
  const input = workspace(page).getByLabel(`Message ${room.name}`, {
    exact: true,
  });
  const unsent = 'Keep this Room note while I track the acceptance.';
  await input.fill(unsent);
  const source = workspace(page).locator(`[data-message-id="${message.id}"]`);
  await openMessageAction(page, source, 'Follow up…');
  await expect(work(page)).toHaveClass(/is-active/);
  await expect(work(page).locator('.p9-window-title')).toHaveText('New Work');
  await expect(roomFilter(page)).toHaveValue(room.id);
  await expect(roomFilter(page)).toBeDisabled();
  await expect(
    work(page).getByLabel('What needs to happen?', { exact: true }),
  ).toHaveValue(content);
  await expect(
    work(page).getByRole('checkbox', { name: 'Follow replies', exact: true }),
  ).toBeChecked();
  await work(page)
    .getByRole('button', { name: 'Keep track', exact: true })
    .click();
  await expect(detail(page)).toContainText(content);
  const { items } = await (
    await page.request.get(`/api/rooms/${room.id}/work-items`)
  ).json();
  const { item } = (await (
    await page.request.get(`/api/work-items/${items[0].id}`)
  ).json()) as { item: WorkItem };
  expect(item.tasks).toHaveLength(0);
  expect(item.evidence).toEqual([
    expect.objectContaining({ eventId: `room:${message.id}` }),
  ]);
  expect(item.watches).toEqual([
    expect.objectContaining({
      threadKey: `${room.id}:${message.id}`,
      enabled: true,
    }),
  ]);
  await openWorkAction(page, 'Open Room');
  await expect(workspace(page)).toHaveClass(/is-active/);
  await expect(input).toHaveValue(unsent);
  await expect(source).toContainText(content);
  expect(errors.errors).toEqual([]);
});

test('a failed private creation draft blocks changing Rooms until explicitly recovered', async ({
  page,
  browserName,
}) => {
  const errors = watchPageErrors(page, browserName);
  await signIn(page);
  const first = await createRoom(
    page,
    `Draft origin ${randomUUID().slice(0, 8)}`,
  );
  const second = await createRoom(
    page,
    `Draft other ${randomUUID().slice(0, 8)}`,
  );
  await openApp(page, 'Work');
  await roomFilter(page).selectOption(first.id);
  await openWorkAction(page, 'New work…');
  await expect(roomFilter(page)).toHaveValue(first.id);
  const draft = 'Keep this first Room goal until private storage recovers.';
  let fail = true;
  let creates = 0;
  page.on('request', (request) => {
    if (
      request.method() === 'POST' &&
      /\/api\/rooms\/[^/]+\/work-items$/.test(new URL(request.url()).pathname)
    )
      creates++;
  });
  await page.route('**/api/me/drafts/conversation', (route) => {
    const request = route.request();
    if (
      fail &&
      request.method() === 'PUT' &&
      request.postDataJSON().key === `work-item-create:${first.id}:manual`
    ) {
      return route.fulfill({
        status: 503,
        json: { error: 'The Work draft could not be saved.' },
      });
    }
    return route.fallback();
  });
  const goal = work(page).getByLabel('What needs to happen?', { exact: true });
  await goal.fill(draft);
  await expect(
    work(page)
      .getByRole('alert')
      .filter({ hasText: 'The Work draft could not be saved.' }),
  ).toBeVisible();
  await roomFilter(page).selectOption(second.id);
  await expect(roomFilter(page)).toHaveValue(first.id);
  await expect(goal).toHaveValue(draft);
  await expect(
    work(page)
      .getByRole('alert')
      .filter({ hasText: 'Resolve its error before leaving.' }),
  ).toBeVisible();
  expect(creates).toBe(0);

  fail = false;
  await work(page)
    .getByRole('button', { name: 'Compare Private Drafts', exact: true })
    .click();
  await work(page)
    .getByRole('button', { name: 'Save My Draft', exact: true })
    .click();
  await expect(
    work(page)
      .getByRole('alert')
      .filter({ hasText: 'The Work draft could not be saved.' }),
  ).toHaveCount(0);
  await roomFilter(page).selectOption(second.id);
  await expect(roomFilter(page)).toHaveValue(second.id);
  await expect(goal).toHaveValue('');
  await roomFilter(page).selectOption(first.id);
  await expect(goal).toHaveValue(draft);
  expect(creates).toBe(0);
  expect(errors.errors).toEqual([]);
});

test('recording work waits for private draft deletion before leaving and reopens a blank form after reload', async ({
  page,
  browserName,
}) => {
  const errors = watchPageErrors(page, browserName);
  await signIn(page);
  const room = await createRoom(
    page,
    `Clear work draft ${randomUUID().slice(0, 8)}`,
  );
  await newMatterInRoom(page, room.id);
  const draftKey = `work-item-create:${room.id}:manual`;
  const draftUrl = `/api/me/drafts/conversation?key=${encodeURIComponent(draftKey)}`;
  const goal = 'Record this goal once and clear its private creation draft.';
  const input = work(page).getByLabel('What needs to happen?', { exact: true });
  await input.fill(goal);
  await expect
    .poll(
      async () =>
        (await (await page.request.get(draftUrl)).json()).draft.value?.goal,
    )
    .toBe(goal);
  let creates = 0;
  let requestId = '';
  page.on('request', (request) => {
    if (
      request.method() === 'POST' &&
      new URL(request.url()).pathname === `/api/rooms/${room.id}/work-items`
    ) {
      creates++;
      requestId = request.postDataJSON().requestId;
    }
  });
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let deleting = false;
  await page.route('**/api/me/drafts/conversation', async (route) => {
    if (
      route.request().method() !== 'DELETE' ||
      route.request().postDataJSON().key !== draftKey
    )
      return route.fallback();
    deleting = true;
    await held;
    return route.continue();
  });
  try {
    await work(page)
      .getByRole('button', { name: 'Keep track', exact: true })
      .click();
    await expect.poll(() => deleting).toBe(true);
    await expect(input).toBeVisible();
    await expect(input).toBeDisabled();
    await expect(
      work(page).getByRole('button', { name: 'Saving…', exact: true }),
    ).toBeDisabled();
    await expect(detail(page)).toHaveCount(0);
    expect(creates).toBe(1);
    const receipt = await page.request.get(
      `/api/work-item-requests/${requestId}`,
    );
    expect(receipt.ok()).toBe(true);
    const { item } = (await receipt.json()) as { item: WorkItem };
    expect(item.goal).toBe(goal);
    expect(item.tasks).toHaveLength(0);
    release();
    await expect(detail(page)).toContainText(goal);
    await expect
      .poll(
        async () =>
          (await (await page.request.get(draftUrl)).json()).draft.value,
      )
      .toBeNull();
    await errors.reload();
    await newMatterInRoom(page, room.id);
    await expect(input).toHaveValue('');
    await expect(input).toBeEditable();
    const { items } = await (
      await page.request.get(`/api/rooms/${room.id}/work-items`)
    ).json();
    expect(items.map((value: WorkItem) => value.id)).toEqual([item.id]);
    expect(creates).toBe(1);
    expect(errors.errors).toEqual([]);
  } finally {
    release();
  }
});

for (const global of [false, true]) {
  test(`failed ${global ? 'global' : 'Room'} creation draft cleanup retains the exact request across reload and recovers the committed work without another POST`, async ({
    page,
    browserName,
  }) => {
    const errors = watchPageErrors(page, browserName);
    await signIn(page);
    const room = await createRoom(
      page,
      `Recover work draft ${randomUUID().slice(0, 8)}`,
    );
    await newMatterInRoom(page, room.id, global);
    const { user } = await (await page.request.get('/api/auth/status')).json();
    const draftRoom = global ? '' : room.id;
    const draftKey = `work-item-create:${draftRoom}:manual`;
    const receiptKey = `camp:receipt:${user.id}:work-item-operation:create:${draftRoom}:manual`;
    const draftUrl = `/api/me/drafts/conversation?key=${encodeURIComponent(draftKey)}`;
    const goal = 'Recover this recorded work rather than creating a duplicate.';
    const input = work(page).getByLabel('What needs to happen?', {
      exact: true,
    });
    await input.fill(goal);
    await expect
      .poll(
        async () =>
          (await (await page.request.get(draftUrl)).json()).draft.value?.goal,
      )
      .toBe(goal);
    let creates = 0;
    let body: { requestId: string; goal: string } | undefined;
    page.on('request', (request) => {
      if (
        request.method() === 'POST' &&
        new URL(request.url()).pathname === `/api/rooms/${room.id}/work-items`
      ) {
        creates++;
        body = request.postDataJSON();
      }
    });
    let fail = true;
    await page.route('**/api/me/drafts/conversation', (route) => {
      if (
        fail &&
        route.request().method() === 'DELETE' &&
        route.request().postDataJSON().key === draftKey
      ) {
        return route.fulfill({
          status: 503,
          json: { error: 'The recorded Work draft could not be cleared.' },
        });
      }
      return route.fallback();
    });
    await work(page)
      .getByRole('button', { name: 'Keep track', exact: true })
      .click();
    await expect(
      work(page)
        .getByRole('alert')
        .filter({ hasText: 'The recorded Work draft could not be cleared.' }),
    ).toBeVisible();
    await expect(input).toBeDisabled();
    await expect(detail(page)).toHaveCount(0);
    expect(creates).toBe(1);
    const retained = await page.evaluate(
      (key) => sessionStorage.getItem(key),
      receiptKey,
    );
    expect(retained).not.toBeNull();
    expect(JSON.parse(retained!).value.body).toEqual(body);
    const committed = await page.request.get(
      `/api/work-item-requests/${body!.requestId}`,
    );
    expect(committed.ok()).toBe(true);
    const { item } = (await committed.json()) as { item: WorkItem };
    expect(item.goal).toBe(goal);
    page.once('dialog', (dialog) => dialog.accept());
    await errors.reload();
    await newMatterInRoom(page, global ? '' : room.id, global);
    if (global) await expect(roomFilter(page)).toHaveValue('');
    expect(
      await page.evaluate((key) => sessionStorage.getItem(key), receiptKey),
    ).toBe(retained);
    await expect(
      work(page).getByRole('button', { name: 'Check status', exact: true }),
    ).toBeEnabled();
    await expect(input).toBeDisabled();
    await expect(
      work(page)
        .getByRole('alert')
        .filter({ hasText: 'The recorded Work draft could not be cleared.' }),
    ).toBeVisible();
    fail = false;
    await work(page)
      .getByRole('button', { name: 'Compare Private Drafts', exact: true })
      .click();
    await work(page)
      .getByRole('button', { name: 'Save My Draft', exact: true })
      .click();
    await expect
      .poll(
        async () =>
          (await (await page.request.get(draftUrl)).json()).draft.value,
      )
      .toBeNull();
    await work(page)
      .getByRole('button', { name: 'Check status', exact: true })
      .click();
    await expect(detail(page)).toContainText(goal);
    expect(
      await page.evaluate((key) => sessionStorage.getItem(key), receiptKey),
    ).toBeNull();
    expect(creates).toBe(1);
    await errors.reload();
    await newMatterInRoom(page, room.id, global);
    await expect(input).toHaveValue('');
    await expect(input).toBeEditable();
    const { items } = await (
      await page.request.get(`/api/rooms/${room.id}/work-items`)
    ).json();
    expect(items.map((value: WorkItem) => value.id)).toEqual([item.id]);
    expect(creates).toBe(1);
    expect(errors.errors).toEqual([]);
  });
}

test('confirming recorded work preserves a different private draft explicitly selected during cleanup recovery', async ({
  page,
  browserName,
}) => {
  const errors = watchPageErrors(page, browserName);
  await signIn(page);
  const room = await createRoom(
    page,
    `Keep newer work draft ${randomUUID().slice(0, 8)}`,
  );
  await newMatterInRoom(page, room.id);
  const draftKey = `work-item-create:${room.id}:manual`;
  const draftUrl = `/api/me/drafts/conversation?key=${encodeURIComponent(draftKey)}`;
  const goal = 'This original goal has already been recorded.';
  const input = work(page).getByLabel('What needs to happen?', { exact: true });
  await input.fill(goal);
  await expect
    .poll(
      async () =>
        (await (await page.request.get(draftUrl)).json()).draft.value?.goal,
    )
    .toBe(goal);
  let creates = 0;
  let requestId = '';
  let deletes = 0;
  page.on('request', (request) => {
    if (
      request.method() === 'POST' &&
      new URL(request.url()).pathname === `/api/rooms/${room.id}/work-items`
    ) {
      creates++;
      requestId = request.postDataJSON().requestId;
    }
  });
  await page.route('**/api/me/drafts/conversation', (route) => {
    if (
      route.request().method() === 'DELETE' &&
      route.request().postDataJSON().key === draftKey
    ) {
      deletes++;
      return route.fulfill({
        status: 503,
        json: { error: 'Compare the newer draft before clearing anything.' },
      });
    }
    return route.fallback();
  });
  await work(page)
    .getByRole('button', { name: 'Keep track', exact: true })
    .click();
  await expect(
    work(page)
      .getByRole('alert')
      .filter({ hasText: 'Compare the newer draft before clearing anything.' }),
  ).toBeVisible();
  expect(creates).toBe(1);
  const { item } = (await (
    await page.request.get(`/api/work-item-requests/${requestId}`)
  ).json()) as { item: WorkItem };
  expect(item.goal).toBe(goal);
  const { draft } = await (await page.request.get(draftUrl)).json();
  const newer = {
    goal: 'Keep this different goal for a future matter.',
    completionCriteria: 'A separate deliverable is reviewed.',
  };
  const changed = await mutate(
    page,
    '/me/drafts/conversation',
    {
      key: draftKey,
      revision: draft.revision,
      value: newer,
    },
    'PUT',
  );
  expect(changed.ok()).toBe(true);
  const { draft: chosen } = await changed.json();
  await work(page)
    .getByRole('button', { name: 'Compare Private Drafts', exact: true })
    .click();
  await expect(work(page).locator('.camp-draft-comparison')).toContainText(
    newer.goal,
  );
  await work(page)
    .getByRole('button', { name: 'Use Other Draft', exact: true })
    .click();
  await expect(input).toHaveValue(newer.goal);
  await expect(input).toBeDisabled();
  const failedDeletes = deletes;
  await work(page)
    .getByRole('button', { name: 'Check status', exact: true })
    .click();
  await expect(detail(page)).toContainText(goal);
  expect(creates).toBe(1);
  expect(deletes).toBe(failedDeletes);
  const { draft: preserved } = await (await page.request.get(draftUrl)).json();
  expect(preserved.revision).toBe(chosen.revision);
  expect(preserved.value).toEqual(newer);
  await detail(page)
    .getByRole('button', { name: 'Back to Work', exact: true })
    .click();
  await newMatterInRoom(page, room.id);
  await expect(input).toHaveValue(newer.goal);
  await expect(input).toBeEditable();
  const { items } = await (
    await page.request.get(`/api/rooms/${room.id}/work-items`)
  ).json();
  expect(items.map((value: WorkItem) => value.id)).toEqual([item.id]);
  expect(creates).toBe(1);
  expect(errors.errors).toEqual([]);
});

test('a saved desktop opens Work from the overview and keeps the app icons separate', async ({
  page,
  browserName,
}, info) => {
  const errors = watchPageErrors(page, browserName);
  await page.setViewportSize({ width: 1360, height: 900 });
  await signIn(page, 'desktop');
  const saved = { x: 1260, y: 54 };
  const icons = { 'system:settings': saved };

  await page.route('**/api/bootstrap?clientId=*', async (route) => {
    const response = await route.fetch();
    const bootstrap = await response.json();
    return route.fulfill({
      json: {
        ...bootstrap,
        layout: {
          version: 1,
          windows: [],
          activeWindowId: null,
          icons,
        },
      },
    });
  });
  await errors.reload();
  const start = campDesktop(page).getByRole('button', {
    name: 'New work…',
    exact: true,
  });
  await start.click();
  await expect(roomFilter(page).locator('option:checked')).toHaveText(
    'general',
  );
  await expect(work(page).getByLabel('What needs to happen?')).toBeEditable();
  await work(page)
    .getByRole('button', { name: 'Back to Desktop', exact: true })
    .click();
  await expect(campDesktop(page)).toBeVisible();
  const desktop = page.getByRole('group', {
    name: 'Desktop icons',
    exact: true,
  });
  const settingsIcon = desktop.getByRole('button', {
    name: 'Settings',
    exact: true,
  });
  const discussionIcon = desktop.getByRole('button', {
    name: 'Discussion',
    exact: true,
  });
  await expect(
    desktop.getByRole('button', { name: /^(Work|Inbox|Files)$/ }),
  ).toHaveCount(3);
  await expect(settingsIcon).toHaveCSS('left', `${saved.x}px`);
  await expect(settingsIcon).toHaveCSS('top', `${saved.y}px`);
  await expect(discussionIcon).toBeVisible();
  const a = (await settingsIcon.boundingBox())!;
  const b = (await discussionIcon.boundingBox())!;
  expect(
    a.x + a.width <= b.x ||
      b.x + b.width <= a.x ||
      a.y + a.height <= b.y ||
      b.y + b.height <= a.y,
  ).toBe(true);
  await page.screenshot({ path: info.outputPath('work-saved-desktop.png') });
  await campDesktop(page)
    .getByRole('button', { name: 'Open Work', exact: true })
    .click();
  await expect(work(page)).toHaveClass(/is-active/);
  await expect(
    work(page).getByRole('region', { name: 'Work items', exact: true }),
  ).toBeVisible();
  expect(errors.errors).toEqual([]);
});

test('finding a goal searches previous pages and keeps the draft, filters and exact result', async ({
  page,
}, info) => {
  await signIn(page);
  const room = await createRoom(page, 'Find ' + randomUUID().slice(0, 8));
  const target = await createMatter(page, room.id, 'Audit 100% / 决策记录');
  for (let i = 0; i < 21; i++)
    await createMatter(page, room.id, 'Audit 100 lines ' + i);
  await openApp(page, 'Work');
  await roomFilter(page).selectOption(room.id);
  const draft = work(page).getByLabel('What needs to happen?', { exact: true });
  const goal = '整理本周的决策记录\nKeep the original notes.';
  await draft.fill(goal);
  await expect(draft).toHaveCSS('line-height', '20px');
  await expect(draft).toHaveCSS('background-position', '9px 8px');
  const search = work(page).getByRole('searchbox', { name: 'Find a goal' });
  if (!(await search.isVisible())) {
    const trigger = work(page).getByRole('button', {
      name: 'Show search',
      exact: true,
    });
    await trigger.click();
    await expect(search).toBeFocused();
    await search.fill('Cancel this search');
    await search.press('Escape');
    await expect(trigger).toBeFocused();
    await expect(draft).toHaveValue(goal);
    await trigger.click();
    await expect(search).toHaveValue('');
  }
  await search.fill('100% / 决策');
  await work(page).screenshot({
    path: info.outputPath('work-controls-expanded.png'),
  });
  await search.press('Enter');
  const rows = work(page).locator('[data-work-row]');
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText(target.goal);
  await rows.click();
  await expect(detail(page)).toContainText(target.goal);
  await detail(page).getByRole('button', { name: 'Back to Work' }).click();
  await expect(search).toHaveValue('100% / 决策');
  await viewFilter(page).selectOption('completed');
  await expect(work(page)).toContainText('No matching goals');
  await viewFilter(page).selectOption('mine');
  await expect(rows).toHaveCount(1);
  await work(page).getByRole('button', { name: 'Clear', exact: true }).click();
  await expect(rows).toHaveCount(20);
  await expect(roomFilter(page)).toHaveValue(room.id);
  await expect(draft).toHaveValue(goal);
});
