import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import {
  createRoom,
  library,
  mutate,
  openApp,
  openMessageAction,
  openInboxActivity,
  openRoomMore,
  post,
  signIn,
  roomWorkPage,
  work,
  openWorkAction,
  workspace,
} from './team-helpers';
import { watchPageErrors } from './page-errors';
import { fixtureNotifications } from './fixture-notifications';
import { timelineFixture } from './run-timeline-fixture';
import type {
  WorkItem,
  WorkItemInput,
  WorkActionInput,
} from '../../apps/dashboard/src/features/workitems/api';
import type {
  Agent,
  Run,
} from '../../apps/dashboard/src/features/workspace/api';
import type { Task } from '../../apps/dashboard/src/features/collaboration/api';
import type { SourceEventPage } from '../../apps/dashboard/src/features/source-events/api';
import type { Evaluation } from '../../apps/dashboard/src/features/automation/api';
import type { Memory } from '../../apps/dashboard/src/features/memory/api';

const automation = (page: Page) =>
  workspace(page).getByRole('region', { name: 'Room management', exact: true });
const detail = (page: Page) =>
  work(page).getByRole('region', { name: 'Work item detail', exact: true });

async function openItems(page: Page, roomId: string) {
  await openApp(page, 'Work');
  const panel = work(page);
  await expect(panel).toHaveClass(/is-active/);
  await panel
    .getByRole('combobox', { name: 'View', exact: true })
    .selectOption('all');
  await panel
    .getByRole('combobox', { name: 'Room', exact: true })
    .selectOption(roomId);
}

async function capture(page: Page, scene: string, includeShort = false) {
  const captures = [];
  for (const [size, viewport] of [
    ['desktop', { width: 1440, height: 900 }],
    ['narrow', { width: 390, height: 844 }],
    ...(includeShort
      ? ([['short', { width: 900, height: 480 }]] as const)
      : []),
  ] as const) {
    await page.setViewportSize(viewport);
    await work(page).evaluate((element) => {
      element.scrollTop = 0;
    });
    const geometry = await work(page).evaluate((element) => {
      const box = element.getBoundingClientRect();
      const left = box.left + element.clientLeft;
      const right = left + element.clientWidth;
      const measure = (node: Element) => {
        const rect = node.getBoundingClientRect();
        const style = getComputedStyle(node);
        return {
          tag: node.tagName.toLowerCase(),
          id: node.id,
          className: node.getAttribute('class'),
          label: node.getAttribute('aria-label'),
          left: rect.left,
          right: rect.right,
          width: rect.width,
          clientWidth: node.clientWidth,
          scrollWidth: node.scrollWidth,
          display: style.display,
          position: style.position,
          cssWidth: style.width,
          minWidth: style.minWidth,
          maxWidth: style.maxWidth,
          overflowX: style.overflowX,
          whiteSpace: style.whiteSpace,
        };
      };
      return {
        viewport: { width: innerWidth, height: innerHeight },
        desktopClass: element.closest('.p9-desktop')?.className,
        root: measure(element),
        page: {
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
        },
        contentOverflow: [
          ...element.querySelectorAll(
            '.p9-window-content, .work-app, .work-app-toolbar, .work-app-body, .work-items, .work-item-list, .work-item-detail, .work-item-overview, .work-create',
          ),
        ]
          .map(measure)
          .filter(
            (node) =>
              node.width > 0 &&
              (node.scrollWidth > node.clientWidth + 1 ||
                node.right > right + 1 ||
                node.left < left - 1),
          ),
        overflowing: [...element.querySelectorAll('*')]
          .map(measure)
          .filter(
            (node) =>
              node.width > 0 &&
              (node.right > right + 1 ||
                node.left < left - 1 ||
                node.scrollWidth > node.clientWidth + 1),
          )
          .sort((a, b) => b.right - a.right)
          .slice(0, 40),
      };
    });
    expect(
      geometry.contentOverflow,
      `Work ${scene} ${size} content overflow:\n${JSON.stringify(geometry, null, 2)}`,
    ).toEqual([]);
    expect(geometry.page.scrollWidth).toBeLessThanOrEqual(
      geometry.page.clientWidth + 1,
    );
    const path = test.info().outputPath(`matter-${scene}-${size}.png`);
    await work(page).screenshot({ path });
    captures.push({
      path,
      viewport,
      bounds: await work(page).boundingBox(),
    });
  }
  await writeFile(
    test.info().outputPath(`matter-${scene}.json`),
    JSON.stringify({ synthetic: true, captures }, null, 2) + '\n',
    { mode: 0o600 },
  );
}

async function presentation(
  page: Page,
  reload: (item: WorkItem, agent: Agent) => Promise<void>,
  initial: Partial<WorkItem> = {},
) {
  await signIn(page);
  const room = await createRoom(
    page,
    `Matter fixture ${randomUUID().slice(0, 8)}`,
  );
  const { user } = await (await page.request.get('/api/auth/status')).json();
  const now = new Date().toISOString();
  const expiry = new Date(Date.now() + 30 * 86400000).toISOString();
  const agent: Agent = {
    id: `matter-agent-${randomUUID()}`,
    name: 'Writer',
    handle: 'writer',
    icon: 'document',
    avatar: 'agent-robot-teal-v1',
    instructions: '',
    access: 'write',
    enabled: true,
    revision: 1,
    createdAt: now,
    updatedAt: now,
  };
  let item: WorkItem = {
    currentDecision: null,
    seq: 1,
    id: `matter-${randomUUID()}`,
    roomId: room.id,
    ownerUserId: user.id,
    goal: 'Prepare the customer proposal',
    completionCriteria: '',
    completionMode: 'human',
    status: 'open',
    revision: 1,
    expiresAt: expiry,
    budget: {
      maxEvaluations: 12,
      maxTasks: 4,
      maxModelRequests: 96,
      maxActions: 16,
      maxFollowUps: 8,
    },
    usage: {
      evaluations: 0,
      tasks: 0,
      modelRequests: 0,
      reservedModelRequests: 0,
      actions: 0,
      followUps: 0,
    },
    evidence: [],
    tasks: [],
    decisions: [],
    timers: [],
    actions: [],
    watches: [],
    createdAt: now,
    updatedAt: now,
    ...initial,
  };
  await page.route('**/api/agents', (route) =>
    route.fulfill({ json: { agents: [agent] } }),
  );
  await page.route(`**/api/rooms/${room.id}/members`, (route) =>
    route.fulfill({ json: { members: [agent] } }),
  );
  await page.route('**/api/workspace/status', (route) =>
    route.fulfill({
      json: {
        available: true,
        reason: '',
        budget: { maxTokens: 4096, maxSteps: 8, timeoutSeconds: 180 },
        maxConcurrent: 2,
      },
    }),
  );
  await page.route(`**/api/rooms/${room.id}/work-item-defaults*`, (route) =>
    route.fulfill({
      json: {
        defaults: {
          budget: item.budget,
          expiresAt: expiry,
          participantAgentIds: [agent.id],
          firstAgentId: agent.id,
          execution: { maxTurns: 6, maxModelRequests: 24 },
        },
      },
    }),
  );
  await page.route(`**/api/rooms/${room.id}/work-execution?*`, (route) =>
    route.fulfill({ json: {} }),
  );
  await page.route('**/api/work-items?*', (route) =>
    route.fulfill({
      json: {
        items: [
          {
            ...item,
            roomName: room.name,
            needsYou: Boolean(item.currentDecision),
          },
        ],
        nextCursor: '',
        hasMore: false,
      },
    }),
  );
  await page.route(`**/api/work-items/${item.id}?view=current`, (route) =>
    route.fulfill({ json: { item } }),
  );
  await page.route(
    `**/api/rooms/${room.id}/work-items/${item.id}/result-reviews?*`,
    (route) =>
      route.fulfill({
        json: { currentVersion: true, canRequest: false, reviews: {} },
      }),
  );
  await page.route(`**/api/work-items/${item.id}/history/*?*`, (route) => {
    const kind = new URL(route.request().url()).pathname.split('/').at(-1) as
      'evidence' | 'decisions' | 'tasks' | 'timers' | 'actions';
    return route.fulfill({ json: { items: item[kind], nextCursor: '' } });
  });
  await reload(item, agent);
  return {
    room,
    agent,
    get item() {
      return item;
    },
    setItem(change: Partial<WorkItem>) {
      item = { ...item, ...change };
    },
    async open() {
      await openItems(page, room.id);
      await work(page).locator(`[data-work-row="${item.id}"]`).click();
      await expect(detail(page)).toBeVisible();
    },
  };
}

test('Work Records opens only the selected category and preserves reading state @work-loop', async ({
  page,
  browserName,
}) => {
  const errors = watchPageErrors(page, browserName);
  const date = '2026-11-22T09:00:00Z';
  const evidenceId = `room:${randomUUID()}`;
  const contextText =
    'The owner approved the sample.\nCheck the operations log.';
  const value = await presentation(page, errors.reload, {
    evidence: [{ eventId: evidenceId, kind: 'room.message', createdAt: date }],
    tasks: [
      {
        id: 'session',
        status: 'completed',
        summary: 'Prepared the sample.',
        createdAt: date,
      },
    ],
    timers: [
      {
        id: 'reminder',
        status: 'pending',
        condition: 'Check the operations log.',
        dueAt: date,
      },
    ],
    actions: [
      {
        id: 'notification',
        kind: 'inbox',
        status: 'delivered',
        body: 'The list is ready.',
        createdAt: date,
      },
    ],
  });
  const historyKinds = new Set<string>();
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith(`/api/work-items/${value.item.id}/history/`))
      historyKinds.add(path.split('/').at(-1)!);
  });
  let originalReads = 0;
  await page.route(
    `**/api/automation-events/${encodeURIComponent(evidenceId)}`,
    (route) => {
      originalReads++;
      if (originalReads === 1)
        return route.fulfill({
          status: 503,
          json: { error: 'Original unavailable.' },
        });
      return route.fulfill({
        json: {
          event: {
            content: contextText,
            actorLogin: 'Fixture owner',
            occurredAt: date,
          },
        },
      });
    },
  );
  await value.open();
  expect([...historyKinds]).toEqual([]);
  await openWorkAction(page, 'Records');
  const records = detail(page).getByRole('region', { name: 'Work records' });
  const tab = (name: string) => records.getByRole('tab', { name, exact: true });
  const panel = (name: string) =>
    records.getByRole('tabpanel', { name, exact: true });
  await expect(panel('Decisions')).toContainText('No decisions recorded.');
  expect([...historyKinds]).toEqual(['decisions']);

  await tab('Decisions').focus();
  await tab('Decisions').press('ArrowRight');
  await expect(tab('Context')).toBeFocused();
  await expect(tab('Context')).toHaveAttribute('aria-selected', 'true');
  const context = panel('Context');
  const source = context.locator('summary').filter({ hasText: 'Room message' });
  const originalNote = source.locator('..').locator('.work-record-text');
  await expect(source).toBeVisible();
  expect([...historyKinds]).toEqual(['decisions', 'evidence']);
  expect(originalReads).toBe(0);
  await tab('Context').press('Tab');
  await expect(context).toBeFocused();
  await source.press('Enter');
  await expect(context.getByRole('alert')).toContainText(
    'Original unavailable.',
  );
  await context.getByRole('button', { name: 'Retry Original' }).click();
  await expect(
    context.getByText('Fixture owner', { exact: false }),
  ).toBeVisible();
  await expect(originalNote).toHaveText(contextText);
  await expect(source).toContainText('Room message');

  await tab('Sessions').click();
  await expect(panel('Sessions')).toContainText('Work completed');
  await expect(panel('Sessions')).toContainText('Prepared the sample.');
  await tab('Reminders').click();
  await expect(panel('Reminders')).toContainText('Scheduled');
  await expect(panel('Reminders').locator('time:visible')).toHaveAttribute(
    'datetime',
    date,
  );
  await tab('Actions').click();
  await expect(panel('Actions')).toContainText('Inbox notification');
  await expect(panel('Actions')).toContainText('Delivered');
  await tab('Actions').press('ArrowRight');
  await expect(tab('Decisions')).toBeFocused();
  await tab('Decisions').press('ArrowRight');
  await expect(source.locator('..')).toHaveAttribute('open');
  await expect(originalNote).toBeVisible();
  expect([...historyKinds]).toEqual([
    'decisions',
    'evidence',
    'tasks',
    'timers',
    'actions',
  ]);
  expect(errors.errors).toEqual([]);
});

test('Work scheduling shows the linked rule’s authority @work-loop', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-11-22T09:00:00Z'));
  const policy = { enabled: true, mode: 'auto' };
  const value = await presentation(
    page,
    async (item, agent) => {
      await page.route(
        `**/api/rooms/${item.roomId}/automation-policies`,
        (route) =>
          route.fulfill({
            json: {
              policies: [
                {
                  ...policy,
                  participantAgentIds: [agent.id],
                  firstAgentId: agent.id,
                  maxTurns: 4,
                  maxModelRequests: 12,
                  id: item.policyId,
                  roomId: item.roomId,
                  sourceId: 'room',
                  ownerUserId: item.ownerUserId,
                },
              ],
            },
          }),
      );
      await page.reload();
    },
    {
      goal: 'Summarize weekly customer feedback',
      policyId: 'feedback-follow-up',
    },
  );
  await value.open();
  await detail(page)
    .getByRole('button', { name: 'Start work…', exact: true })
    .click();
  await expect(
    detail(page).getByText('Up to 4 turns · 12 model requests', {
      exact: true,
    }),
  ).toBeVisible();
  await page.reload();

  const openFollowUp = async () => {
    await value.open();
    await openWorkAction(page, 'Schedule follow-up…');
    return detail(page).getByLabel('Follow up at', { exact: true });
  };
  const followUpTime = await openFollowUp();
  await expect(followUpTime).toHaveAccessibleDescription(
    'The linked rule can resume work when due.',
  );
  await followUpTime.fill('2026-11-24T09:00');
  await detail(page)
    .getByLabel('Waiting for (optional)', { exact: true })
    .fill('This week’s feedback is ready.');
  await expect(
    detail(page).getByRole('button', {
      name: 'Schedule follow-up',
      exact: true,
    }),
  ).toBeEnabled();
  await detail(page).screenshot({
    path: test.info().outputPath('work-scheduling.png'),
  });

  policy.mode = 'observe';
  await page.reload();
  await expect(await openFollowUp()).toHaveAccessibleDescription(
    'The linked rule can only assess the follow-up.',
  );

  policy.enabled = false;
  await page.reload();
  await expect(await openFollowUp()).toHaveAccessibleDescription(
    'The linked rule is off.',
  );

  value.setItem({ policyId: undefined });
  await page.reload();
  await value.open();
  await openWorkAction(page, 'Set reminder…');
  await expect(
    detail(page).getByLabel('Remind me at', { exact: true }),
  ).toHaveAccessibleDescription('The reminder will appear in your Inbox.');
  await expect(
    detail(page).getByRole('button', { name: 'Save reminder', exact: true }),
  ).toBeVisible();
});

test('starting Work waits for the selected Runner check while recording stays available', async ({
  page,
}, info) => {
  const value = await presentation(page, async () => {
    await page.reload();
  });
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let attempts = 0;
  let checked = 0;
  page.on('request', (request) => {
    if (
      request.method() === 'POST' &&
      new URL(request.url()).pathname ===
        `/api/rooms/${value.room.id}/work-items`
    )
      attempts++;
  });
  await page.route(
    `**/api/rooms/${value.room.id}/work-execution?*`,
    async (route) => {
      const query = new URL(route.request().url()).searchParams;
      expect(query.getAll('agentId')).toEqual([value.agent.id]);
      checked++;
      if (query.get('completion') === 'human')
        return route.fulfill({ json: {} });
      await held;
      return route.fulfill({
        json: {
          issue: {
            code: 'runner_unavailable',
            message:
              'Writer — Update the selected Runner to support automatic Work completion, or choose human confirmation.',
          },
        },
      });
    },
  );
  try {
    await openItems(page, value.room.id);
    const win = work(page);
    await openWorkAction(page, 'New work…');
    const form = win.getByRole('form', { name: 'New work', exact: true });
    const start = form.getByRole('button', { name: 'Start work', exact: true });
    const record = form.getByRole('button', {
      name: 'Keep track',
      exact: true,
    });
    const goal = form.getByLabel('What needs to happen?', { exact: true });
    await expect(start).toHaveCount(0);
    await expect(form.locator('.work-grant')).toHaveCount(0);
    expect(checked).toBe(0);
    await form.getByRole('checkbox', { name: 'Delegate to AI' }).check();
    await expect(
      form.getByText('Checking Runner access…', { exact: true }),
    ).toBeVisible();
    await goal.fill('Draft a handoff');
    await expect(start).toBeDisabled();
    await expect(record).toBeEnabled();
    await goal.fill('Draft a handoff for the next shift');
    expect(checked).toBe(1);
    await form.dispatchEvent('submit');
    expect(attempts).toBe(0);
    release();
    await expect(form.getByText(/Update the selected Runner/)).toBeVisible();
    await expect(start).toBeDisabled();
    await expect(record).toBeEnabled();
    await expect(record).toHaveClass(/p9-default/);
    await expect(record).toHaveAccessibleDescription(
      'Keep track saves the goal without starting an Agent.',
    );
    await form
      .getByRole('button', { name: 'Open Runners', exact: true })
      .click();
    await expect(page.locator('[data-window-id="runners:main"]')).toHaveClass(
      /is-active/,
    );
    await openApp(page, 'Work');
    await expect(goal).toHaveValue('Draft a handoff for the next shift');
    await win.screenshot({ path: info.outputPath('work-runner-access.png') });
    await form.getByText('Delivery', { exact: true }).click();
    await form.getByLabel('Completion', { exact: true }).selectOption('human');
    await expect(start).toBeEnabled();
    await expect(form.getByText(/Update the selected Runner/)).toHaveCount(0);
    expect(attempts).toBe(0);
  } finally {
    release();
    await page.unrouteAll({ behavior: 'wait' });
  }
});

test('a recorded matter recovers uncertain writes, answers judgment and closes with human confirmation', async ({
  page,
  browserName,
}) => {
  const errors = watchPageErrors(page, browserName);
  await signIn(page);
  const room = await createRoom(
    page,
    `Human confirmation ${randomUUID().slice(0, 8)}`,
  );
  await openItems(page, room.id);
  await openWorkAction(page, 'New work…');
  await work(page)
    .getByLabel('What needs to happen?', { exact: true })
    .fill('Confirm the customer’s acceptance');
  await expect(
    work(page).getByRole('button', { name: 'Start work', exact: true }),
  ).toHaveCount(0);
  let creates = 0;
  await page.route(`**/api/rooms/${room.id}/work-items`, async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    creates++;
    expect(route.request().postDataJSON().start).toBe(false);
    expect((await route.fetch()).ok()).toBe(true);
    return route.abort('failed');
  });
  await work(page)
    .getByRole('button', { name: 'Keep track', exact: true })
    .click();
  await expect(
    work(page).getByRole('button', { name: 'Check status', exact: true }),
  ).toBeVisible();
  await expect(
    work(page).getByLabel('What needs to happen?', { exact: true }),
  ).toBeDisabled();
  await capture(page, 'uncertain-record');
  await work(page)
    .getByRole('button', { name: 'Back to Work', exact: true })
    .click();
  await openApp(page, 'Discussion');
  await openItems(page, room.id);
  await openWorkAction(page, 'New work…');
  await work(page)
    .getByRole('button', { name: 'Check status', exact: true })
    .click();
  await expect(detail(page)).toBeVisible();
  expect(creates).toBe(1);
  const { items } = await roomWorkPage(page, room.id);
  expect(items).toHaveLength(1);
  const id = items[0].id;
  const { item: recorded } = await (
    await page.request.get(`/api/work-items/${id}`)
  ).json();
  expect(recorded.completionMode).toBe('human');
  expect(recorded.tasks).toHaveLength(0);
  const asked = await mutate(
    page,
    `/work-items/${id}/actions/request_judgment`,
    {
      requestId: randomUUID(),
      revision: items[0].revision,
      comment: 'The customer response needs confirmation.',
      question: 'Has the customer accepted the proposal?',
    },
  );
  expect(asked.ok()).toBe(true);
  await expect(
    detail(page).getByRole('heading', {
      name: 'Has the customer accepted the proposal?',
      exact: true,
    }),
  ).toBeVisible();
  await detail(page)
    .getByLabel('Your answer', { exact: true })
    .fill('Yes. 客户确认。');
  let answers = 0;
  await page.route(`**/api/work-items/${id}/actions/answer`, async (route) => {
    answers++;
    expect((await route.fetch()).ok()).toBe(true);
    return route.abort('failed');
  });
  await detail(page)
    .getByRole('button', { name: 'Send answer', exact: true })
    .click();
  await expect(
    detail(page).getByRole('button', { name: 'Check status', exact: true }),
  ).toBeVisible();
  await detail(page)
    .getByRole('button', { name: 'Check status', exact: true })
    .click();
  expect(answers).toBe(1);
  await expect(
    detail(page).getByLabel('Your answer', { exact: true }),
  ).toHaveCount(0);
  await expect(
    detail(page).getByRole('region', { name: 'Answer received' }),
  ).toContainText('Yes. 客户确认。');
  await detail(page).getByRole('button', { name: 'Mark done…' }).click();
  await detail(page)
    .getByRole('form', { name: 'Next step', exact: true })
    .getByLabel('Note (optional)', { exact: true })
    .fill('The owner checked the customer’s confirmation.');
  await detail(page)
    .getByRole('button', { name: 'Mark done', exact: true })
    .click();
  await expect(
    detail(page)
      .locator('.work-item-heading')
      .getByText('Completed', { exact: true }),
  ).toBeVisible();
  await expect(
    detail(page).getByRole('form', { name: 'Next step', exact: true }),
  ).toHaveCount(0);
  const completed = (await (
    await page.request.get(`/api/work-items/${id}`)
  ).json()) as { item: WorkItem };
  expect(completed.item.tasks).toHaveLength(0);
  expect(completed.item.evidence.length).toBeGreaterThan(0);
  const overview = detail(page).locator('.work-item-overview');
  await expect(overview.getByText(/^Marked complete · /)).toBeVisible();
  await expect(
    overview.getByText('The owner checked the customer’s confirmation.', {
      exact: true,
    }),
  ).toBeVisible();
  await expect(overview.locator('time')).toHaveAttribute(
    'datetime',
    completed.item.decisions.find((decision) => decision.kind === 'complete')!
      .createdAt,
  );
  await expect(
    overview.getByRole('region', { name: 'Work result', exact: true }),
  ).toHaveCount(0);
  await capture(page, 'completed-overview');
  let historyReads = 0;
  let allowRecovery = false;
  let recoverHistory!: () => void;
  const recovery = new Promise<void>((resolve) => {
    recoverHistory = resolve;
  });
  await page.route(
    `**/api/work-items/${id}/history/decisions?*`,
    async (route) => {
      historyReads++;
      // A background refresh may supersede the first failed read. Keep the
      // failure until manual retry, rather than counting requests.
      if (!allowRecovery)
        return route.fulfill({
          status: 503,
          json: { error: 'Decision history is temporarily unavailable.' },
        });
      await recovery;
      return route.fallback();
    },
  );
  try {
    await openWorkAction(page, 'Records');
    await expect(
      detail(page).getByRole('tab', { name: 'Decisions', exact: true }),
    ).toHaveAttribute('aria-selected', 'true');
    await expect(
      detail(page)
        .getByRole('region', { name: 'Decisions', exact: true })
        .locator('summary'),
    ).toHaveCount(0);
    await expect(
      detail(page).getByRole('button', {
        name: 'Retry Decisions',
        exact: true,
      }),
    ).toBeVisible();
    const beforeUpdate = historyReads;
    expect(
      (
        await mutate(page, `/rooms/${room.id}/messages`, {
          requestId: randomUUID(),
          content: 'An unrelated Room update must retain history recovery.',
        })
      ).ok(),
    ).toBe(true);
    // Unrelated Room activity preserves history. Foreground recovery rechecks
    // the retained read and must keep its error until an accepted retry.
    await page.evaluate(() =>
      document.dispatchEvent(new Event('visibilitychange')),
    );
    await expect.poll(() => historyReads).toBeGreaterThan(beforeUpdate);
    await expect(
      detail(page).getByRole('button', {
        name: 'Retry Decisions',
        exact: true,
      }),
    ).toBeVisible();
    const beforeRetry = historyReads;
    allowRecovery = true;
    await detail(page)
      .getByRole('button', { name: 'Retry Decisions', exact: true })
      .click();
    await expect.poll(() => historyReads).toBeGreaterThan(beforeRetry);
    await expect(
      detail(page).getByRole('button', {
        name: 'Retry Decisions',
        exact: true,
      }),
    ).toBeVisible();
    recoverHistory();
    await expect(
      detail(page).getByRole('button', {
        name: 'Retry Decisions',
        exact: true,
      }),
    ).toHaveCount(0);
    await openWorkAction(page, 'Refresh');
    await expect(
      detail(page)
        .getByRole('region', { name: 'Decisions', exact: true })
        .getByText('The owner checked the customer’s confirmation.', {
          exact: true,
        }),
    ).toBeVisible();
    await capture(page, 'completed-human');
  } finally {
    recoverHistory();
  }
  await detail(page)
    .getByRole('button', { name: 'Back to item', exact: true })
    .click();
  await detail(page)
    .getByRole('button', { name: 'Back to Work', exact: true })
    .click();
  await work(page)
    .getByLabel('View', { exact: true })
    .selectOption({ label: 'Completed' });
  await expect(
    work(page)
      .getByRole('button')
      .filter({ hasText: 'Confirm the customer’s acceptance' }),
  ).toBeVisible();
  expect(errors.errors).toEqual([]);
});

test('personal rule preview stays off and a manual series can pause and end without a Runner', async ({
  page,
  browserName,
}) => {
  const errors = watchPageErrors(page, browserName);
  await signIn(page);
  const room = await createRoom(page, `Personal ${randomUUID().slice(0, 8)}`);
  await openItems(page, room.id);
  await work(page)
    .getByRole('button', { name: 'More work list actions' })
    .click();
  await page
    .getByRole('menuitem', { name: `Rules in ${room.name}…`, exact: true })
    .click();
  const settings = automation(page);
  await settings.getByRole('button', { name: 'Use stock template' }).click();
  await expect(
    settings.getByRole('radio', { name: 'Off', exact: true }),
  ).toBeChecked();
  await expect(settings.getByText(/23 badges needed/)).toContainText(
    `${room.name}/restock.md`,
  );
  await settings.getByRole('button', { name: 'Save Policy' }).click();
  await expect(settings.getByText('Saved · Revision 1')).toBeVisible();
  await openApp(page, 'Work');
  await expect(work(page)).toHaveClass(/is-active/);
  await openWorkAction(page, 'New work…');
  await work(page)
    .getByLabel('What needs to happen?', { exact: true })
    .fill('Count the remaining badges.');
  await work(page)
    .getByRole('button', { name: 'Keep track', exact: true })
    .click();
  const panel = detail(page);
  const click = async (name: string) =>
    panel.getByRole('button', { name, exact: true }).click();
  await click('Set reminder…');
  const date = await page.evaluate(() => {
    const future = new Date(Date.now() + 86400000);
    return new Date(future.getTime() - future.getTimezoneOffset() * 60000)
      .toISOString()
      .slice(0, 16);
  });
  await panel.getByLabel('Remind me at', { exact: true }).fill(date);
  await panel.getByRole('combobox', { name: 'Repeat' }).selectOption('weekly');
  await expect(panel.getByText(/Next dates/)).toBeVisible();
  await click('Save reminder');
  await click('Pause reminders');
  await expect(panel.getByText('Weekly · Paused')).toBeVisible();
  await click('Resume reminders');
  await expect(panel.getByText('Weekly · Scheduled')).toBeVisible();
  await click('End reminders');
  await click('Mark done…');
  await click('Mark done');
  await expect(panel.getByText('Completed', { exact: true })).toBeVisible();
  expect(errors.errors).toEqual([]);
});

test('message follow-up links the original and future replies in one recorded matter', async ({
  page,
  browserName,
}) => {
  const errors = watchPageErrors(page, browserName);
  await signIn(page);
  const room = await createRoom(
    page,
    `Follow replies ${randomUUID().slice(0, 8)}`,
  );
  const text = 'Please confirm the customer’s release acceptance.';
  const posted = await mutate(page, `/rooms/${room.id}/messages`, {
    requestId: randomUUID(),
    content: text,
    postOnly: true,
  });
  expect(posted.ok()).toBe(true);
  const { message } = await posted.json();
  await openRoomMore(page, 'Activity…');
  const activityEvent = automation(page)
    .locator('.automation-event-list > li')
    .filter({ hasText: text });
  await activityEvent.getByText('Details', { exact: true }).click();
  await activityEvent
    .getByRole('button', { name: 'Track Work Item…', exact: true })
    .click();
  await expect(
    work(page).getByRole('checkbox', {
      name: 'Follow replies',
      exact: true,
    }),
  ).toBeChecked();
  await openApp(page, 'Discussion');
  await workspace(page)
    .getByRole('button', { name: 'Discussion', exact: true })
    .click();
  const source = workspace(page).locator(`[data-message-id="${message.id}"]`);
  await openMessageAction(page, source, 'Follow up…');
  await expect(
    work(page).getByLabel('What needs to happen?', { exact: true }),
  ).toHaveValue(text);
  await expect(
    work(page).getByRole('checkbox', { name: 'Follow replies', exact: true }),
  ).toBeChecked();
  await work(page)
    .getByLabel('What needs to happen?', { exact: true })
    .fill('Follow the release acceptance');
  await work(page)
    .getByRole('button', { name: 'Keep track', exact: true })
    .click();
  await expect(detail(page)).toBeVisible();
  const list = await roomWorkPage(page, room.id);
  const { item } = (await (
    await page.request.get(`/api/work-items/${list.items[0].id}`)
  ).json()) as { item: WorkItem };
  expect(item.tasks).toHaveLength(0);
  expect(item.evidence).toHaveLength(1);
  expect(item.watches).toEqual([
    expect.objectContaining({
      sourceId: 'room',
      threadKey: expect.stringContaining(message.id),
      enabled: true,
    }),
  ]);
  expect(
    (
      await mutate(page, `/rooms/${room.id}/messages`, {
        requestId: randomUUID(),
        content: 'An unrelated Room note.',
        postOnly: true,
      })
    ).ok(),
  ).toBe(true);
  expect(
    (
      await mutate(page, `/rooms/${room.id}/messages`, {
        requestId: randomUUID(),
        content: 'The customer accepted this release.',
        threadRootId: message.id,
      })
    ).ok(),
  ).toBe(true);
  await expect
    .poll(
      async () =>
        (await (await page.request.get(`/api/work-items/${item.id}`)).json())
          .item.evidence.length,
    )
    .toBe(2);
  await Promise.all([
    page.waitForResponse(
      (response) =>
        response.url().endsWith(`/api/work-items/${item.id}?view=current`) &&
        response.request().method() === 'GET',
    ),
    openWorkAction(page, 'Refresh'),
  ]);
  await openWorkAction(page, 'Linked conversations…');
  await expect(
    detail(page).getByText('Replies to the original message', { exact: true }),
  ).toBeVisible();
  await openWorkAction(page, 'Allowance and access…');
  const allowance = detail(page).getByRole('form', {
    name: 'Work allowance',
    exact: true,
  });
  let failAllowanceDraft = true;
  await page.route('**/api/me/drafts/conversation', (route) => {
    if (
      route.request().method() !== 'PUT' ||
      route.request().postDataJSON().key !== `work-item-allowance:${item.id}` ||
      !failAllowanceDraft
    )
      return route.fallback();
    return route.fulfill({
      status: 503,
      json: { error: 'The allowance draft could not be saved.' },
    });
  });
  await allowance.getByLabel('Sessions', { exact: true }).fill('5');
  await expect(
    detail(page).getByText('The allowance draft could not be saved.', {
      exact: true,
    }),
  ).toBeVisible();
  await detail(page)
    .getByRole('button', { name: 'Back to item', exact: true })
    .click();
  await expect(allowance).toBeHidden();
  await detail(page)
    .getByRole('button', { name: 'Back to Work', exact: true })
    .click();
  await expect(detail(page)).toBeVisible();
  await expect(
    detail(page).getByRole('button', { name: 'Review allowance', exact: true }),
  ).toBeVisible();
  failAllowanceDraft = false;
  await detail(page)
    .getByRole('button', { name: 'Review allowance', exact: true })
    .click();
  await expect(
    detail(page).getByRole('button', { name: 'Back to Work', exact: true }),
  ).toBeHidden();
  await expect(
    detail(page).getByRole('form', { name: 'Work allowance', exact: true }),
  ).toBeVisible();
  await expect(allowance.getByLabel('Sessions', { exact: true })).toHaveValue(
    '5',
  );
  await detail(page)
    .getByRole('button', { name: 'Compare Private Drafts', exact: true })
    .click();
  await detail(page)
    .getByRole('button', { name: 'Save My Draft', exact: true })
    .click();
  await expect(
    detail(page).getByText('The allowance draft could not be saved.', {
      exact: true,
    }),
  ).toHaveCount(0);
  const useCurrent = allowance.getByRole('button', {
    name: 'Use current limits version',
    exact: true,
  });
  if (await useCurrent.isVisible()) await useCurrent.click();
  await expect(
    allowance.getByRole('button', { name: 'Save allowance', exact: true }),
  ).toBeEnabled();
  const changed = page.waitForResponse(
    (response) =>
      response.url().endsWith(`/api/work-items/${item.id}/actions/authorize`) &&
      response.request().method() === 'POST',
  );
  await allowance
    .getByRole('button', { name: 'Save allowance', exact: true })
    .click();
  const changedResponse = await changed;
  if (changedResponse.status() === 409) {
    await allowance
      .getByRole('button', { name: 'Use current limits version', exact: true })
      .click();
    await expect(allowance.getByLabel('Sessions', { exact: true })).toHaveValue(
      '5',
    );
    await allowance
      .getByRole('button', { name: 'Save allowance', exact: true })
      .click();
  } else expect(changedResponse.ok()).toBe(true);
  await expect
    .poll(
      async () =>
        (await (await page.request.get(`/api/work-items/${item.id}`)).json())
          .item.budget.maxTasks,
    )
    .toBe(5);
  await openWorkAction(page, 'Set reminder…');
  const reminders: WorkActionInput[] = [];
  page.on('request', (request) => {
    if (
      request.method() === 'POST' &&
      request.url().endsWith(`/api/work-items/${item.id}/actions/wait`)
    )
      reminders.push(request.postDataJSON() as WorkActionInput);
  });
  const condition = 'A customer acceptance arrives.';
  await detail(page)
    .getByLabel('Waiting for (optional)', { exact: true })
    .fill(condition);
  const reminderTime = detail(page).getByLabel('Remind me at', { exact: true });
  const saveReminder = detail(page).getByRole('button', {
    name: 'Save reminder',
    exact: true,
  });
  await expect(reminderTime).toHaveValue('');
  await expect(saveReminder).toBeDisabled();
  await reminderTime.press('Enter');
  expect(reminders).toHaveLength(0);
  const beforeReminder = (await (
    await page.request.get(`/api/work-items/${item.id}`)
  ).json()) as { item: WorkItem };
  expect(beforeReminder.item.timers).toHaveLength(0);
  await detail(page)
    .getByRole('button', { name: 'Back to item', exact: true })
    .click();
  await openWorkAction(page, 'Set reminder…');
  await expect(
    detail(page).getByLabel('Waiting for (optional)', { exact: true }),
  ).toHaveValue(condition);
  await expect(saveReminder).toBeDisabled();
  const due = await page.evaluate(() => {
    const date = new Date(Date.now() + 3000);
    return new Date(date.getTime() - date.getTimezoneOffset() * 60000)
      .toISOString()
      .slice(0, 19)
      .replace(/:00$/, '');
  });
  await reminderTime.fill(due);
  await expect(saveReminder).toBeEnabled();
  await saveReminder.click();
  await expect
    .poll(
      async () =>
        (await (await page.request.get(`/api/work-items/${item.id}`)).json())
          .item.status,
    )
    .toBe('needs_attention');
  await expect
    .poll(async () => {
      const saved = (await (
        await page.request.get(`/api/work-items/${item.id}`)
      ).json()) as { item: WorkItem };
      return (
        saved.item.timers.length === 1 &&
        saved.item.timers[0].status === 'fired'
      );
    })
    .toBe(true);
  expect(reminders).toHaveLength(1);
  expect(reminders[0]).toMatchObject({ waitCondition: condition });
  expect(reminders[0].resumeAt).toBeTruthy();
  await Promise.all([
    page.waitForResponse(
      (response) =>
        response.url().endsWith(`/api/work-items/${item.id}?view=current`) &&
        response.request().method() === 'GET',
    ),
    openWorkAction(page, 'Refresh'),
  ]);
  await expect(
    detail(page).getByRole('button', { name: 'Back to Work', exact: true }),
  ).toBeVisible();
  await openWorkAction(page, 'Set reminder…');
  const unsentCondition = 'Keep this unfinished follow-up reminder.';
  await detail(page)
    .getByLabel('Waiting for (optional)', { exact: true })
    .fill(unsentCondition);
  const activity = await openInboxActivity(page);
  await activity
    .getByRole('button')
    .filter({ hasText: 'Follow the release acceptance' })
    .filter({ hasText: room.name })
    .click();
  await expect(
    detail(page).getByRole('heading', {
      name: 'Follow the release acceptance',
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    detail(page).getByRole('button', { name: 'Back to Inbox', exact: true }),
  ).toBeVisible();
  await expect(
    detail(page).getByLabel('Manage work', { exact: true }),
  ).toBeHidden();
  await expect(reminderTime).toBeHidden();
  await openWorkAction(page, 'Set reminder…');
  await expect(
    detail(page).getByLabel('Waiting for (optional)', { exact: true }),
  ).toHaveValue(unsentCondition);
  expect(reminders).toHaveLength(1);
  await openWorkAction(page, 'Allowance and access…');
  failAllowanceDraft = true;
  const privateNote = 'Keep this allowance note after the work is completed.';
  await allowance
    .getByLabel('Note (optional)', { exact: true })
    .fill(privateNote);
  await expect(
    detail(page)
      .getByRole('alert')
      .filter({ hasText: 'The allowance draft could not be saved.' }),
  ).toBeVisible();
  await detail(page)
    .getByRole('button', { name: 'Back to item', exact: true })
    .click();
  await expect(allowance).toBeHidden();
  const current = (await (
    await page.request.get(`/api/work-items/${item.id}`)
  ).json()) as { item: WorkItem };
  const externallyCompleted = await mutate(
    page,
    `/work-items/${item.id}/actions/complete`,
    {
      requestId: randomUUID(),
      revision: current.item.revision,
      comment: 'The owner confirmed completion in another session.',
    },
  );
  expect(externallyCompleted.ok()).toBe(true);
  await openWorkAction(page, 'Refresh');
  await expect(
    detail(page)
      .locator('.work-item-heading')
      .getByText('Completed', { exact: true }),
  ).toBeVisible();
  await expect(
    detail(page)
      .getByRole('alert')
      .filter({ hasText: 'The allowance draft could not be saved.' }),
  ).toBeVisible();
  await detail(page)
    .getByRole('button', { name: 'Back to Inbox', exact: true })
    .click();
  await expect(detail(page)).toBeVisible();
  await expect(
    detail(page).getByRole('button', { name: 'Review allowance', exact: true }),
  ).toBeVisible();
  await expect(
    detail(page)
      .locator('button:enabled:visible')
      .filter({
        hasText: /^(Save allowance|Start work…|Mark done…|Stop work)$/,
      }),
  ).toHaveCount(0);
  failAllowanceDraft = false;
  await detail(page)
    .getByRole('button', { name: 'Review allowance', exact: true })
    .click();
  const recoveredAllowance = detail(page).getByRole('region', {
    name: 'Allowance and access',
    exact: true,
  });
  const recoveredNote = recoveredAllowance.getByRole('textbox', {
    name: 'Note (optional)',
    exact: true,
  });
  await expect(recoveredAllowance).toBeVisible();
  await expect(recoveredNote).toBeVisible();
  await expect(recoveredNote).toHaveValue(privateNote);
  await expect(recoveredNote).toBeDisabled();
  await expect(
    recoveredAllowance.getByRole('button', {
      name: 'Save allowance',
      exact: true,
    }),
  ).toBeDisabled();
  await detail(page)
    .getByRole('button', { name: 'Compare Private Drafts', exact: true })
    .click();
  await detail(page)
    .getByRole('button', { name: 'Save My Draft', exact: true })
    .click();
  await expect(
    detail(page)
      .getByRole('alert')
      .filter({ hasText: 'The allowance draft could not be saved.' }),
  ).toHaveCount(0);
  await detail(page)
    .getByRole('button', { name: 'Back to Inbox', exact: true })
    .click();
  await expect(detail(page)).toHaveCount(0);
  expect(errors.errors).toEqual([]);
});

test('starting work freezes the actual finite grant and recovers the same request after navigation', async ({
  page,
  browserName,
}) => {
  const errors = watchPageErrors(page, browserName);
  const policyId = 'fixture-rule';
  const value = await presentation(page, async (item, agent) => {
    const policy = {
      id: policyId,
      roomId: item.roomId,
      sourceId: 'room',
      revision: 3,
      ownerUserId: item.ownerUserId,
      enabled: true,
      mode: 'auto',
      rules: 'Follow customer replies.',
      allowedActorIds: [item.ownerUserId],
      participantAgentIds: [agent.id],
      firstAgentId: agent.id,
      maxTurns: 4,
      maxModelRequests: 12,
      dailyEvaluations: 12,
      dailyTasks: 4,
      allowAnswers: false,
      allowComments: false,
      credentialConfigured: false,
      startAfter: 0,
    };
    // The Room composer can read the shared policy list during reload.
    await page.route(
      `**/api/rooms/${item.roomId}/automation-policies`,
      (route) => route.fulfill({ json: { policies: [policy] } }),
    );
    await errors.reload();
  });
  let receipt: WorkItem | null = null;
  const bodies: WorkItemInput[] = [];
  await page.route(
    `**/api/rooms/${value.room.id}/work-items`,
    async (route) => {
      const body = route.request().postDataJSON() as WorkItemInput;
      bodies.push(body);
      value.setItem({
        goal: body.goal,
        status: 'running',
        activeTaskId: 'fixture-started-task',
        revision: 2,
        usage: { ...value.item.usage, tasks: 1, reservedModelRequests: 24 },
      });
      receipt = value.item;
      return route.abort('failed');
    },
  );
  await page.route('**/api/work-item-requests/*', (route) =>
    receipt
      ? route.fulfill({ json: { item: receipt } })
      : route.fulfill({ status: 404, json: { error: 'Not confirmed' } }),
  );
  let releaseDefaults!: () => void;
  const defaultsReady = new Promise<void>((resolve) => {
    releaseDefaults = resolve;
  });
  await page.route(
    `**/api/rooms/${value.room.id}/work-item-defaults?policyId=*`,
    async (route) => {
      await defaultsReady;
      return route.fulfill({
        json: {
          defaults: {
            budget: value.item.budget,
            expiresAt: value.item.expiresAt,
            participantAgentIds: [value.agent.id],
            firstAgentId: value.agent.id,
            execution: { maxTurns: 6, maxModelRequests: 24 },
          },
        },
      });
    },
  );
  const key = `work-item-create:${value.room.id}:manual`;
  const { draft } = await (
    await page.request.get(
      '/api/me/drafts/conversation?key=' + encodeURIComponent(key),
    )
  ).json();
  expect(
    (
      await mutate(
        page,
        '/me/drafts/conversation',
        {
          key,
          value: {
            goal: '',
            delegate: true,
            completionMode: 'human',
            participantAgentIds: [value.agent.id, 'former-agent'],
            firstAgentId: 'former-agent',
          },
          revision: draft.revision,
        },
        'PUT',
      )
    ).ok(),
  ).toBe(true);
  await errors.reload();
  await openItems(page, value.room.id);
  await openWorkAction(page, 'New work…');
  await work(page)
    .getByLabel('What needs to happen?', { exact: true })
    .fill('Draft a one-page customer proposal');
  await expect(
    work(page).getByRole('button', { name: 'Start work', exact: true }),
  ).toBeDisabled();
  await work(page).getByLabel('Change Agents', { exact: true }).click();
  await work(page)
    .getByRole('checkbox', { name: 'former-agent · Unavailable', exact: true })
    .click();
  await expect(
    work(page).getByRole('checkbox', {
      name: 'former-agent · Unavailable',
      exact: true,
    }),
  ).toHaveCount(0);
  await work(page).getByLabel('Change Agents', { exact: true }).click();
  await expect(
    work(page).getByText('Writer · May edit Room files', { exact: true }),
  ).toBeVisible();
  await expect(
    work(page).getByText('Up to 6 turns · 24 model requests per session', {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    work(page).getByText('Team-visible draft', {
      exact: true,
    }),
  ).toBeVisible();
  await work(page).getByText('Details', { exact: true }).click();
  await work(page)
    .getByLabel('Future follow-up', { exact: true })
    .selectOption(policyId);
  await expect(
    work(page).getByText('Up to 6 turns · 24 model requests per session', {
      exact: true,
    }),
  ).toHaveCount(0);
  await expect(
    work(page).getByRole('button', { name: 'Start work', exact: true }),
  ).toBeDisabled();
  await expect(
    work(page).getByRole('button', { name: 'Keep track', exact: true }),
  ).toBeDisabled();
  releaseDefaults();
  await expect(
    work(page).getByRole('button', { name: 'Start work', exact: true }),
  ).toBeEnabled();
  await work(page)
    .getByLabel('Future follow-up', { exact: true })
    .selectOption('');
  await expect(
    work(page).getByRole('button', { name: 'Start work', exact: true }),
  ).toBeEnabled();
  await work(page)
    .getByRole('button', { name: 'Start work', exact: true })
    .click();
  await expect(
    work(page).getByRole('button', { name: 'Check status', exact: true }),
  ).toBeVisible();
  await work(page)
    .getByRole('button', { name: 'Back to Work', exact: true })
    .click();
  await openApp(page, 'Discussion');
  await openItems(page, value.room.id);
  await openWorkAction(page, 'New work…');
  await work(page)
    .getByRole('button', { name: 'Check status', exact: true })
    .click();
  await expect(
    detail(page).getByText('Working · Writer', { exact: true }),
  ).toHaveCount(0);
  await expect(
    detail(page).getByRole('heading', {
      name: 'Draft a one-page customer proposal',
      exact: true,
    }),
  ).toBeVisible();
  expect(bodies).toHaveLength(1);
  expect(bodies[0]).toMatchObject({
    start: true,
    goal: 'Draft a one-page customer proposal',
    participantAgentIds: [value.agent.id],
    firstAgentId: value.agent.id,
    budget: value.item.budget,
  });
  expect(bodies[0].expiresAt).toBeTruthy();
  expect(errors.errors).toEqual([]);
});

test('the current question answers in place with an opaque reference and an exact uncertain receipt', async ({
  page,
  browserName,
}) => {
  const errors = watchPageErrors(page, browserName);
  const value = await presentation(page, errors.reload, {
    status: 'waiting_for_person',
    completionCriteria: 'The proposal addresses the confirmed audience.',
    currentDecision: {
      kind: 'judgment',
      text: 'Who should the proposal address?',
    },
  });
  await value.open();
  await detail(page)
    .getByLabel('Your answer', { exact: true })
    .fill('New customers');
  // A task can ask a new question without changing the matter revision.
  // An earlier draft must be reviewed before it can answer this question.
  const taskDecision = {
    kind: 'question' as const,
    id: 'question-one',
    text: 'Which audience should the proposal address?',
    options: ['New customers', 'Existing customers'],
  };
  value.setItem({
    status: 'running',
    currentDecision: taskDecision,
    activeTaskId: 'question-task',
    execution: {
      taskId: 'question-task',
      status: 'waiting_for_person',
      revision: 3,
      summary: '',
      error: '',
      currentAgentName: 'Writer',
      activeRunId: '',
      updatedAt: new Date().toISOString(),
    },
  });
  await openWorkAction(page, 'Refresh');
  await expect(
    detail(page).getByRole('heading', {
      name: 'Which audience should the proposal address?',
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    detail(page).getByLabel('Your answer', { exact: true }),
  ).toHaveValue('New customers');
  await expect(
    detail(page).getByRole('button', {
      name: 'Answer and continue',
      exact: true,
    }),
  ).toBeDisabled();
  await detail(page)
    .getByRole('button', { name: 'Use current state', exact: true })
    .click();
  await expect(
    detail(page).getByRole('button', {
      name: 'Answer and continue',
      exact: true,
    }),
  ).toBeEnabled();
  await expect(
    detail(page).getByLabel('Your answer', { exact: true }),
  ).toHaveValue('New customers');
  await expect(
    detail(page).getByRole('tablist', { name: 'Work details', exact: true }),
  ).toHaveCount(0);
  await expect(
    detail(page).getByRole('button', { name: 'Back to Work', exact: true }),
  ).toBeVisible();
  await expect(
    detail(page).getByRole('heading', {
      name: 'Which audience should the proposal address?',
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    detail(page).getByText('Needs your answer · Writer', { exact: true }),
  ).toHaveCount(0);
  await expect(detail(page).locator('summary:visible')).toHaveCount(0);
  await expect(
    detail(page).getByLabel('Manage work', { exact: true }),
  ).toBeHidden();
  await expect(
    detail(page).getByRole('tablist', { name: 'Record categories' }),
  ).toBeHidden();
  await expect(
    detail(page).getByRole('button', { name: 'Cancel', exact: true }),
  ).toHaveCount(0);
  await expect(
    detail(page).getByLabel('Decision', { exact: true }),
  ).toHaveCount(0);
  await detail(page)
    .getByRole('button', { name: 'New customers', exact: true })
    .click();
  await expect(
    detail(page).getByLabel('Your answer', { exact: true }),
  ).toHaveValue('New customers');
  await openWorkAction(page, 'Records');
  await detail(page)
    .getByRole('tab', { name: 'Sessions', exact: true })
    .click();
  await expect(
    detail(page).getByRole('region', { name: 'Sessions', exact: true }),
  ).toBeVisible();
  await expect(
    detail(page)
      .getByRole('region', { name: 'Sessions', exact: true })
      .locator('summary'),
  ).toHaveCount(0);
  await detail(page).getByText('Complete when', { exact: true }).click();
  await expect(
    detail(page).getByText('The proposal addresses the confirmed audience.', {
      exact: true,
    }),
  ).toBeVisible();
  await detail(page).getByRole('button', { name: 'More work actions' }).click();
  await expect(
    page.getByRole('menuitem', { name: 'Linked conversations…' }),
  ).toHaveCount(0);
  await page.keyboard.press('Escape');
  await detail(page)
    .getByRole('button', { name: 'Back to item', exact: true })
    .click();
  await expect(
    detail(page).getByLabel('Your answer', { exact: true }),
  ).toHaveValue('New customers');
  await expect(
    detail(page).getByText('The proposal addresses the confirmed audience.', {
      exact: true,
    }),
  ).toBeHidden();
  await expect(detail(page).locator('summary:visible')).toHaveCount(0);
  await capture(page, 'question');
  value.setItem({
    revision: 2,
    currentDecision: { ...taskDecision, id: 'question-one-updated' },
    execution: { ...value.item.execution!, revision: 4 },
  });
  await openWorkAction(page, 'Refresh');
  await expect(
    detail(page).getByRole('button', {
      name: 'Use current state',
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    detail(page).getByRole('button', {
      name: 'Answer and continue',
      exact: true,
    }),
  ).toBeDisabled();
  await detail(page)
    .getByRole('button', { name: 'Use current state', exact: true })
    .click();
  const bodies: WorkActionInput[] = [];
  let submitted: WorkItem | null = null;
  await page.route(
    `**/api/work-items/${value.item.id}/actions/answer`,
    async (route) => {
      bodies.push(route.request().postDataJSON());
      value.setItem({
        revision: 3,
        execution: {
          ...value.item.execution!,
          status: 'queued',
          revision: 5,
        },
        currentDecision: null,
      });
      submitted = value.item;
      return route.abort('failed');
    },
  );
  await page.route('**/api/work-item-requests/*', (route) =>
    route.fulfill({ json: { item: submitted } }),
  );
  await detail(page)
    .getByRole('button', { name: 'Answer and continue', exact: true })
    .click();
  await expect(
    detail(page).getByRole('button', { name: 'Check status', exact: true }),
  ).toBeVisible();
  await expect(
    detail(page).getByLabel('Your answer', { exact: true }),
  ).toBeDisabled();
  await detail(page)
    .getByRole('button', { name: 'Check status', exact: true })
    .click();
  await expect(
    detail(page).getByLabel('Your answer', { exact: true }),
  ).toHaveCount(0);
  expect(bodies).toHaveLength(1);
  expect(bodies[0]).not.toHaveProperty('taskId');
  expect(bodies[0]).not.toHaveProperty('taskRevision');
  expect(bodies[0]).toMatchObject({
    revision: 2,
    questionId: 'question-one-updated',
    content: 'New customers',
  });
  expect(bodies[0].participantAgentIds).toBeUndefined();
  expect(errors.errors).toEqual([]);
});

test('a stopped task retains its files and private reply without asking an old question', async ({
  page,
  browserName,
}) => {
  const errors = watchPageErrors(page, browserName);
  const savedReply = 'Keep the proposal focused on existing customers.';
  const question = 'Who should the proposal address?';
  const value = await presentation(page, errors.reload, {
    status: 'running',
    activeTaskId: 'proposal-task',
    currentDecision: {
      kind: 'question',
      id: 'proposal-question',
      text: question,
      options: [],
    },
    execution: {
      taskId: 'proposal-task',
      status: 'waiting_for_person',
      revision: 2,
      summary: '',
      error: '',
      currentAgentName: 'Writer',
      activeRunId: '',
      updatedAt: '2026-11-17T08:00:00Z',
    },
    result: {
      taskId: 'proposal-task',
      summary: '',
      resourceId: 'proposal-files',
      commit: 'saved-proposal',
      published: false,
      files: [{ path: 'proposal.md', status: 'added' }],
    },
  });
  await value.open();
  await detail(page)
    .getByLabel('Your answer', { exact: true })
    .fill(savedReply);
  value.setItem({
    status: 'cancelled',
    revision: 2,
    activeTaskId: undefined,
    execution: { ...value.item.execution!, status: 'cancelled', revision: 3 },
  });
  await openWorkAction(page, 'Refresh');
  const saved = detail(page).getByRole('region', { name: 'Your saved input' });
  await expect(saved).toContainText(savedReply);
  await capture(page, 'stopped-question');
  await expect(
    detail(page).getByText('Cancelled', { exact: true }),
  ).toBeVisible();
  await expect(detail(page).getByText(question, { exact: true })).toHaveCount(
    0,
  );
  await expect(
    detail(page).getByRole('button', { name: 'proposal.md', exact: true }),
  ).toBeVisible();
  await expect(
    detail(page).getByRole('button', {
      name: 'Answer and continue',
      exact: true,
    }),
  ).toHaveCount(0);
  expect(errors.errors).toEqual([]);
});

test('a projected human decision leads the Work list and result while retaining an older answer', async ({
  page,
  browserName,
}) => {
  const errors = watchPageErrors(page, browserName);
  const priorReply = 'Keep this unsent answer for later.';
  const question = 'Which audience should the proposal address?';
  const confirmation = 'Confirm that the saved proposal is ready.';
  const value = await presentation(page, errors.reload, {
    status: 'running',
    activeTaskId: 'decision-task',
    execution: {
      taskId: 'decision-task',
      status: 'running',
      revision: 2,
      summary: '',
      error: 'Old Runner failure',
      currentAgentName: 'Writer',
      activeRunId: 'earlier-run',
      updatedAt: '2026-11-17T08:00:00Z',
    },
    currentDecision: {
      kind: 'question',
      id: 'current-question',
      text: question,
      options: [],
    },
  });
  await openItems(page, value.room.id);
  const row = work(page)
    .getByRole('button')
    .filter({ hasText: value.item.goal });
  await expect(row.locator('.work-item-row-decision')).toHaveText(question);
  await expect(row).not.toContainText('Working');
  await row.click();
  const panel = detail(page);
  await expect(
    panel.getByRole('heading', { name: question, exact: true }),
  ).toBeVisible();
  await expect(
    panel.getByRole('button', { name: 'View progress', exact: true }),
  ).toHaveCount(0);
  await expect(panel.getByText('Old Runner failure')).toHaveCount(0);
  await panel.getByLabel('Your answer', { exact: true }).fill(priorReply);

  value.setItem({
    status: 'waiting_for_person',
    revision: 2,
    activeTaskId: undefined,
    currentDecision: { kind: 'completion', text: confirmation },
    execution: {
      ...value.item.execution!,
      status: 'completed',
      activeRunId: '',
    },
    result: {
      taskId: 'decision-task',
      summary: 'The proposal is prepared.',
      resourceId: 'proposal-files',
      commit: 'saved-proposal',
      published: true,
      files: [{ path: 'proposal.md', status: 'added' }],
    },
  });
  await openWorkAction(page, 'Refresh');
  const decision = panel.getByRole('region', {
    name: 'Completion confirmation',
  });
  const result = panel.getByRole('region', {
    name: 'Work result',
    exact: true,
  });
  const preserved = panel.getByRole('region', { name: 'Your saved input' });
  await expect(decision).toContainText(confirmation);
  await expect(result).toBeVisible();
  await expect(preserved).toContainText(priorReply);
  await expect(panel.getByLabel('Your answer', { exact: true })).toHaveCount(0);
  await expect(panel.getByText('Retained older question')).toHaveCount(0);
  const decisionTop = (await decision.boundingBox())!.y;
  expect(decisionTop).toBeLessThan((await result.boundingBox())!.y);
  expect(decisionTop).toBeGreaterThan(
    (await panel.getByRole('heading', { name: value.item.goal }).boundingBox())!
      .y,
  );
  await capture(page, 'projected-human-decision');

  const confirms: WorkActionInput[] = [];
  await page.route(
    `**/api/work-items/${value.item.id}/actions/complete`,
    (route) => {
      confirms.push(route.request().postDataJSON());
      value.setItem({
        status: 'completed',
        revision: 3,
        currentDecision: null,
      });
      return route.fulfill({ json: { item: value.item } });
    },
  );
  await decision
    .getByRole('button', { name: 'Confirm done', exact: true })
    .click();
  await expect(panel.getByText('Completed', { exact: true })).toBeVisible();
  await expect(decision).toHaveCount(0);
  await expect(preserved).toContainText(priorReply);
  expect(confirms).toEqual([{ revision: 2, requestId: expect.any(String) }]);
  expect(errors.errors).toEqual([]);
});

test('settled Work keeps the result and moves an earlier execution error to Records @work-loop', async ({
  page,
  browserName,
}) => {
  const errors = watchPageErrors(page, browserName);
  const formerError = 'The Runner disconnected during the last session.';
  const value = await presentation(page, errors.reload, {
    status: 'needs_attention',
    execution: {
      taskId: 'failed-task',
      status: 'interrupted',
      revision: 4,
      summary: '',
      error: formerError,
      currentAgentName: 'Writer',
      activeRunId: '',
      updatedAt: '2026-11-22T08:00:00Z',
    },
    result: {
      taskId: 'accepted-task',
      summary: '',
      resourceId: 'room-files',
      commit: 'saved-proposal',
      published: true,
      files: [{ path: 'proposal.md', status: 'added' }],
    },
    decisions: [
      {
        id: 'saved-failure',
        seq: 1,
        kind: 'result',
        reason: formerError,
        actorKind: 'system',
        actorId: 'task',
        evidenceIds: [],
        createdAt: '2026-11-22T08:00:00Z',
      },
    ],
  });
  await value.open();
  const panel = detail(page);
  const alert = panel.getByRole('alert').filter({ hasText: formerError });
  await expect(alert).toBeVisible();

  value.setItem({ status: 'completed', revision: 2 });
  await openWorkAction(page, 'Refresh');
  await expect(panel.getByText('Completed', { exact: true })).toBeVisible();
  if (browserName === 'chromium' && page.viewportSize()?.width === 1440)
    await capture(page, 'settled-execution');
  await expect(alert).toHaveCount(0);
  await expect(
    panel.getByRole('button', { name: 'proposal.md', exact: true }),
  ).toBeVisible();
  await openWorkAction(page, 'Records');
  await expect(
    panel.getByRole('region', { name: 'Work records' }).getByText(formerError),
  ).toBeVisible();
  expect(errors.errors).toEqual([]);
});

test('a Work detail retains a temporary read failure and clears revoked content @work-loop', async ({
  page,
  browserName,
}) => {
  const errors = watchPageErrors(page, browserName);
  const question = 'Should we send the proposal today?';
  const draft = 'Wait until the customer confirms the date.';
  const value = await presentation(page, errors.reload, {
    status: 'waiting_for_person',
    currentDecision: { kind: 'judgment', text: question },
  });
  let status = 0;
  await page.route(
    `**/api/work-items/${value.item.id}?view=current`,
    (route) =>
      status
        ? route.fulfill({
            status,
            json: {
              error:
                status === 403 ? 'Access changed.' : 'Work is unavailable.',
            },
          })
        : route.fallback(),
  );
  await value.open();
  const panel = detail(page);
  const answer = panel.getByLabel('Your answer', { exact: true });
  const retry = panel.getByRole('button', { name: 'Retry work', exact: true });
  await answer.fill(draft);

  status = 503;
  await openWorkAction(page, 'Refresh');
  await expect(panel.getByRole('alert')).toContainText('Work is unavailable.');
  await expect(panel.getByText(question, { exact: true })).toBeVisible();
  await expect(answer).toHaveValue(draft);

  status = 403;
  await retry.click();
  await expect(panel.getByRole('alert')).toContainText('Access changed.');
  await expect(
    panel.getByRole('heading', { name: value.item.goal }),
  ).toHaveCount(0);
  await expect(panel.getByText(question, { exact: true })).toHaveCount(0);
  await expect(answer).toHaveCount(0);
  await expect(
    panel.getByRole('button', { name: 'More work actions', exact: true }),
  ).toHaveCount(0);
  await expect(
    panel.getByRole('button', { name: 'Activity', exact: true }),
  ).toHaveCount(0);
  await expect(
    panel.getByRole('button', { name: 'Back to Work', exact: true }),
  ).toBeVisible();

  status = 0;
  await retry.click();
  await expect(answer).toHaveValue(draft);
  expect(errors.errors).toEqual([]);
});

test('results expose exact files and the final finite grant; stop remains visible until execution stops', async ({
  page,
  browserName,
}) => {
  const errors = watchPageErrors(page, browserName);
  const value = await presentation(page, errors.reload, {
    status: 'open',
    execution: {
      taskId: 'result-task',
      status: 'completed',
      revision: 4,
      summary: 'The customer proposal is ready for your review.',
      error: '',
      currentAgentName: 'Writer',
      activeRunId: '',
      updatedAt: new Date().toISOString(),
    },
    usage: {
      evaluations: 0,
      tasks: 3,
      modelRequests: 70,
      reservedModelRequests: 72,
      actions: 0,
      followUps: 0,
    },
    result: {
      taskId: 'result-task',
      summary: 'The customer proposal is ready for your review.',
      resourceId: 'fixture-resource',
      commit: 'b'.repeat(40),
      published: false,
      files: [
        { path: 'proposal.md', status: 'added' },
        { path: 'old-proposal.md', status: 'deleted' },
      ],
    },
  });
  const resultFiles = value.item.result!.files;
  value.setItem({
    result: {
      ...value.item.result!,
      resourceId: value.room.resourceId,
      files: resultFiles.slice(0, 1),
    },
  });
  const opened: string[] = [];
  await page.route(`**/api/resources/${value.room.resourceId}/**`, (route) => {
    opened.push(route.request().url());
    return route.fulfill({
      status: 404,
      json: { error: 'Exact-version fixture destination' },
    });
  });
  await openItems(page, value.room.id);
  const row = work(page)
    .getByRole('button')
    .filter({ hasText: value.item.goal });
  await expect(row.getByText('Result ready', { exact: true })).toBeVisible();
  await row.click();
  await expect(
    detail(page).getByText('Result ready', { exact: true }),
  ).toBeVisible();
  const workResult = detail(page).getByRole('region', {
    name: 'Work result',
    exact: true,
  });
  await expect(
    workResult.getByRole('button', { name: 'Open files', exact: true }),
  ).toHaveCount(0);
  expect(
    await workResult.evaluate((element) => {
      const files = element.querySelector('.work-item-files');
      const summary = element.querySelector('.workspace-markdown');
      return Boolean(
        files &&
        summary &&
        files.compareDocumentPosition(summary) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      );
    }),
  ).toBe(true);
  value.setItem({ result: { ...value.item.result!, files: resultFiles } });
  await openWorkAction(page, 'Refresh');
  await expect(
    workResult.getByRole('button', { name: 'Open files', exact: true }),
  ).toBeVisible();
  await expect(
    detail(page).getByText('The customer proposal is ready for your review.', {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    detail(page).getByText('Team draft', { exact: true }),
  ).toBeVisible();
  await expect(
    detail(page).getByRole('button', { name: 'old-proposal.md', exact: true }),
  ).toHaveCount(0);
  await capture(page, 'result');
  await detail(page)
    .getByRole('button', { name: 'proposal.md', exact: true })
    .click();
  await expect(library(page)).toBeVisible();
  await expect.poll(() => opened.length).toBeGreaterThan(0);
  expect(opened.some((url) => url.includes(`commit=${'b'.repeat(40)}`))).toBe(
    true,
  );
  await library(page)
    .getByRole('button', { name: /^Close .+ — Files$/ })
    .click();
  await expect(work(page)).toBeHidden();
  await value.open();
  await openWorkAction(page, 'Request changes…');
  await expect(
    detail(page).getByText('Up to 6 turns · 24 model requests', {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    detail(page).getByRole('button', { name: 'Start work', exact: true }),
  ).toBeEnabled();
  await detail(page)
    .getByRole('button', { name: 'Cancel', exact: true })
    .click();
  await expect(
    detail(page).getByRole('form', { name: 'Next step', exact: true }),
  ).toHaveCount(0);
  await openWorkAction(page, 'Request changes…');
  const actions: Record<string, unknown>[] = [];
  await page.route(
    `**/api/work-items/${value.item.id}/actions/start`,
    (route) => {
      actions.push(route.request().postDataJSON());
      value.setItem({
        revision: 2,
        status: 'running',
        activeTaskId: 'last-task',
        execution: {
          taskId: 'last-task',
          status: 'running',
          revision: 1,
          summary: 'Updating the proposal.',
          error: '',
          currentAgentName: 'Writer',
          activeRunId: 'running-fixture',
          updatedAt: new Date().toISOString(),
        },
      });
      return route.fulfill({ json: { item: value.item } });
    },
  );
  await detail(page)
    .getByLabel('What should happen next? (optional)', { exact: true })
    .fill('Use a one-page format.');
  await detail(page)
    .getByRole('button', { name: 'Start work', exact: true })
    .click();
  await detail(page)
    .getByRole('button', { name: 'Stop work…', exact: true })
    .click();
  await page.route(
    `**/api/work-items/${value.item.id}/actions/stop`,
    (route) => {
      actions.push(route.request().postDataJSON());
      value.setItem({ revision: 3, status: 'stopping' });
      return route.fulfill({ json: { item: value.item } });
    },
  );
  await detail(page)
    .getByRole('button', { name: 'Stop work', exact: true })
    .click();
  await expect(
    detail(page).getByText(
      'Stopping the current work. Future follow-ups are disabled.',
      { exact: true },
    ),
  ).toBeVisible();
  value.setItem({ revision: 4, status: 'cancelled', activeTaskId: undefined });
  await openWorkAction(page, 'Refresh');
  await expect(
    detail(page).getByText('Cancelled', { exact: true }),
  ).toBeVisible();
  expect(actions).toHaveLength(2);
  expect(actions[0].comment).toBe('Use a one-page format.');
  expect(errors.errors).toEqual([]);
});
test('completed work keeps exact files ahead of a lazy full report and retains its reading choice across views', async ({
  page,
  browserName,
}) => {
  const errors = watchPageErrors(page, browserName);
  const report = [
    'The reviewed notes release is ready.',
    ...Array.from(
      { length: 40 },
      (_, i) =>
        `Detailed implementation finding ${i + 1}: the original report remains available.`,
    ),
    'EXACT_FINAL_REPORT_RECOMMENDATION',
  ].join('\n\n');
  const value = await presentation(page, errors.reload, {
    goal: 'Prepare the reviewed notes release.\n\n# Release checklist\n\nConfirm the public notes.',
    status: 'completed',
    result: {
      taskId: 'report-task',
      summary: report,
      resourceId: 'fixture-resource',
      commit: 'b'.repeat(40),
      published: true,
      files: [{ path: 'release-notes.md', status: 'added' }],
    },
  });
  await value.open();
  const result = detail(page).getByRole('region', {
    name: 'Work result',
    exact: true,
  });
  const file = result.getByRole('button', {
    name: 'release-notes.md',
    exact: true,
  });
  await expect(file).toBeVisible();
  await expect(file).toHaveCSS('border-top-style', 'none');
  const original = detail(page).locator('details.goal-disclosure');
  await expect(original.locator('summary')).toHaveCSS(
    'font-family',
    /Chicago Kare/,
  );
  const topInPane = (element: Element) =>
    element.getBoundingClientRect().top +
    (element.closest('.work-app-body')?.scrollTop ?? 0);
  const resultTop = await result.evaluate(topInPane);
  await original.locator('summary').click();
  await expect(
    original.getByRole('heading', { name: 'Release checklist' }),
  ).toBeVisible();
  expect(await result.evaluate(topInPane)).toBe(resultTop);
  await original.locator('summary').click();
  await expect(result).toContainText('Published to Room');
  await expect(result).toContainText('The reviewed notes release is ready.');
  await expect(
    result.getByText('EXACT_FINAL_REPORT_RECOMMENDATION', { exact: true }),
  ).toHaveCount(0);
  await expect(result).not.toContainText('Detailed implementation finding 1:');
  await capture(page, 'compact-result-report');
  const disclosure = result
    .locator('summary')
    .filter({ hasText: 'Full report' });
  await disclosure.focus();
  await disclosure.press('Enter');
  await expect(result).toContainText('EXACT_FINAL_REPORT_RECOMMENDATION');
  await openWorkAction(page, 'Records');
  await detail(page)
    .getByRole('button', { name: 'Back to item', exact: true })
    .click();
  await expect(result.locator('details')).toHaveAttribute('open', '');
  await expect(result).toContainText('EXACT_FINAL_REPORT_RECOMMENDATION');
  await expect(
    result.getByRole('button', { name: 'Collapse report', exact: true }),
  ).toHaveCount(0);
  await disclosure.press('Space');
  await expect(result.locator('details')).not.toHaveAttribute('open');
  await expect(disclosure).toBeFocused();
  await expect(
    result.getByRole('button', { name: 'release-notes.md', exact: true }),
  ).toBeVisible();
  expect(errors.errors).toEqual([]);
});

test('a replacement collaboration keeps its own report reading choice', async ({
  page,
  browserName,
}, info) => {
  const errors = watchPageErrors(page, browserName);
  const execution = (taskId: string) => ({
    taskId,
    status: 'running',
    revision: 1,
    summary: `Update from ${taskId}

${'Implementation details. '.repeat(55)}`,
    error: '',
    currentAgentName: 'Writer',
    activeRunId: '',
    updatedAt: '2026-11-17T08:00:00Z',
  });
  const original = execution('first-collaboration');
  const next = execution('next-collaboration');
  const value = await presentation(page, errors.reload, {
    status: 'running',
    activeTaskId: original.taskId,
    execution: original,
  });
  await value.open();
  const toggle = detail(page)
    .locator('summary')
    .filter({ hasText: /^Full report$/ });
  await toggle.press('Enter');
  const details = detail(page)
    .locator('details')
    .filter({ has: page.locator('summary', { hasText: /^Full report$/ }) });
  await expect(details).toHaveAttribute('open', '');

  if (info.project.name === 'firefox')
    await page.setViewportSize({ width: 1024, height: 480 });
  value.setItem({
    revision: 2,
    activeTaskId: undefined,
    execution: { ...original, status: 'completed' },
  });
  await openWorkAction(page, 'Refresh');
  await expect(
    detail(page).getByText('Update from first-collaboration', { exact: true }),
  ).toBeVisible();
  await expect(details).toHaveAttribute('open', '');

  await page.reload();
  await value.open();
  await expect(details).toHaveAttribute('open', '');
  value.setItem({ revision: 3, activeTaskId: next.taskId, execution: next });
  await openWorkAction(page, 'Refresh');
  await expect(
    detail(page)
      .getByText('Update from next-collaboration', { exact: true })
      .first(),
  ).toBeVisible();
  await expect(details).not.toHaveAttribute('open');
  await expect(details.getByText(/Implementation details/)).toHaveCount(0);
  await detail(page).screenshot({
    path: info.outputPath('replacement-report.png'),
  });
  value.setItem({
    revision: 4,
    activeTaskId: undefined,
    execution: { ...next, status: 'completed' },
  });
  // Old Work views could persist an unidentifiable reading choice on release.
  await page.evaluate(
    ({ userId, itemId }) => {
      sessionStorage.setItem(
        `camp:rooms:${userId}:work-update:${itemId}:undefined`,
        'true',
      );
      sessionStorage.setItem(
        `camp:rooms:${userId}:work-update:${itemId}:`,
        'true',
      );
    },
    { userId: value.item.ownerUserId, itemId: value.item.id },
  );
  await page.reload();
  await value.open();
  await expect(
    detail(page)
      .getByText('Update from next-collaboration', { exact: true })
      .first(),
  ).toBeVisible();
  await expect(details).not.toHaveAttribute('open');

  expect(errors.errors).toEqual([]);
});

test('a text-only Work result has no file actions', async ({
  page,
  browserName,
}) => {
  const errors = watchPageErrors(page, browserName);
  const value = await presentation(page, errors.reload, {
    status: 'completed',
    result: {
      taskId: 'text-task',
      summary: 'Library handoff ready.',
      resourceId: 'fixture-resource',
      commit: 'b'.repeat(40),
      published: true,
      files: [],
    },
  });
  await value.open();
  const result = detail(page).getByRole('region', {
    name: 'Work result',
    exact: true,
  });
  await expect(result).toContainText('Library handoff ready.');
  await expect(
    result.getByRole('button', { name: 'Open files', exact: true }),
  ).toHaveCount(0);
  await expect(result).not.toContainText('Published to Room');
  expect(errors.errors).toEqual([]);
});

test('completion confirmation is explicit and waits for unresolved external action receipts', async ({
  page,
  browserName,
}) => {
  const errors = watchPageErrors(page, browserName);
  const value = await presentation(page, errors.reload, {
    status: 'waiting_for_person',
    currentDecision: {
      kind: 'completion',
      text: 'The proposal is ready. Confirm that this work is done.',
    },
  });
  const confirms: WorkActionInput[] = [];
  const historyReads = new Set<string>();
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith(`/api/work-items/${value.item.id}/history/`))
      historyReads.add(path.split('/').at(-1)!);
  });
  await page.route(
    `**/api/work-items/${value.item.id}/actions/complete`,
    (route) => {
      confirms.push(route.request().postDataJSON());
      value.setItem({
        revision: 2,
        status: 'waiting',
        completionWait: 'delivery',
        currentDecision: null,
        waitCondition:
          'Waiting for confirmed external action delivery receipts.',
        actions: [
          {
            id: 'pending-comment',
            kind: 'github.comment',
            status: 'unknown',
            body: 'Proposal ready.',
            createdAt: value.item.createdAt,
          },
        ],
      });
      return route.fulfill({ json: { item: value.item } });
    },
  );
  await value.open();
  await expect(
    detail(page).getByLabel('Your answer', { exact: true }),
  ).toHaveCount(0);
  await expect(
    detail(page).getByRole('button', { name: 'Confirm done', exact: true }),
  ).toBeVisible();
  await capture(page, 'completion-confirmation');
  await detail(page)
    .getByRole('button', { name: 'Confirm done', exact: true })
    .click();
  const panel = detail(page);
  await expect(panel.locator('.work-item-heading')).toContainText(
    'Awaiting delivery',
  );
  await expect(
    panel.getByRole('button', { name: /Mark done|Start work|Confirm done/ }),
  ).toHaveCount(0);
  await capture(page, 'awaiting-delivery', true);
  expect([...historyReads]).toEqual([]);
  await panel.getByRole('button', { name: 'View delivery records' }).click();
  await expect(
    panel.getByRole('tab', { name: 'Actions', exact: true }),
  ).toHaveAttribute('aria-selected', 'true');
  await expect(
    panel.getByText('Proposal ready.', { exact: true }),
  ).toBeVisible();
  expect([...historyReads]).toEqual(['actions']);
  await panel.getByRole('button', { name: 'Back to item' }).click();
  await panel.getByRole('button', { name: 'More work actions' }).click();
  await expect(page.getByRole('menuitem', { name: 'Mark done…' })).toHaveCount(
    0,
  );
  await expect(
    page.getByRole('menuitem', { name: 'Stop work…' }),
  ).toBeVisible();
  await page.keyboard.press('Escape');
  await panel.getByRole('button', { name: 'Back to Work' }).click();
  const row = work(page).getByRole('button', {
    name: /Prepare the customer proposal.*Awaiting delivery/,
  });
  await expect(row).toBeVisible();
  await row.click();
  expect(confirms).toHaveLength(1);
  expect(confirms[0]).toMatchObject({ revision: 1 });
  expect(confirms[0].content).toBeUndefined();
  value.setItem({
    revision: 3,
    githubDelivery: {
      id: 'code-delivery',
      revision: 2,
      repository: 'example/notes',
      stage: 'result',
      status: 'blocked',
      spec: {
        connectionId: 'connection',
        connectionRevision: 1,
        baseBranch: 'main',
        mode: 'pr',
      },
    },
  });
  await openWorkAction(page, 'Refresh');
  await expect(
    panel.getByRole('button', { name: 'View delivery records' }),
  ).toHaveCount(0);
  value.setItem({
    revision: 4,
    githubDelivery: {
      ...value.item.githubDelivery!,
      revision: 3,
      status: 'stopped',
    },
  });
  await openWorkAction(page, 'Refresh');
  await expect(
    panel.getByRole('button', { name: 'View delivery records' }),
  ).toBeVisible();
  value.setItem({
    revision: 5,
    status: 'completed',
    completionWait: undefined,
    waitCondition: undefined,
    actions: [],
  });
  await openWorkAction(page, 'Refresh');
  await expect(
    detail(page)
      .locator('.work-item-heading')
      .getByText('Completed', { exact: true }),
  ).toBeVisible();
  expect(errors.errors).toEqual([]);
});

test('GitHub delivery waiting for its first result keeps Start work available', async ({
  page,
  browserName,
}) => {
  const errors = watchPageErrors(page, browserName);
  const value = await presentation(page, errors.reload, {
    completionMode: 'automatic',
    status: 'waiting',
    completionWait: 'work_result',
    githubDelivery: {
      id: 'configured',
      revision: 1,
      repository: 'example/notes',
      stage: 'result',
      status: 'waiting_result',
      spec: {
        connectionId: 'connection',
        connectionRevision: 1,
        baseBranch: 'main',
        mode: 'pr',
      },
    },
  });
  await value.open();
  const panel = detail(page);
  await expect(panel.getByRole('status')).toHaveText('Awaiting work result');
  await capture(page, 'awaiting-work-result', true);
  await expect(
    panel.getByRole('button', { name: 'Start work…', exact: true }),
  ).toBeVisible();
  await panel.getByRole('button', { name: 'More work actions' }).click();
  await expect(page.getByRole('menuitem', { name: 'Mark done…' })).toHaveCount(
    0,
  );
  await page.keyboard.press('Escape');
  await panel.getByRole('button', { name: 'Start work…', exact: true }).click();
  await expect(
    panel.getByRole('button', { name: 'Start work', exact: true }),
  ).toBeVisible();
  expect(errors.errors).toEqual([]);
});

test('an accepted completion preserves a private note without offering another confirmation', async ({
  page,
  browserName,
}) => {
  const errors = watchPageErrors(page, browserName);
  const value = await presentation(page, errors.reload, {
    status: 'waiting_for_person',
    currentDecision: { kind: 'judgment', text: 'Who reviewed the appendix?' },
    result: {
      taskId: 'finished-task',
      summary: 'The proposal is ready.',
      resourceId: 'proposal',
      commit: 'b'.repeat(40),
      published: true,
      files: [],
    },
  });
  await value.open();
  const panel = detail(page);
  await panel
    .getByRole('textbox', { name: 'Your answer' })
    .fill('An earlier private answer');
  value.setItem({ revision: 2, status: 'open', currentDecision: null });
  await openWorkAction(page, 'Refresh');
  await panel.getByRole('button', { name: 'Mark done…', exact: true }).click();
  const note = 'I checked the appendix.';
  const noteField = panel
    .getByRole('form', { name: 'Next step' })
    .getByRole('textbox', { name: 'Note (optional)', exact: true });
  await noteField.fill(note);
  value.setItem({ revision: 3, status: 'waiting', completionWait: 'delivery' });
  await openWorkAction(page, 'Refresh');
  await expect(
    panel.getByRole('status').filter({ hasText: 'Awaiting delivery' }),
  ).toBeVisible();
  await expect(
    panel.getByRole('region', { name: 'Your saved input' }),
  ).toContainText(note);
  await expect(panel.getByRole('button', { name: /Mark done/ })).toHaveCount(0);
  await openWorkAction(page, 'Request changes…');
  await expect(
    panel.getByRole('button', { name: 'Start work', exact: true }),
  ).toBeVisible();
  await panel.getByRole('button', { name: 'Back to item' }).click();
  value.setItem({ revision: 4, status: 'open', completionWait: undefined });
  await openWorkAction(page, 'Refresh');
  await expect(noteField).toHaveValue(note);
  await expect(
    panel.getByRole('button', { name: 'Mark done', exact: true }),
  ).toBeDisabled();
  expect(errors.errors).toEqual([]);
});

test('Work opens the relevant allowance without answering or starting work @work-loop', async ({
  page,
  browserName,
}) => {
  const errors = watchPageErrors(page, browserName);
  const message = 'This Work reached its assessment allowance.';
  const value = await presentation(page, errors.reload, {
    status: 'needs_attention',
    workRecovery: { kind: 'increase_allowance', message },
    usage: {
      evaluations: 12,
      tasks: 0,
      modelRequests: 0,
      reservedModelRequests: 0,
      actions: 0,
      followUps: 0,
    },
  });
  let saves = 0;
  let executionRequests = 0;
  await page.route(`**/api/work-items/${value.item.id}/actions/*`, (route) => {
    if (!route.request().url().endsWith('/authorize')) {
      executionRequests++;
      return route.abort('failed');
    }
    saves++;
    const { budget, revision } = route
      .request()
      .postDataJSON() as WorkActionInput;
    expect(revision).toBe(1);
    expect(budget).toEqual({ ...value.item.budget, maxEvaluations: 13 });
    value.setItem({
      budget,
      status: 'open',
      revision: 2,
      workRecovery: undefined,
    });
    return route.fulfill({ json: { item: value.item } });
  });
  await value.open();
  await expect(detail(page).getByText(message)).toBeVisible();
  await expect(detail(page).getByLabel('Your answer')).toHaveCount(0);
  await expect(
    detail(page).getByRole('button', { name: 'Start work…', exact: true }),
  ).toHaveCount(0);
  await detail(page)
    .getByRole('button', { name: 'Increase allowance…', exact: true })
    .press('Enter');
  await expect(
    detail(page).getByRole('button', { name: 'Back to item', exact: true }),
  ).toBeFocused();
  const allowance = detail(page).getByRole('form', {
    name: 'Work allowance',
    exact: true,
  });
  await expect(allowance).toBeVisible();
  await allowance
    .getByRole('spinbutton', { name: 'Assessments', exact: true })
    .fill('13');
  await allowance
    .getByRole('button', { name: 'Save allowance', exact: true })
    .click();
  await expect(allowance).toBeHidden();
  await expect(
    detail(page).getByRole('button', { name: 'Delegate to AI…', exact: true }),
  ).toBeVisible();
  expect(saves).toBe(1);
  expect(executionRequests).toBe(0);
  expect(errors.errors).toEqual([]);
});

test('open Work offers live allowance recovery @work-loop', async ({
  page,
  browserName,
}) => {
  const errors = watchPageErrors(page, browserName);
  const notify = await fixtureNotifications(page);
  const pauseReason =
    'The observed model step limit (24) was exceeded; the next request may already have started';
  const execution = {
    taskId: 'blocked-task',
    status: 'running',
    revision: 3,
    summary: '',
    error: '',
    currentAgentName: 'Writer',
    activeRunId: 'active-round',
    updatedAt: new Date().toISOString(),
  };
  const value = await presentation(page, errors.reload, {
    status: 'running',
    activeTaskId: 'blocked-task',
    execution,
    budget: {
      maxEvaluations: 12,
      maxTasks: 4,
      maxModelRequests: 24,
      maxActions: 16,
      maxFollowUps: 8,
    },
    usage: {
      evaluations: 0,
      tasks: 1,
      modelRequests: 24,
      reservedModelRequests: 24,
      actions: 0,
      followUps: 0,
    },
  });
  const { user } = await (await page.request.get('/api/auth/status')).json();
  let pausedTask: Task = {
    id: 'blocked-task',
    workItemId: value.item.id,
    roomId: value.room.id,
    resourceId: value.room.resourceId,
    threadRootId: '',
    originMessageId: '',
    requestedByUserId: user.id,
    goal: value.item.goal,
    status: 'needs_attention',
    revision: 4,
    participants: [
      {
        agent: value.agent,
        runnerId: 'fixture-runner',
        runnerName: 'Fixture Runner',
      },
    ],
    currentAgentId: value.agent.id,
    activeRunId: '',
    baseSharedCommit: 'a'.repeat(40),
    checkpointCommit: 'b'.repeat(40),
    publishedCommit: '',
    error: pauseReason,
    summary: 'The first draft is saved.',
    turnsUsed: 6,
    maxTurns: 6,
    modelRequestsUsed: 24,
    maxModelRequests: 24,
    inputRevision: 0,
    inputBytes: 0,
    coveredInputRevision: 0,
    createdAt: value.item.createdAt,
    updatedAt: value.item.updatedAt,
  };
  let continuations = 0;
  await page.route('**/api/tasks/blocked-task?*', (route) =>
    route.fulfill({ json: { task: pausedTask } }),
  );
  await page.route('**/api/tasks/blocked-task/continue?*', (route) => {
    continuations++;
    expect(route.request().postDataJSON()).toMatchObject({
      revision: pausedTask.revision,
      agentId: value.agent.id,
      addTurns: 1,
      addModelRequests: 24,
      fromLatest: false,
      content: 'Finish the saved draft.',
    });
    pausedTask = {
      ...pausedTask,
      revision: 5,
      status: 'queued',
      activeRunId: 'resumed-round',
      maxTurns: 7,
      maxModelRequests: 48,
      error: '',
    };
    return route.fulfill({ json: { task: pausedTask } });
  });
  await value.open();
  await expect(
    detail(page).getByText('Working · Writer', { exact: true }),
  ).toBeVisible();
  await expect(
    detail(page).getByRole('button', { name: 'View progress', exact: true }),
  ).toBeVisible();
  value.setItem({
    execution: {
      ...execution,
      status: 'needs_attention',
      revision: 4,
      summary: 'The first draft is saved.',
      error: pauseReason,
      activeRunId: '',
    },
  });
  await notify('task.updated', value.room.id, execution.taskId, value.item.id);
  const increase = detail(page).getByRole('button', {
    name: 'Increase allowance…',
    exact: true,
  });
  await expect(increase).toBeVisible();
  await expect(
    detail(page).getByText(
      'This attempt reached its step limit and used all 24 model requests for this Work.',
      { exact: true },
    ),
  ).toBeVisible();
  await expect(
    detail(page).getByText('Needs attention · Writer', { exact: true }),
  ).toBeVisible();
  await expect(
    detail(page).getByRole('button', { name: 'View progress', exact: true }),
  ).toHaveCount(0);
  await capture(page, 'allowance-paused');
  await increase.press('Enter');
  const allowance = detail(page).getByRole('form', {
    name: 'Work allowance',
    exact: true,
  });
  await expect(allowance).toBeVisible();
  const modelRequests = allowance.getByRole('spinbutton', {
    name: 'Model requests',
    exact: true,
  });
  await expect(modelRequests).toHaveValue('24');
  await expect(modelRequests).toHaveAccessibleDescription('24 used');
  await expect(allowance.getByRole('spinbutton')).toHaveCount(1);
  const expiry = allowance.getByLabel('Authorization expires');
  await expect(expiry).toBeVisible();
  const allowanceNote = allowance.getByLabel('Note (optional)', {
    exact: true,
  });
  await expect(allowanceNote).toHaveCount(0);
  const saveAllowance = allowance.getByRole('button', {
    name: 'Save allowance',
    exact: true,
  });
  await expect(saveAllowance).toHaveAccessibleDescription(
    'Continue work after saving.',
  );
  await expect(saveAllowance).toBeDisabled();
  await capture(page, 'allowance-editor');
  await modelRequests.fill('25');
  await expect(saveAllowance).toBeEnabled();
  await modelRequests.fill('24');
  await expect(saveAllowance).toBeDisabled();
  const savedExpiry = await expiry.inputValue();
  await expiry.fill(
    `${savedExpiry.slice(0, -2)}${savedExpiry.endsWith('00') ? '01' : '00'}`,
  );
  await expect(saveAllowance).toBeEnabled();
  await expiry.fill(savedExpiry);
  await expect(saveAllowance).toBeDisabled();
  await openWorkAction(page, 'Allowance and access…');
  const assessments = allowance.getByRole('spinbutton', {
    name: 'Assessments',
    exact: true,
  });
  await expect(allowance.getByRole('spinbutton')).toHaveCount(5);
  await allowanceNote.fill(
    'Finish the saved proposal before requesting review.',
  );
  await expect(saveAllowance).toBeEnabled();
  await detail(page)
    .getByRole('button', { name: 'Back to item', exact: true })
    .click();
  await increase.press('Enter');
  await expect(allowanceNote).toHaveValue(
    'Finish the saved proposal before requesting review.',
  );
  await allowanceNote.clear();
  await expect(saveAllowance).toBeDisabled();
  await assessments.fill('13');
  await detail(page)
    .getByRole('button', { name: 'Back to item', exact: true })
    .click();
  await increase.press('Enter');
  await expect(assessments).toHaveValue('13');
  await assessments.fill('12');
  await expect(assessments).toBeVisible();
  const authorize = `**/api/work-items/${value.item.id}/actions/authorize`;
  await page.route(authorize, (route) => {
    const { budget, expiresAt } = route
      .request()
      .postDataJSON() as WorkActionInput;
    expect(budget).toEqual({ ...value.item.budget, maxModelRequests: 48 });
    expect(expiresAt).toBeUndefined();
    value.setItem({ budget, revision: 2 });
    return route.fulfill({ json: { item: value.item } });
  });
  await modelRequests.fill('48');
  await expect(modelRequests).toHaveAccessibleDescription(
    '24 used · 24 currently authorized',
  );
  await saveAllowance.click();
  await expect(allowance).toBeHidden();
  expect(continuations).toBe(0);
  await expect(
    detail(page).getByRole('button', {
      name: 'Review and continue…',
      exact: true,
    }),
  ).toBeVisible();
  await detail(page)
    .getByRole('button', { name: 'Back to Work', exact: true })
    .click();
  const pausedRow = work(page)
    .getByRole('button')
    .filter({ hasText: value.item.goal });
  await expect(
    pausedRow.getByText('Needs attention', { exact: true }),
  ).toBeVisible();
  await expect(pausedRow.getByText('Working', { exact: true })).toHaveCount(0);
  await capture(page, 'paused-work-list');
  await value.open();
  await expect(
    detail(page).getByText('Needs attention · Writer', { exact: true }),
  ).toBeVisible();
  await expect(
    detail(page).getByRole('button', { name: 'Start work…', exact: true }),
  ).toHaveCount(0);
  await openWorkAction(page, 'Allowance and access…');
  await expect(
    detail(page).getByRole('form', { name: 'Work allowance', exact: true }),
  ).toBeVisible();
  let releaseSave!: () => void;
  let observedSave!: () => void;
  const saveGate = new Promise<void>((resolve) => {
    releaseSave = resolve;
  });
  const saveObserved = new Promise<void>((resolve) => {
    observedSave = resolve;
  });
  await page.route('**/api/me/drafts/conversation', async (route) => {
    if (
      route.request().method() !== 'PUT' ||
      route.request().postDataJSON().key !==
        `work-item-allowance:${value.item.id}`
    )
      return route.fallback();
    observedSave();
    await saveGate;
    return route.fallback();
  });
  await detail(page)
    .getByRole('form', { name: 'Work allowance', exact: true })
    .getByLabel('Note (optional)', { exact: true })
    .fill('Keep this allowance note.');
  await detail(page)
    .getByRole('button', { name: 'Back to item', exact: true })
    .click();
  await detail(page)
    .getByRole('button', { name: 'Review and continue…', exact: true })
    .click();
  await saveObserved;
  await detail(page)
    .getByRole('button', { name: 'Back to Work', exact: true })
    .click();
  releaseSave();
  await expect(detail(page)).toHaveCount(0);
  await expect(
    work(page).getByRole('region', {
      name: 'Session details',
      exact: true,
    }),
  ).toHaveCount(0);
  await work(page)
    .getByRole('button')
    .filter({ hasText: value.item.goal })
    .click();
  await detail(page)
    .getByRole('button', { name: 'Review and continue…', exact: true })
    .click();
  const collaboration = work(page).getByRole('region', {
    name: 'Session details',
    exact: true,
  });
  await expect(collaboration).toBeVisible();
  await expect(work(page)).toHaveClass(/is-active/);
  await collaboration
    .getByRole('button', { name: 'Continue…', exact: true })
    .click();
  await collaboration
    .getByRole('spinbutton', { name: 'Additional turns', exact: true })
    .fill('1');
  await collaboration
    .getByRole('spinbutton', { name: 'Additional model requests', exact: true })
    .fill('24');
  await collaboration
    .getByRole('textbox', { name: 'What should happen next?', exact: true })
    .fill('Finish the saved draft.');
  await collaboration
    .getByRole('button', { name: 'Continue work', exact: true })
    .click();
  await expect(
    collaboration.getByText('Waiting for Runner', { exact: true }),
  ).toBeVisible();
  expect(continuations).toBe(1);
  await collaboration
    .getByRole('button', { name: 'Back to Work Item', exact: true })
    .click();
  await expect(
    detail(page).getByRole('heading', { name: value.item.goal, exact: true }),
  ).toBeVisible();
  expect(errors.errors).toEqual([]);
});

test('linked task and run inspection stay inside Work and return to the same matter', async ({
  page,
  browserName,
}) => {
  const errors = watchPageErrors(page, browserName);
  const taskId = `work-task-${randomUUID()}`;
  const runId = `work-run-${randomUUID()}`;
  const createdAt = new Date().toISOString();
  const value = await presentation(page, errors.reload, {
    status: 'running',
    activeTaskId: taskId,
    tasks: [{ id: taskId, status: 'running', summary: '', createdAt }],
  });
  const task: Task = {
    id: taskId,
    workItemId: value.item.id,
    roomId: value.room.id,
    resourceId: value.room.resourceId,
    threadRootId: '',
    originMessageId: '',
    requestedByUserId: value.item.ownerUserId,
    goal: value.item.goal,
    status: 'running',
    revision: 2,
    participants: [
      {
        agent: value.agent,
        runnerId: 'fixture-runner',
        runnerName: 'Fixture Runner',
      },
    ],
    currentAgentId: value.agent.id,
    activeRunId: runId,
    baseSharedCommit: 'a'.repeat(40),
    checkpointCommit: 'a'.repeat(40),
    publishedCommit: '',
    error: '',
    summary: '',
    turnsUsed: 1,
    maxTurns: 6,
    modelRequestsUsed: 1,
    maxModelRequests: 24,
    inputRevision: 0,
    inputBytes: 0,
    coveredInputRevision: 0,
    createdAt,
    updatedAt: createdAt,
  };
  const run: Run = {
    id: runId,
    taskId,
    roomId: value.room.id,
    threadRootId: '',
    originMessageId: '',
    agentId: value.agent.id,
    resourceId: value.room.resourceId,
    runnerId: 'fixture-runner',
    runnerName: 'Fixture Runner',
    prompt: value.item.goal,
    references: [],
    status: 'running',
    createdAt,
    updatedAt: createdAt,
    finishedAt: '',
    error: '',
    output: '',
    sessionId: '',
    sessionMode: 'fresh',
    baselineCommit: 'a'.repeat(40),
    resultCommit: '',
    agentSnapshot: value.agent,
    environment: null,
    checks: [],
    files: [],
    exitCode: null,
    testExitCode: null,
    maxTokens: 4096,
    maxSteps: 8,
    timeoutSeconds: 180,
    sessionGeneration: 1,
    published: false,
  };
  await page.route(`**/api/tasks/${taskId}?*`, (route) =>
    route.fulfill({ json: { task } }),
  );
  await page.route(`**/api/runs/${runId}?view=summary`, (route) =>
    route.fulfill({
      json: { run: { ...timelineFixture(run), workItemId: task.workItemId } },
    }),
  );
  await page.route(`**/api/runs/${runId}/reply`, (route) =>
    route.fulfill({ json: { message: null } }),
  );
  await page.route(`**/api/runs/${runId}`, (route) =>
    route.fulfill({ json: { run } }),
  );
  await page.route(`**/api/runs/${runId}/activity?*`, (route) =>
    route.fulfill({
      json: { items: [], through: 0, hasOlder: false, hasNewer: false },
    }),
  );
  await value.open();
  await openWorkAction(page, 'Records');
  await detail(page)
    .getByRole('tab', { name: 'Sessions', exact: true })
    .click();
  await detail(page)
    .getByRole('button', { name: 'Open execution', exact: true })
    .click();
  const execution = work(page).getByRole('region', {
    name: 'Session details',
    exact: true,
  });
  await expect(execution).toContainText(value.item.goal);
  await execution
    .getByRole('button', { name: 'View current work', exact: true })
    .click();
  const inspector = work(page).getByRole('region', {
    name: 'Work details',
    exact: true,
  });
  await expect(inspector).toContainText('Fixture Runner');
  await inspector
    .getByRole('button', { name: 'Open session', exact: true })
    .click();
  await expect(work(page)).toHaveClass(/is-active/);
  await expect(inspector).toHaveCount(0);
  await expect(execution).toContainText(value.item.goal);
  await execution
    .getByRole('button', { name: 'View current work', exact: true })
    .click();
  await inspector
    .getByRole('button', { name: 'Back to session', exact: true })
    .click();
  await execution
    .getByRole('button', { name: 'Back to Work Item', exact: true })
    .click();
  await expect(detail(page)).toContainText(value.item.goal);
  await expect(
    workspace(page).getByRole('region', {
      name: 'Session details',
      exact: true,
    }),
  ).toHaveCount(0);
  await expect(work(page)).toHaveCount(1);
  expect(errors.errors).toEqual([]);
});

test('Room notes choose and read source evidence before and after opening Work', async ({
  page,
}, info) => {
  await signIn(page);
  const room = await createRoom(
    page,
    `Evidence source ${randomUUID().slice(0, 8)}`,
  );
  const text = 'Keep the exact room discussion with this note.';
  await post(page, room.name, text);
  await openRoomMore(page, 'Team notes…');
  const notes = workspace(page).getByRole('region', { name: 'Room memory' });
  await notes.getByRole('button', { name: 'New note…' }).click();
  await notes
    .getByLabel('Note', { exact: true })
    .fill('Review the discussion.');
  const source = notes.locator('summary').filter({ hasText: /^Source$/ });
  const evidence = notes.locator('summary').filter({ hasText: /^Evidence/ });
  await source.click();
  await notes
    .getByRole('combobox', { name: 'Source' })
    .selectOption('source_event');
  await evidence.click();
  const option = notes.getByRole('checkbox', { name: new RegExp(text) });
  await option.check();
  await expect(workspace(page)).toHaveClass(/is-active/);
  const options = notes.locator('.work-item-evidence-options');
  const styles = () =>
    options.evaluate((el) => {
      const style = getComputedStyle(el);
      const label = getComputedStyle(el.querySelector('label')!);
      return {
        labelFont: label.fontFamily,
        labelWeight: label.fontWeight,
        display: style.display,
        gap: style.gap,
        maxHeight: style.maxHeight,
        overflow: style.overflowY,
        width: Math.round(el.getBoundingClientRect().width),
      };
    });
  const first = await styles();
  await options.screenshot({
    path: info.outputPath('memory-evidence-first.png'),
  });
  const save = notes.getByRole('button', { name: 'Save note', exact: true });
  const original = notes
    .locator('summary')
    .filter({ hasText: /^Source event$/ });
  const openOriginal = async () => {
    if ((await original.locator('..').getAttribute('open')) === null)
      await original.press('Enter');
    await expect(notes.getByText(text, { exact: true })).toBeVisible();
    await expect(original.locator('..').locator('time')).toHaveAttribute(
      'datetime',
      /^\d{4}-/,
    );
    return original.evaluate((el) => ({
      display: getComputedStyle(el).display,
      width: Math.round(el.getBoundingClientRect().width),
    }));
  };
  await save.click();
  const coldOriginal = await openOriginal();
  expect(coldOriginal.display).toBe('flex');
  await notes.getByRole('button', { name: 'Revise…', exact: true }).click();
  await notes.getByLabel('Note', { exact: true }).fill('Reviewed discussion.');
  await source.click();
  await evidence.click();
  await expect(option).toBeChecked();

  await openApp(page, 'Work');
  await expect(
    work(page).getByRole('button', {
      name: 'More work list actions',
      exact: true,
    }),
  ).toBeVisible();
  await openApp(page, 'Discussion');
  await expect(option).toBeChecked();
  const second = await styles();
  await options.screenshot({
    path: info.outputPath('memory-evidence-after-work.png'),
  });
  expect(second).toMatchObject({
    display: 'grid',
    gap: '9px',
    maxHeight: '260px',
    overflow: 'auto',
  });
  expect(first).toEqual(second);
  await save.click();
  await expect(
    notes.getByText('Reviewed discussion.', { exact: true }),
  ).toBeVisible();
  expect(await openOriginal()).toEqual(coldOriginal);
});

test('memory is room-scoped, versioned and recoverable without granting work', async ({
  page,
  browserName,
}) => {
  const errors = watchPageErrors(page, browserName);
  await signIn(page);
  const room = await createRoom(
    page,
    `Room memory ${randomUUID().slice(0, 8)}`,
  );
  await openRoomMore(page, 'Team notes…');
  const memory = workspace(page).getByRole('region', {
    name: 'Room memory',
    exact: true,
  });
  await memory.getByRole('button', { name: 'New note…', exact: true }).click();
  const original = 'The customer prefers concise proposals. 客户偏好简洁。';
  await memory.getByLabel('Note', { exact: true }).fill(original);
  await expect
    .poll(async () => {
      const saved = await (
        await page.request.get(
          `/api/me/drafts/conversation?key=${encodeURIComponent(`memory:${room.id}:new`)}`,
        )
      ).json();
      return saved.draft.value?.content;
    })
    .toBe(original);
  await memory.getByRole('button', { name: 'Save note', exact: true }).click();
  await expect(memory.getByText(original, { exact: true })).toBeVisible();
  await memory.getByRole('button', { name: 'Revise…', exact: true }).click();
  const updated = original + ' Include a one-page budget.';
  await memory.getByLabel('Note', { exact: true }).fill(updated);
  await page.route('**/api/memories/*', async (route) => {
    if (route.request().method() !== 'PUT') return route.fallback();
    expect((await route.fetch()).ok()).toBe(true);
    return route.abort('failed');
  });
  await memory.getByRole('button', { name: 'Save note', exact: true }).click();
  await expect(
    memory.getByRole('button', { name: 'Check Saved Operation', exact: true }),
  ).toBeVisible();
  await memory
    .getByRole('button', { name: 'Check Saved Operation', exact: true })
    .click();
  await expect(memory.locator('pre')).toHaveText(updated);
  await expect(memory.locator('pre')).toBeVisible();
  await memory
    .getByRole('button', { name: 'Previous Revision', exact: true })
    .click();
  await expect(memory.locator('pre')).toHaveText(original);
  let status = 403;
  const revisions: (string | null)[] = [];
  await page.route('**/api/memories/*', (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    revisions.push(new URL(route.request().url()).searchParams.get('revision'));
    return status === 200
      ? route.fallback()
      : route.fulfill({ status, json: { error: `Revision read ${status}` } });
  });
  const current = memory.getByRole('button', {
    name: 'Current Revision',
    exact: true,
  });
  const previous = memory.getByRole('button', {
    name: 'Previous Revision',
    exact: true,
  });
  const retry = memory.getByRole('button', {
    name: 'Retry Revision',
    exact: true,
  });
  await current.click();
  await expect(memory.getByRole('alert')).toContainText('Revision read 403');
  await memory.screenshot({
    path: test.info().outputPath('denied-note-revision.png'),
  });
  await expect(memory.locator('pre')).toHaveCount(0);
  await expect(current).toHaveCount(0);
  await expect(memory.getByRole('button', { name: 'Revise…' })).toHaveCount(0);
  status = 503;
  await retry.click();
  await expect(memory.getByRole('alert')).toContainText('Revision read 503');
  await expect(memory.locator('pre')).toHaveCount(0);
  status = 200;
  await retry.click();
  await expect(memory.locator('pre')).toHaveText(updated);
  expect(revisions.at(-1)).toBeNull();
  status = 503;
  await previous.click();
  await expect(memory.getByRole('alert')).toContainText('Revision read 503');
  await expect(memory.locator('pre')).toHaveText(original);
  status = 403;
  await retry.click();
  await expect(memory.getByRole('alert')).toContainText('Revision read 403');
  await expect(memory.locator('pre')).toHaveCount(0);
  status = 200;
  await retry.click();
  await expect(memory.locator('pre')).toHaveText(original);
  expect(revisions.at(-1)).toBe('1');
  await current.click();
  await expect(memory.locator('pre')).toHaveText(updated);
  await memory
    .getByRole('button', { name: 'Remove note', exact: true })
    .click();
  await expect(memory.locator('pre')).toHaveCount(0);
  expect((await roomWorkPage(page, room.id)).items).toHaveLength(0);
  await errors.reload();
  await openApp(page, 'Discussion');
  await openRoomMore(page, 'Team notes…');
  await memory.getByRole('button', { name: 'New note…', exact: true }).click();
  await expect(memory.getByLabel('Note', { exact: true })).toBeEnabled();
  await expect(memory.getByLabel('Note', { exact: true })).toHaveValue('');
  expect(errors.errors).toEqual([]);
});

test('assessment context pages retain frozen work and memory revisions after current values change', async ({
  page,
  browserName,
}) => {
  const errors = watchPageErrors(page, browserName);
  await signIn(page);
  const room = await createRoom(
    page,
    `Frozen context ${randomUUID().slice(0, 8)}`,
  );
  const created = await mutate(page, `/rooms/${room.id}/work-items`, {
    requestId: randomUUID(),
    goal: 'Prepare a proposal',
    completionCriteria: 'The owner verifies it.',
  });
  expect(created.ok()).toBe(true);
  const { item } = (await created.json()) as { item: WorkItem };
  const notes: Memory[] = [];
  for (const content of [
    'The customer prefers a one-page proposal.',
    'The budget requires an explicit owner decision.',
  ]) {
    const saved = await mutate(page, `/rooms/${room.id}/memories`, {
      requestId: randomUUID(),
      revision: 0,
      content,
      provenance: { kind: 'human_note' },
    });
    expect(saved.ok()).toBe(true);
    notes.push((await saved.json()).memory);
  }
  expect(
    (
      await mutate(
        page,
        `/memories/${notes[0].id}`,
        {
          requestId: randomUUID(),
          revision: 1,
          content: 'The customer now prefers a detailed proposal.',
          provenance: { kind: 'human_note' },
        },
        'PUT',
      )
    ).ok(),
  ).toBe(true);
  expect(
    (
      await mutate(page, `/work-items/${item.id}/actions/stop`, {
        requestId: randomUUID(),
        revision: item.revision,
        comment:
          'The current matter was cancelled after this historical assessment.',
      })
    ).ok(),
  ).toBe(true);
  const frozenWork = { ...item, recentDecisions: item.decisions };
  const evaluation: Evaluation = {
    id: 'fixture-frozen-context',
    status: 'observed',
    policy: {
      id: 'historical-policy',
      roomId: room.id,
      sourceId: 'room',
      revision: 1,
      ownerUserId: item.ownerUserId,
      enabled: true,
      mode: 'observe',
      rules: 'Assess the proposal request.',
      allowedActorIds: [item.ownerUserId],
      participantAgentIds: ['historical-agent'],
      firstAgentId: 'historical-agent',
      maxTurns: 6,
      maxModelRequests: 24,
      dailyEvaluations: 12,
      dailyTasks: 4,
      allowAnswers: false,
      allowComments: false,
      credentialConfigured: false,
      startAfter: 0,
    },
    events: [],
    tasks: [],
    totalTasks: 0,
    tasksOmitted: false,
    workItems: [frozenWork],
    totalWorkItems: 1,
    workItemsOmitted: false,
    memories: [notes[0]],
    totalMemories: 2,
    memoriesOmitted: true,
    modelRevision: 'historical-model',
    assessment: {
      outcome: 'wait',
      reason: 'Wait for the owner.',
      workItemId: item.id,
      waitCondition: 'The owner provides acceptance.',
    },
    createdAt: item.createdAt,
  };
  await page.route(
    '**/api/automation-evaluations/fixture-frozen-context',
    (route) => route.fulfill({ json: evaluation }),
  );
  let workStatus = 503;
  let memoryStatus = 200;
  const memoryOffsets: number[] = [];
  await page.route(
    '**/api/automation-evaluations/fixture-frozen-context/context/*?*',
    (route) => {
      const url = new URL(route.request().url());
      const after = Number(url.searchParams.get('after'));
      const workContext = url.pathname.endsWith('/work-items');
      if (!workContext) memoryOffsets.push(after);
      const status = workContext ? workStatus : memoryStatus;
      if (status !== 200)
        return route.fulfill({
          status,
          json: { error: `Context read ${status}` },
        });
      if (workContext)
        return route.fulfill({
          json: { items: [frozenWork], nextAfter: 1, hasMore: false, total: 1 },
        });
      return route.fulfill({
        json: {
          items: [notes[after]],
          nextAfter: after + 1,
          hasMore: after === 0,
          total: 2,
        },
      });
    },
  );
  await page.route(`**/api/rooms/${room.id}/automation-events?*`, (route) => {
    const page: SourceEventPage = {
      items: [
        {
          seq: 1,
          id: 'fixture-context-event',
          roomId: room.id,
          sourceId: 'room',
          threadKey: `${room.id}:room`,
          kind: 'room.message',
          actorId: item.ownerUserId,
          actorLogin: 'Owner',
          actorKind: 'user',
          content: 'Please prepare the customer proposal.',
          preview: 'Please prepare the customer proposal.',
          occurredAt: item.createdAt,
          status: 'observed',
          evaluationId: evaluation.id,
        },
      ],
      through: 1,
      nextAfter: null,
      nextBefore: null,
      hasMore: false,
    };
    return route.fulfill({ json: page });
  });
  await openRoomMore(page, 'Activity…');
  const record = automation(page)
    .locator('.automation-event-list > li')
    .filter({ hasText: 'Please prepare the customer proposal.' });
  await record.getByText('Details', { exact: true }).click();
  await record.getByText('Assessment decision', { exact: true }).click();
  await record.getByText('Work items assessed', { exact: true }).click();
  await expect(
    record.getByText(`Open · Revision ${item.revision}`, { exact: true }),
  ).toBeVisible();
  const workContext = record.locator('details').filter({
    has: page.locator(':scope > summary', { hasText: 'Work items assessed' }),
  });
  const memoryContext = record.locator('details').filter({
    has: page.locator(':scope > summary', { hasText: 'Memory assessed' }),
  });
  await expect(workContext.getByRole('alert')).toContainText(
    'Context read 503',
  );
  workStatus = 403;
  await workContext.getByRole('button', { name: 'Retry Context' }).click();
  await expect(workContext.getByRole('alert')).toContainText(
    'Context read 403',
  );
  await expect(
    workContext.getByRole('button', { name: 'Open Current Work Item' }),
  ).toHaveCount(0);
  await expect(workContext.getByText(item.goal, { exact: true })).toHaveCount(
    0,
  );
  workStatus = 200;
  await workContext.getByRole('button', { name: 'Retry Context' }).click();
  await expect(
    workContext.getByRole('strong').filter({ hasText: item.goal }),
  ).toBeVisible();
  await record.getByText('Memory assessed', { exact: true }).click();
  await expect(
    record.getByText(notes[0].content, { exact: true }),
  ).toBeVisible();
  await expect(
    record.getByText('The customer now prefers a detailed proposal.', {
      exact: true,
    }),
  ).toHaveCount(0);
  const more = memoryContext.getByRole('button', { name: 'More Context' });
  await expect(more).toBeVisible();
  memoryStatus = 503;
  await more.click();
  await expect(memoryContext.getByRole('alert')).toContainText(
    'Context read 503',
  );
  await expect(
    memoryContext.getByText(notes[0].content, { exact: true }),
  ).toHaveCount(0);
  memoryStatus = 200;
  const retryMemory = memoryContext.getByRole('button', {
    name: 'Retry Context',
  });
  await retryMemory.click();
  const secondNote = memoryContext.getByText(notes[1].content, { exact: true });
  await expect(secondNote).toBeVisible();
  await expect(memoryContext.getByText('2–2 of 2')).toBeVisible();

  const assessmentSummary = record.getByText('Assessment decision', {
    exact: true,
  });
  await assessmentSummary.click();
  await expect(secondNote).toBeHidden();
  memoryStatus = 503;
  await assessmentSummary.click();
  await expect(memoryContext.getByRole('alert')).toContainText(
    'Context read 503',
  );
  await expect(secondNote).toBeVisible();
  memoryStatus = 403;
  await retryMemory.click();
  await expect(memoryContext.getByRole('alert')).toContainText(
    'Context read 403',
  );
  await memoryContext.scrollIntoViewIfNeeded();
  await automation(page).screenshot({
    path: test.info().outputPath('denied-assessment-context.png'),
  });
  await expect(secondNote).toHaveCount(0);
  await expect(memoryContext.getByText('2–2 of 2')).toHaveCount(0);
  await expect(
    memoryContext.getByRole('button', { name: 'Previous Context' }),
  ).toHaveCount(0);
  memoryStatus = 200;
  await retryMemory.click();
  await expect(secondNote).toBeVisible();
  expect(memoryOffsets.at(-1)).toBe(1);
  await memoryContext.getByRole('button', { name: 'Previous Context' }).click();
  await expect(
    memoryContext.getByText(notes[0].content, { exact: true }),
  ).toBeVisible();
  await record
    .getByRole('button', { name: 'Open Current Work Item', exact: true })
    .click();
  await expect(
    detail(page).getByText('Cancelled', { exact: true }),
  ).toBeVisible();
  expect(errors.errors).toEqual([]);
});

test('Activity retains its accepted page, local retry and private answer through earlier progress', async ({
  page,
}) => {
  const value = await presentation(
    page,
    async () => {
      await page.reload();
    },
    {
      status: 'waiting_for_person',
      currentDecision: {
        kind: 'judgment',
        text: 'Which launch day should we use?',
      },
    },
  );
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let failed = true;
  let newerProgress = false;
  const requestedCursors: string[] = [];
  const timestamp = (seq: number) =>
    new Date(Date.parse(value.item.createdAt) + seq * 1000).toISOString();
  const report = [
    '# Complete result from the saved document',
    '',
    'The reviewed proposal identifies the launch day and responsible owner.',
    '',
    'The report preserves the reviewer’s exact note.',
    '',
    'Keep the timeline’s latest page available while reading an earlier entry.',
  ].join('\n');
  const originalGoal =
    'Original request with the final launch-day instructions.';
  const completionNote = 'I confirmed the trial scope with the requester.';
  const entry = (seq: number, content: string, kind = 'wait', taskId = '') => ({
    id: `progress-${seq}`,
    seq,
    kind,
    content,
    taskId,
    createdAt: timestamp(seq),
  });
  await page.route(
    `**/api/work-items/${value.item.id}/history/timeline?*`,
    async (route) => {
      const cursor =
        new URL(route.request().url()).searchParams.get('cursor') ?? '';
      requestedCursors.push(cursor);
      if (cursor === 'earlier') {
        if (failed)
          return route.fulfill({
            status: 503,
            json: { error: 'Earlier progress is unavailable.' },
          });
        await gate;
        return route.fulfill({
          json: {
            items: [
              entry(2, 'Earlier progress retained'),
              entry(1, originalGoal, 'create'),
            ],
            cursor: 'earlier',
            nextCursor: '',
          },
        });
      }
      return route.fulfill({
        json: {
          items: [
            entry(6, completionNote, 'complete'),
            entry(5, report, 'result', 'saved-execution'),
            entry(
              4,
              !cursor && newerProgress
                ? 'A new customer reply arrived'
                : 'The document was saved',
            ),
            entry(3, 'Waiting for the customer'),
          ],
          cursor: cursor || 'original-first',
          nextCursor: 'earlier',
        },
      });
    },
  );
  await value.open();
  await detail(page)
    .getByLabel('Your answer', { exact: true })
    .fill('Use Thursday.');
  await detail(page)
    .getByRole('button', { name: 'Activity', exact: true })
    .click();
  const activity = detail(page).getByRole('region', {
    name: 'Activity',
    exact: true,
  });
  await expect(activity).toContainText('The document was saved');
  await expect(
    detail(page).getByRole('heading', { name: 'Activity' }),
  ).toBeVisible();
  await expect(activity.locator('time').first()).toHaveAttribute(
    'datetime',
    timestamp(6),
  );
  await expect(
    activity.getByRole('button', {
      name: 'Result saved · View execution',
      exact: true,
    }),
  ).toBeVisible();
  const reportDisclosure = activity
    .locator('summary')
    .filter({ hasText: /^Result report$/ });
  const reportHeading = activity.getByRole('heading', {
    name: 'Complete result from the saved document',
  });
  await expect(reportHeading).toHaveCount(0);
  const readsBeforeExpansion = requestedCursors.length;
  await reportDisclosure.press('Enter');
  await expect(reportHeading).toBeVisible();
  await expect(activity).toContainText(
    'The report preserves the reviewer’s exact note.',
  );
  await expect(
    activity.getByRole('button', { name: /^Collapse / }),
  ).toHaveCount(0);
  await reportDisclosure.press('Space');
  await expect(reportDisclosure).toBeFocused();
  await expect(reportHeading).not.toBeVisible();
  await expect(
    activity.locator('summary').filter({ hasText: /^Completion note$/ }),
  ).toHaveCount(0);
  await expect(
    activity.getByText(completionNote, { exact: true }),
  ).toBeVisible();
  expect(requestedCursors).toHaveLength(readsBeforeExpansion);
  await expect(
    detail(page).getByRole('tablist', { name: 'Record categories' }),
  ).toBeHidden();
  await activity.getByRole('button', { name: 'Earlier', exact: true }).click();
  await expect(activity.getByRole('alert')).toContainText(
    'Earlier progress is unavailable.',
  );
  await expect(activity).toContainText('The document was saved');
  failed = false;
  await activity
    .getByRole('button', { name: 'Retry Activity', exact: true })
    .click();
  await expect(activity.getByRole('alert')).toBeVisible();
  await expect(activity).toContainText('The document was saved');
  release();
  await expect(activity).toContainText('Earlier progress retained');
  await expect(activity.getByRole('alert')).toHaveCount(0);
  await expect(activity.locator('[data-history-record]').first()).toBeFocused();
  await expect(activity.getByText(originalGoal, { exact: true })).toHaveCount(
    0,
  );
  await activity
    .locator('summary')
    .filter({ hasText: /^Original goal$/ })
    .click();
  await expect(activity.getByText(originalGoal, { exact: true })).toBeVisible();
  newerProgress = true;
  await activity.getByRole('button', { name: 'Newer', exact: true }).click();
  await expect(activity).toContainText('The document was saved');
  expect(requestedCursors.at(-1)).toBe('original-first');
  await activity.getByRole('button', { name: 'Earlier', exact: true }).click();
  await expect(activity).toContainText('Earlier progress retained');
  await activity.getByRole('button', { name: 'Latest', exact: true }).click();
  await expect(activity).toContainText('A new customer reply arrived');
  await detail(page)
    .getByRole('button', { name: 'Back to item', exact: true })
    .click();
  await expect(
    detail(page).getByLabel('Your answer', { exact: true }),
  ).toHaveValue('Use Thursday.');
});

test('tracking a goal keeps context and drops hidden AI permissions after reviewing delegation', async ({
  page,
}) => {
  await signIn(page);
  const room = await createRoom(
    page,
    `Completion choices ${randomUUID().slice(0, 8)}`,
  );
  await openItems(page, room.id);
  const panel = work(page);
  await openWorkAction(page, 'New work…');
  const form = panel.getByRole('form', { name: 'New work', exact: true });
  const goal = 'Prepare the checked release note';
  await form.getByLabel('What needs to happen?', { exact: true }).fill(goal);
  await form.getByText('Details', { exact: true }).click();
  await form.getByLabel('Due date', { exact: true }).fill('2030-09-10');
  const delegate = form.getByRole('checkbox', { name: 'Delegate to AI' });
  await expect(form.getByLabel('Completion', { exact: true })).toHaveCount(0);
  await delegate.check();
  await form.getByText('Delivery', { exact: true }).click();
  await expect(form.getByLabel('Completion', { exact: true })).toHaveValue(
    'automatic',
  );
  await delegate.uncheck();
  await expect(
    form.getByRole('button', { name: 'Start work', exact: true }),
  ).toHaveCount(0);
  await panel
    .getByRole('button', { name: 'Back to Work', exact: true })
    .click();
  await openWorkAction(page, 'New work…');
  await expect(
    form.getByLabel('What needs to happen?', { exact: true }),
  ).toHaveValue(goal);
  await expect(delegate).not.toBeChecked();
  const posted = page.waitForRequest(
    (request) =>
      request.method() === 'POST' &&
      request.url().endsWith(`/rooms/${room.id}/work-items`),
  );
  await form.getByRole('button', { name: 'Keep track', exact: true }).click();
  const sent = (await posted).postDataJSON();
  expect(sent).toMatchObject({ goal, dueAt: '2030-09-10', start: false });
  for (const field of [
    'participantAgentIds',
    'firstAgentId',
    'completionMode',
    'githubDelivery',
    'policyId',
    'budget',
    'projectRevision',
  ])
    expect(sent).not.toHaveProperty(field);
  await expect(detail(page)).toContainText(goal);
  const { items } = await roomWorkPage(page, room.id);
  expect(
    (await (await page.request.get(`/api/work-items/${items[0].id}`)).json())
      .item,
  ).toMatchObject({
    completionMode: 'human',
    tasks: [],
  });
  await openWorkAction(page, 'Completion…');
  await detail(page)
    .getByLabel('Completion', { exact: true })
    .selectOption('automatic');
  await detail(page)
    .getByRole('button', { name: 'Save completion settings', exact: true })
    .click();
  await expect(
    detail(page).getByRole('button', { name: 'Back to Work', exact: true }),
  ).toBeVisible();
  expect(
    (await (await page.request.get(`/api/work-items/${items[0].id}`)).json())
      .item,
  ).toMatchObject({
    completionMode: 'automatic',
    completionCriteria: goal,
    tasks: [],
  });
});

test('a denied earlier Work Activity page hides the accepted page and preserves the unfinished answer', async ({
  page,
}, info) => {
  const value = await presentation(
    page,
    async () => {
      await page.reload();
    },
    {
      status: 'waiting_for_person',
      currentDecision: { kind: 'judgment', text: 'Which launch day?' },
    },
  );
  let denyEarlier = true;
  await page.route(
    `**/api/work-items/${value.item.id}/history/timeline?*`,
    (route) => {
      const cursor = new URL(route.request().url()).searchParams.get('cursor');
      if (cursor && denyEarlier)
        return route.fulfill({
          status: 403,
          json: { error: 'Progress is no longer available.' },
        });
      return route.fulfill({
        json: {
          items: [
            {
              id: cursor ? 'earlier' : 'latest',
              seq: cursor ? 1 : 2,
              kind: 'wait',
              content: cursor ? 'Earlier progress' : 'Accepted progress',
              createdAt: value.item.createdAt,
            },
          ],
          cursor: cursor ?? '',
          nextCursor: cursor ? '' : 'earlier',
        },
      });
    },
  );
  await value.open();
  const answer = detail(page).getByLabel('Your answer', { exact: true });
  await answer.fill('Thursday');
  await detail(page)
    .getByRole('button', { name: 'Activity', exact: true })
    .click();
  const activity = detail(page).getByRole('region', {
    name: 'Activity',
    exact: true,
  });
  const record = activity.getByText('Accepted progress', { exact: true });
  await expect(record).toBeVisible();
  await activity.getByRole('button', { name: 'Earlier', exact: true }).click();
  await expect(activity.getByRole('alert')).toContainText(
    'Progress is no longer available.',
  );
  await activity.screenshot({
    path: info.outputPath('denied-work-activity.png'),
  });
  await expect(record).toHaveCount(0);
  denyEarlier = false;
  await activity
    .getByRole('button', { name: 'Retry Activity', exact: true })
    .click();
  await expect(
    activity.getByText('Earlier progress', { exact: true }),
  ).toBeVisible();
  await detail(page)
    .getByRole('button', { name: 'Back to item', exact: true })
    .click();
  await expect(answer).toHaveValue('Thursday');
});

test('delegation binds selected attached editions to the reviewed Room version, including on revision', async ({
  page,
  browserName,
}) => {
  const errors = watchPageErrors(page, browserName);
  const file = {
    resourceId: 'pilot',
    commit: 'a'.repeat(40),
    path: 'January-plan.md',
  };
  const value = await presentation(page, errors.reload, {
    manualFiles: [
      {
        ...file,
        attachedByUserId: 'owner',
        attachedByName: 'Lin',
        createdAt: new Date().toISOString(),
      },
    ],
  });
  let shared = 'b'.repeat(40);
  await page.route('**/api/resources/pilot/files', (route) =>
    route.fulfill({ json: { files: [file.path], commit: shared } }),
  );
  await page.route('**/api/resources/pilot/file?*', (route) =>
    route.fulfill({
      contentType: 'text/plain',
      body:
        new URL(route.request().url()).searchParams.get('commit') ===
        file.commit
          ? 'Maple Studio'
          : 'Cedar Hall',
    }),
  );
  const starts: WorkActionInput[] = [];
  await page.route(
    `**/api/work-items/${value.item.id}/actions/start`,
    (route) => {
      const body: WorkActionInput = route.request().postDataJSON();
      starts.push(body);
      if (starts.length === 1) {
        shared = 'c'.repeat(40);
        return route.fulfill({
          status: 409,
          json: { error: 'Room files changed.' },
        });
      }
      value.setItem({
        status: 'waiting_for_person',
        currentDecision: { kind: 'completion', text: 'Is this work complete?' },
        revision: value.item.revision + 1,
        execution: {
          taskId: 'receipt',
          revision: 1,
          currentAgentName: 'Writer',
          activeRunId: '',
          status: 'completed',
          summary: 'Draft ready',
          error: '',
          updatedAt: new Date().toISOString(),
          baselineCommit: shared,
          inputFiles: body.inputFiles,
        },
      });
      return route.fulfill({ json: { item: value.item } });
    },
  );

  await value.open();
  await detail(page).getByRole('button', { name: 'Delegate to AI…' }).click();
  const form = detail(page).getByRole('form', { name: 'Next step' });
  const start = form.getByRole('button', { name: 'Start work', exact: true });
  const exact = form.getByRole('checkbox', { name: /January-plan.md/ });
  await expect(exact).not.toBeChecked();
  await expect(form).toContainText('bbbbbbbb');
  await expect(form).toContainText('aaaaaaaa');
  await expect(start).toBeDisabled();
  await form.getByRole('button', { name: 'Preview attached' }).click();
  await expect(form).toContainText('Maple Studio');
  await form.getByRole('button', { name: 'Preview current' }).click();
  await expect(form).toContainText('Cedar Hall');
  await exact.check();
  await capture(page, 'exact-file');
  await start.click();
  await expect(form).toContainText('cccccccc');
  await expect(exact).toBeChecked();
  await expect(exact).toBeDisabled();
  await expect(start).toBeDisabled();
  expect(starts[0]).toMatchObject({
    baselineCommit: 'b'.repeat(40),
    inputFiles: [file],
  });
  await form.getByRole('button', { name: 'Use new Room version' }).click();
  await start.click();
  await expect(detail(page)).toContainText('Used as input');
  expect(starts[1]).toMatchObject({
    baselineCommit: shared,
    inputFiles: [file],
  });
  await detail(page).getByRole('button', { name: 'Request changes…' }).click();
  await expect(exact).not.toBeChecked();
  await expect(start).toBeDisabled();
  await form.getByRole('checkbox', { name: 'Use Room files only' }).check();
  await start.click();
  await expect.poll(() => starts.length).toBe(3);
  expect(starts[2]).toMatchObject({ baselineCommit: shared, inputFiles: [] });
  expect(errors.errors).toEqual([]);
});

test('closed work can start a related manual goal without reusing its grant', async ({
  page,
}) => {
  await signIn(page);
  const room = await createRoom(page, 'Related ' + randomUUID().slice(0, 6));
  const original = 'Archive the check-in plan';
  const create = await mutate(page, `/rooms/${room.id}/work-items`, {
    requestId: randomUUID(),
    goal: original,
  });
  expect(create.ok()).toBeTruthy();
  const { item } = (await create.json()) as { item: WorkItem };
  const ended = await mutate(page, `/work-items/${item.id}/actions/complete`, {
    requestId: randomUUID(),
    revision: item.revision,
  });
  expect(ended.ok(), await ended.text()).toBeTruthy();
  await openItems(page, room.id);
  await work(page).getByText(original, { exact: true }).first().click();
  await detail(page).getByRole('button', { name: 'New related work…' }).click();
  const nextGoal = 'Confirm next Saturday’s shift times';
  await detail(page).getByLabel('New goal', { exact: true }).fill(nextGoal);
  const response = page.waitForResponse(
    (res) =>
      res.request().method() === 'POST' &&
      res.url().endsWith(`/rooms/${room.id}/work-items`),
  );
  await detail(page).getByRole('button', { name: 'Save related work' }).click();
  const newWork = (await (await response).json()).item as WorkItem;
  expect(newWork.relatedWorkId).toBe(item.id);
  expect(newWork.usage.tasks).toBe(0);
  await expect(
    detail(page).getByRole('heading', { name: nextGoal }),
  ).toBeVisible();
  await detail(page)
    .getByRole('button', { name: 'Open original work' })
    .click();
  await expect(
    detail(page).getByRole('heading', { name: original }),
  ).toBeVisible();
  await expect(
    detail(page).getByText('Completed', { exact: true }),
  ).toBeVisible();
});
