import { sessionOwner } from './session-owner';
import { createHmac, randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import type {
  AutomationActivityItem,
  SourceEventPage,
  SourceEvent,
} from '../../apps/dashboard/src/features/source-events/api';
import type {
  AutomationPolicy,
  Delivery,
  Subscription,
  Evaluation,
} from '../../apps/dashboard/src/features/automation/api';
import {
  openRoomMore,
  openApp,
  createRoom,
  mutate,
  post,
  signIn,
  work,
  workspace,
} from './team-helpers';
import { watchPageErrors } from './page-errors';

const panel = (page: Page) =>
  workspace(page).getByRole('region', { name: 'Room management', exact: true });

async function openActivity(page: Page) {
  await openRoomMore(page, 'Activity…');
  await expect(
    panel(page).getByRole('tab', { name: 'Activity', exact: true }),
  ).toHaveAttribute('aria-selected', 'true');
  await expect(
    panel(page).getByLabel('Activity source', { exact: true }),
  ).toBeVisible();
}

async function openAutomation(page: Page) {
  await openAutomationForRecovery(page);
  await expect(
    panel(page).getByRole('button', { name: 'Save Policy', exact: true }),
  ).toBeEnabled();
}

test('Room Activity keeps routine discussion compact and opens the original from the keyboard', async ({
  page,
}) => {
  await signIn(page);
  const room = await createRoom(
    page,
    `Compact Activity ${randomUUID().slice(0, 8)}`,
  );
  const message = 'Please review the launch checklist by Friday.';
  await post(page, room.name, message);
  await openActivity(page);
  const events = panel(page).getByRole('region', { name: 'Automation events' });
  const row = events.getByRole('listitem').filter({ hasText: message });
  await expect(row).toBeVisible();
  await expect(row.getByText('Context recorded', { exact: true })).toHaveCount(
    0,
  );
  await expect(row.getByText('Room discussion', { exact: true })).toBeVisible();
  await expect(row.locator('time')).toHaveAttribute(
    'datetime',
    /^\d{4}-\d{2}-\d{2}T/,
  );
  const details = row.locator('summary').first();
  await details.press('Enter');
  await expect(row.locator('pre').filter({ hasText: message })).toBeVisible();
  await expect(row.getByText('Event data', { exact: true })).toBeVisible();
  await details.press('Enter');
  await expect(row.getByText('Event data', { exact: true })).toBeHidden();
  await expect(details).toBeFocused();
});

test('Activity shows the replaced follow-up and retains its proposal @work-loop', async ({
  page,
}) => {
  await signIn(page);
  const room = await createRoom(
    page,
    `Follow-up history ${randomUUID().slice(0, 8)}`,
  );
  const retained: SourceEvent = {
    id: 'fixture-replaced-timer',
    seq: 1,
    roomId: room.id,
    sourceId: 'timer',
    threadKey: 'workitem:fixture-work',
    workItemId: 'fixture-work',
    kind: 'timer.fired',
    actorId: 'timer',
    actorLogin: '',
    actorKind: 'system',
    content: 'The original scheduled follow-up is due.',
    occurredAt: '2026-11-03T02:00:00Z',
    status: 'context',
    reason: 'follow_up_replaced',
    evaluationId: 'fixture-old-evaluation',
    assessmentOutcome: 'execute',
  };
  await page.route(`**/api/rooms/${room.id}/automation-events?*`, (route) =>
    route.fulfill({
      json: {
        items: [retained],
        through: 1,
        nextBefore: null,
        nextAfter: null,
        hasMore: false,
      } satisfies SourceEventPage,
    }),
  );
  await page.route(
    '**/api/automation-evaluations/fixture-old-evaluation',
    (route) =>
      route.fulfill({
        json: {
          id: retained.evaluationId,
          status: 'superseded',
          policy: { mode: 'auto', revision: 1 },
          events: [retained],
          tasks: [],
          assessment: {
            outcome: 'execute',
            reason: 'The earlier follow-up was due.',
          },
          createdAt: retained.occurredAt,
        },
      }),
  );
  await openActivity(page);
  const followUp = panel(page)
    .getByRole('region', { name: 'Automation events' })
    .getByRole('listitem')
    .filter({ hasText: 'Follow-up replaced' });
  await followUp.getByText('Details', { exact: true }).click();
  await followUp.getByText('Assessment decision', { exact: true }).click();
  await expect(
    followUp.getByText('A newer follow-up replaced this assessment.'),
  ).toBeVisible();
  await expect(
    followUp.getByText('The earlier follow-up was due.'),
  ).toBeVisible();
  await expect(
    followUp.getByText('Collaboration started.', { exact: true }),
  ).toHaveCount(0);
});

test('GitHub Activity opens its Work directly @work-loop', async ({
  page,
  browserName,
}) => {
  const errors = watchPageErrors(page, browserName);
  await signIn(page);
  const room = await createRoom(page, `Issue flow ${randomUUID().slice(0, 8)}`);
  const goal = 'Open the top note search result with Enter';
  const response = await mutate(page, `/rooms/${room.id}/work-items`, {
    requestId: randomUUID(),
    goal,
  });
  expect(response.ok()).toBe(true);
  const { item } = await response.json();
  let taskReads = 0;
  await page.route('**/api/tasks/fixture-issue-execution?*', (route) => {
    taskReads++;
    return route.abort();
  });
  const accepted: AutomationActivityItem = {
    seq: 1,
    id: 'github:fixture-issue-event',
    roomId: room.id,
    sourceId: 'fixture-github',
    threadKey: '123:7',
    kind: 'issues.opened',
    actorId: '7',
    actorLogin: 'example-maintainer',
    actorKind: 'human',
    externalEventId: 'fixture-issue-event',
    repository: 'example/notes',
    number: 7,
    content: 'The real event content is available in Details.',
    preview: goal,
    occurredAt: '2026-11-03T02:00:00Z',
    status: 'accepted',
    taskId: 'fixture-issue-execution',
    relatedWorkItemId: item.id,
  };
  await page.route(`**/api/rooms/${room.id}/automation-events?*`, (route) =>
    route.fulfill({
      json: {
        items: [
          {
            ...accepted,
            seq: 2,
            id: 'github:fixture-pr-event',
            threadKey: '123:8',
            kind: 'pull_request.opened',
            externalEventId: 'fixture-pr-event',
            number: 8,
            status: 'ignored',
            reason: 'own_output',
            taskId: undefined,
            relatedWorkItemId: undefined,
          },
          accepted,
        ],
        through: 2,
        nextBefore: null,
        nextAfter: null,
        hasMore: false,
      } satisfies SourceEventPage,
    }),
  );

  await openActivity(page);
  const events = panel(page).getByRole('region', { name: 'Automation events' });
  await expect(events.getByText('Work started', { exact: true })).toBeVisible();
  await expect(
    events.getByRole('button', { name: 'Open Collaboration' }),
  ).toHaveCount(0);
  const issue = events
    .getByRole('listitem')
    .filter({ hasText: 'Work started' });
  await issue.getByText('Details', { exact: true }).click();
  await expect(issue.getByText('Event data', { exact: true })).toBeVisible();
  await expect(
    issue.getByRole('button', { name: 'Track Work Item…' }),
  ).toHaveCount(0);
  const echo = events
    .getByRole('listitem')
    .filter({ hasText: 'Camp pull request' });
  await expect(echo).toBeVisible();
  await echo.getByText('Details', { exact: true }).click();
  await expect(
    echo.getByRole('button', { name: /Track Work Item|Review GitHub Event/ }),
  ).toHaveCount(0);
  await issue
    .getByRole('button', { name: 'Open Work', exact: true })
    .press('Enter');
  await expect(work(page).getByRole('heading', { name: goal })).toBeVisible();
  expect(taskReads).toBe(0);
  expect(errors.errors).toEqual([]);
});

test('policy drafts survive navigation and uncertain saves recover the committed receipt', async ({
  page,
  browserName,
}) => {
  const errors = watchPageErrors(page, browserName);
  await signIn(page);
  const room = await createRoom(
    page,
    `Automation recovery ${randomUUID().slice(0, 8)}`,
  );
  await openAutomation(page);
  await expect(
    panel(page).getByRole('region', { name: 'Feishu sources', exact: true }),
  ).toHaveCount(0);
  await expect(
    panel(page).getByRole('radio', { name: 'Off', exact: true }),
  ).toBeChecked();
  const rules =
    'Only prepare a concise proposal when a teammate asks. 保留草稿。';
  await panel(page).getByLabel('Rules', { exact: true }).fill(rules);
  await panel(page)
    .getByRole('radio', { name: 'Observe', exact: true })
    .check();
  await panel(page).getByRole('tab', { name: 'Activity', exact: true }).click();
  await expect(panel(page).getByLabel('Rules', { exact: true })).toBeHidden();
  await panel(page)
    .getByRole('tab', { name: 'Sources & rules', exact: true })
    .click();
  await expect(panel(page).getByLabel('Rules', { exact: true })).toHaveValue(
    rules,
  );
  await expect(
    panel(page).getByRole('radio', { name: 'Observe', exact: true }),
  ).toBeChecked();
  await panel(page).getByRole('radio', { name: 'Off', exact: true }).check();
  await panel(page)
    .getByRole('button', { name: 'Back to Discussion', exact: true })
    .click();
  await expect(panel(page)).toHaveCount(0);
  await openAutomation(page);
  await expect(panel(page).getByLabel('Rules', { exact: true })).toHaveValue(
    rules,
  );
  let submissions = 0;
  await page.route(
    `**/api/rooms/${room.id}/automation-policies/room`,
    async (route) => {
      if (route.request().method() !== 'PUT') return route.fallback();
      submissions++;
      const response = await route.fetch();
      expect(response.ok()).toBe(true);
      return route.abort('failed');
    },
  );
  await panel(page)
    .getByRole('button', { name: 'Save Policy', exact: true })
    .click();
  await expect(
    panel(page).getByRole('button', { name: 'Check Saved Operation' }),
  ).toBeVisible();
  await expect(panel(page).getByLabel('Rules', { exact: true })).toBeDisabled();
  await panel(page).getByRole('button', { name: 'Refresh Policies' }).click();
  await expect(
    panel(page).getByRole('heading', { name: 'Review policy changes' }),
  ).toHaveCount(0);
  await expect(
    panel(page).getByRole('button', { name: 'Save Policy', exact: true }),
  ).toHaveCount(0);
  await panel(page).getByRole('tab', { name: 'Activity', exact: true }).click();
  await expect(
    panel(page).getByLabel('Activity source', { exact: true }),
  ).toBeVisible();
  await panel(page)
    .getByRole('tab', { name: 'Sources & rules', exact: true })
    .click();
  await expect(
    panel(page).getByRole('button', { name: 'Check Saved Operation' }),
  ).toBeVisible();
  await expect(panel(page).getByLabel('Rules', { exact: true })).toBeDisabled();
  expect(submissions).toBe(1);
  await errors.reload();
  await openApp(page, 'Discussion');
  await openAutomationForRecovery(page);
  await panel(page)
    .getByRole('button', { name: 'Check Saved Operation' })
    .click();
  await expect(
    panel(page).getByRole('button', { name: 'Check Saved Operation' }),
  ).toHaveCount(0);
  await expect(panel(page).getByLabel('Rules', { exact: true })).toHaveValue(
    rules,
  );
  expect(submissions).toBe(1);
  const saved = (await (
    await page.request.get(`/api/rooms/${room.id}/automation-policies`)
  ).json()) as { policies: AutomationPolicy[] };
  expect(saved.policies).toHaveLength(1);
  expect(saved.policies[0]).toMatchObject({
    enabled: false,
    mode: 'observe',
    revision: 1,
    rules,
  });
  expect(
    (
      await (
        await page.request.get(`/api/rooms/${room.id}/tasks?view=summary`)
      ).json()
    ).tasks,
  ).toEqual([]);
  expect(errors.errors).toEqual([]);
});

test('the latest Discussion navigation wins while Automation saves a private draft', async ({
  page,
  browserName,
}) => {
  const errors = watchPageErrors(page, browserName);
  await signIn(page);
  const room = await createRoom(
    page,
    `Automation navigation ${randomUUID().slice(0, 8)}`,
  );
  const obsoleteTaskId = `obsolete-navigation-task-${randomUUID()}`;
  let taskReads = 0;
  await page.route(`**/api/tasks/${obsoleteTaskId}?*`, (route) => {
    taskReads++;
    return route.fulfill({
      status: 404,
      json: { error: 'No task was opened.' },
    });
  });
  await page.route(`**/api/rooms/${room.id}/automation-events?*`, (route) => {
    const event: SourceEvent = {
      seq: 1,
      id: 'fixture-navigation-event',
      roomId: room.id,
      sourceId: 'room',
      threadKey: `${room.id}:room`,
      kind: 'room.message',
      actorId: 'fixture-member',
      actorLogin: 'A teammate',
      actorKind: 'user',
      content: 'Context for the earlier collaboration.',
      occurredAt: '2026-11-03T02:00:00Z',
      status: 'context',
      taskId: obsoleteTaskId,
    };
    return route.fulfill({
      json: { items: [event], through: 1, nextBefore: null, hasMore: false },
    });
  });
  await openAutomation(page);
  let release = () => {};
  let saving = false;
  let held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const draftKey = `automation-policy-edit:${room.id}:room`;
  await page.route('**/api/me/drafts/conversation', async (route) => {
    if (
      route.request().method() !== 'PUT' ||
      (route.request().postDataJSON() as { key: string }).key !== draftKey
    )
      return route.fallback();
    saving = true;
    await held;
    await route.continue();
  });

  async function finishSaving() {
    const saved = page.waitForResponse(
      (response) =>
        response.request().method() === 'PUT' &&
        response.url().endsWith('/api/me/drafts/conversation') &&
        (response.request().postDataJSON() as { key: string }).key === draftKey,
    );
    release();
    await (await saved).finished();
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
  }

  try {
    const rules = panel(page).getByLabel('Rules', { exact: true });
    const draft = 'Preserve this private draft while navigation is pending.';
    await rules.fill(draft);
    await panel(page)
      .getByRole('button', { name: 'Back to Discussion' })
      .click();
    await expect.poll(() => saving).toBe(true);
    await openRoomMore(page, 'Sources & rules…');
    await finishSaving();
    await expect(panel(page)).toBeVisible();
    await expect(
      panel(page).getByRole('tab', { name: 'Sources & rules', exact: true }),
    ).toHaveAttribute('aria-selected', 'true');
    await expect(rules).toHaveValue(draft);

    saving = false;
    held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await rules.fill(`${draft} Keep the second change too.`);
    await panel(page)
      .getByRole('tab', { name: 'Activity', exact: true })
      .click();
    const events = panel(page).getByRole('region', {
      name: 'Automation events',
    });
    await events.getByText('Details', { exact: true }).click();
    await events.getByRole('button', { name: 'Open work' }).click();

    await expect.poll(() => saving).toBe(true);
    await openRoomMore(page, 'Activity…');
    await finishSaving();
    await expect(panel(page)).toBeVisible();
    await expect(
      panel(page).getByRole('tab', { name: 'Activity', exact: true }),
    ).toHaveAttribute('aria-selected', 'true');
    expect(taskReads).toBe(0);
    await panel(page)
      .getByRole('tab', { name: 'Sources & rules', exact: true })
      .click();
    await expect(rules).toHaveValue(`${draft} Keep the second change too.`);
    expect(errors.errors).toEqual([]);
  } finally {
    release();
  }
});

async function openAutomationForRecovery(page: Page) {
  await openActivity(page);
  await panel(page)
    .getByRole('tab', { name: 'Sources & rules', exact: true })
    .click();
  await expect(
    panel(page).getByRole('form', { name: 'Automation policy' }),
  ).toBeVisible();
}

test('a late private draft conflict stays reachable in Settings and blocks leaving until resolved', async ({
  page,
  browserName,
}) => {
  const errors = watchPageErrors(page, browserName);
  await signIn(page);
  const room = await createRoom(
    page,
    `Hidden draft recovery ${randomUUID().slice(0, 8)}`,
  );
  const { user } = (await (
    await page.request.get('/api/auth/status')
  ).json()) as { user: { id: string } };
  const key = `automation-policy-edit:${room.id}:room`;
  const path = '/me/drafts/conversation';
  const draftURL = `/api${path}?key=${encodeURIComponent(key)}`;
  const localRules = 'Keep my unsaved local policy draft.';
  const remoteRules = 'The other session saved this private policy draft.';
  const base = {
    mode: 'off-observe',
    rules: '',
    actors: '',
    participantAgentIds: [],
    firstAgentId: '',
    maxTurns: 6,
    maxModelRequests: 24,
    dailyEvaluations: 20,
    dailyTasks: 5,
    itemBudget: {
      maxEvaluations: 12,
      maxTasks: 4,
      maxModelRequests: 96,
      maxActions: 16,
      maxFollowUps: 8,
    },
    allowAnswers: false,
    allowComments: false,
  };
  const makeDraft = (rules: string) => ({
    revision: 0,
    base,
    values: { ...base, rules },
  });
  const created = await mutate(
    page,
    path,
    { key, revision: 0, value: makeDraft(remoteRules) },
    'PUT',
  );
  expect(created.ok()).toBe(true);
  const { draft: remote } = (await created.json()) as {
    draft: { revision: number };
  };
  await page.evaluate(
    ({ storageKey, value }) => {
      sessionStorage.setItem(
        storageKey,
        JSON.stringify({ revision: 0, value }),
      );
    },
    {
      storageKey: `camp:private:${user.id}:conversation:${key}`,
      value: makeDraft(localRules),
    },
  );

  let releaseRestore!: () => void;
  const restored = new Promise<void>((resolve) => {
    releaseRestore = resolve;
  });
  let sawRestore!: () => void;
  const restoring = new Promise<void>((resolve) => {
    sawRestore = resolve;
  });
  let held = false;
  let privateWrites = 0;
  await page.route('**/api/me/drafts/conversation*', async (route) => {
    const request = route.request();
    if (request.method() === 'PUT') {
      if ((request.postDataJSON() as { key: string }).key === key)
        privateWrites++;
      return route.fallback();
    }
    if (new URL(request.url()).searchParams.get('key') !== key || held)
      return route.fallback();
    held = true;
    sawRestore();
    await restored;
    return route.continue();
  });
  await openActivity(page);
  await panel(page)
    .getByRole('tab', { name: 'Sources & rules', exact: true })
    .click();
  await restoring;
  await expect(panel(page).getByLabel('Rules', { exact: true })).toBeDisabled();
  await panel(page).getByRole('tab', { name: 'Activity', exact: true }).click();
  await expect(
    panel(page).getByRole('tab', { name: 'Activity', exact: true }),
  ).toHaveAttribute('aria-selected', 'true');
  releaseRestore();
  const comparison = panel(page).locator('.camp-draft-comparison');
  await expect(comparison).toHaveCount(1);
  await expect(comparison).toBeHidden();
  await expect(panel(page).getByLabel('Rules', { exact: true })).toHaveValue(
    localRules,
  );
  expect(privateWrites).toBe(0);

  // A blocked writer must still fence leaving Automation. Mounted tabs must
  // remain reachable so the user can resolve the hidden conflict instead.
  await panel(page)
    .getByRole('button', { name: 'Back to Discussion', exact: true })
    .click();
  await expect(panel(page)).toBeVisible();
  await expect(
    panel(page).getByRole('tab', { name: 'Activity', exact: true }),
  ).toHaveAttribute('aria-selected', 'true');
  await panel(page)
    .getByRole('tab', { name: 'Sources & rules', exact: true })
    .click();
  await expect(
    panel(page).getByRole('tab', { name: 'Sources & rules', exact: true }),
  ).toHaveAttribute('aria-selected', 'true');
  await expect(comparison).toBeVisible();
  await expect(comparison.locator('pre')).toContainText(remoteRules);
  await expect(comparison.locator('pre')).toContainText(
    'Actions per work item: 16',
  );
  await expect(comparison.locator('pre')).not.toContainText('GitHub');
  await expect(panel(page).getByRole('alert')).toContainText(
    'This private draft changed in another session.',
  );
  await expect(panel(page).getByLabel('Rules', { exact: true })).toBeDisabled();
  expect(
    (await (await page.request.get(draftURL)).json()).draft.value.values.rules,
  ).toBe(remoteRules);
  await comparison
    .getByRole('button', { name: 'Save My Draft', exact: true })
    .click();
  await expect
    .poll(
      async () =>
        (await (await page.request.get(draftURL)).json()).draft.value.values
          .rules,
    )
    .toBe(localRules);
  expect(
    (await (await page.request.get(draftURL)).json()).draft.revision,
  ).toBeGreaterThan(remote.revision);
  expect(privateWrites).toBe(1);
  await expect(comparison).toHaveCount(0);
  await expect(panel(page).getByLabel('Rules', { exact: true })).toBeEnabled();
  await panel(page)
    .getByRole('button', { name: 'Back to Discussion', exact: true })
    .click();
  await expect(panel(page)).toHaveCount(0);
  await openAutomation(page);
  await expect(panel(page).getByLabel('Rules', { exact: true })).toHaveValue(
    localRules,
  );
  expect(
    (
      await (
        await page.request.get(`/api/rooms/${room.id}/automation-policies`)
      ).json()
    ).policies,
  ).toEqual([]);
  expect(
    (
      await (
        await page.request.get(`/api/rooms/${room.id}/tasks?view=summary`)
      ).json()
    ).tasks,
  ).toEqual([]);
  expect(errors.errors).toEqual([]);
});

test('policy conflicts merge unchanged limits and require a choice for each concurrent edit', async ({
  page,
  browserName,
}) => {
  const errors = watchPageErrors(page, browserName);
  await signIn(page);
  const room = await createRoom(
    page,
    `Automation conflict ${randomUUID().slice(0, 8)}`,
  );
  const path = `/rooms/${room.id}/automation-policies`;
  const current = async () =>
    (
      (await (await page.request.get('/api' + path)).json())
        .policies as AutomationPolicy[]
    )[0];
  const itemBudget = {
    maxEvaluations: 12,
    maxTasks: 4,
    maxModelRequests: 96,
    maxActions: 16,
    maxFollowUps: 8,
  };
  const base = {
    enabled: false,
    mode: 'observe',
    rules: 'Only prepare summaries.',
    allowedActorIds: [],
    participantAgentIds: [],
    firstAgentId: '',
    maxTurns: 6,
    maxModelRequests: 24,
    dailyEvaluations: 20,
    dailyTasks: 5,
    allowAnswers: false,
    allowComments: false,
    itemBudget,
  };
  const write = async (revision: number, changes: Partial<typeof base>) => {
    const result = await mutate(
      page,
      path + '/room',
      {
        ...base,
        ...changes,
        requestId: randomUUID(),
        revision,
      },
      'PUT',
    );
    expect(result.ok()).toBe(true);
  };
  await write(0, {});
  await openAutomationForRecovery(page);
  const rules = panel(page).getByLabel('Rules', { exact: true });
  const save = panel(page).getByRole('button', {
    name: 'Save Policy',
    exact: true,
  });
  await expect(rules).toHaveValue(base.rules);
  await rules.fill('My private rule.');
  await panel(page).getByText('Adjust allowance', { exact: true }).click();
  await panel(page).getByLabel('Daily tasks', { exact: true }).fill('7');
  await panel(page).getByLabel('Actions', { exact: true }).fill('6');
  await panel(page).getByRole('button', { name: 'Back to Discussion' }).click();
  await expect(panel(page)).toHaveCount(0);
  await openAutomationForRecovery(page);
  await expect(rules).toHaveValue('My private rule.');
  const newer = {
    rules: 'Rules saved in another session.',
    dailyTasks: 3,
    dailyEvaluations: 9,
    itemBudget: { ...itemBudget, maxActions: 1, maxFollowUps: 0 },
  };
  await write(1, newer);
  await panel(page).getByRole('button', { name: 'Refresh Policies' }).click();
  const review = panel(page).getByRole('region', {
    name: 'Review policy changes',
  });
  await expect(review).toBeVisible();
  await expect(review).not.toContainText('GitHub');
  await expect(review).toContainText('Only prepare summaries.');
  await expect(review).toContainText('My private rule.');
  await expect(review).toContainText(newer.rules);
  const field = (name: string) =>
    review.getByRole('group', { name, exact: true });
  const choose = (name: string, side: string) =>
    field(name).getByRole('radio', { name: side }).check();
  const apply = panel(page).getByRole('button', { name: 'Apply to Draft' });
  await expect(save).toHaveCount(0);
  await expect(apply).toBeDisabled();
  await expect(field('Follow-ups per work item')).toContainText('0');
  await expect(
    field('Follow-ups per work item').getByRole('radio'),
  ).toHaveCount(0);
  await choose('Rules', 'Your draft');
  await choose('Daily tasks', 'Saved policy');
  await expect(apply).toBeDisabled();
  await choose('Actions per work item', 'Saved policy');
  await expect(apply).toBeEnabled();
  await write(2, { ...newer, dailyEvaluations: 2 });
  await panel(page).getByRole('button', { name: 'Refresh Policies' }).click();
  await expect(review).toContainText('revision 1 to 3');
  await expect(apply).toBeDisabled();
  await expect(review.getByRole('radio', { checked: true })).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 712 });
  await choose('Rules', 'Your draft');
  await choose('Daily tasks', 'Saved policy');
  await choose('Actions per work item', 'Saved policy');
  await expect(apply).toBeInViewport({ ratio: 1 });
  await apply.click();
  await expect(rules).toHaveValue('My private rule.');
  await expect(panel(page).getByText(/1 action · 0 follow-ups/)).toBeVisible();
  expect((await current()).rules).toBe(newer.rules);
  await save.click();
  await expect.poll(current).toMatchObject({
    revision: 4,
    rules: 'My private rule.',
    dailyTasks: 3,
    dailyEvaluations: 2,
    itemBudget: newer.itemBudget,
  });
  expect(errors.errors).toEqual([]);
});

test('policy controls retain Off intent, first participant and folded allowance errors', async ({
  page,
  browserName,
}) => {
  const errors = watchPageErrors(page, browserName);
  await signIn(page);
  const room = await createRoom(
    page,
    `Policy controls ${randomUUID().slice(0, 8)}`,
  );
  const agents: { id: string; name: string }[] = [];
  for (const suffix of ['One', 'Two']) {
    const created = await mutate(page, `/rooms/${room.id}/agents`, {
      name: `Policy Writer ${suffix}`,
      handle: `policy-${randomUUID().slice(0, 8)}`,
      access: 'write',
      enabled: true,
    });
    expect(created.ok()).toBe(true);
    agents.push((await created.json()).agent);
  }
  // Both API writes invalidate the Room header. Open its menu once the
  // browser has observed the participants used by this policy.
  const members = workspace(page).getByLabel('Room members');
  for (const agent of agents)
    await expect(members.getByText(agent.name, { exact: true })).toBeVisible();
  const writes: Record<string, unknown>[] = [];
  await page.route(
    `**/api/rooms/${room.id}/automation-policies/room`,
    (route) => {
      if (route.request().method() === 'PUT')
        writes.push(route.request().postDataJSON() as Record<string, unknown>);
      return route.fallback();
    },
  );
  await openAutomation(page);
  await panel(page)
    .getByLabel('Rules', { exact: true })
    .fill('文'.repeat(3000));
  await expect(
    panel(page).getByText('Keep rules within 8192 UTF-8 bytes.', {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    panel(page).getByRole('button', { name: 'Save Policy', exact: true }),
  ).toBeDisabled();
  expect(writes).toEqual([]);
  const showField = panel(page).getByRole('button', {
    name: 'Show field',
    exact: true,
  });
  await showField.click();
  await expect(panel(page).getByLabel('Rules', { exact: true })).toBeFocused();
  await panel(page)
    .getByLabel('Rules', { exact: true })
    .fill('Prepare a concise proposal for an approved request.');
  const allowed = panel(page).getByRole('group', {
    name: 'Allowed members',
    exact: true,
  });
  await panel(page)
    .getByRole('radio', { name: 'Observe', exact: true })
    .check();
  await showField.click();
  await expect(allowed.getByRole('checkbox').first()).toBeFocused();
  await allowed
    .getByRole('checkbox', { name: 'Browser Owner', exact: true })
    .check();
  const participants = panel(page).getByRole('group', {
    name: 'Participants (up to 8)',
    exact: true,
  });
  await showField.click();
  await expect(participants.getByRole('checkbox').first()).toBeFocused();
  await participants
    .getByRole('checkbox', { name: agents[0].name, exact: true })
    .check();
  await expect(
    panel(page).getByLabel('First Agent', { exact: true }),
  ).toHaveCount(0);
  await participants
    .getByRole('checkbox', { name: agents[1].name, exact: true })
    .check();
  await expect(
    panel(page).getByLabel('First Agent', { exact: true }),
  ).toHaveValue(agents[0].id);
  await panel(page)
    .getByLabel('First Agent', { exact: true })
    .selectOption(agents[1].id);
  await participants
    .getByRole('checkbox', { name: agents[1].name, exact: true })
    .uncheck();
  await expect(
    panel(page).getByLabel('First Agent', { exact: true }),
  ).toHaveCount(0);
  await allowed.locator('summary').click();
  await participants.locator('summary').click();
  await panel(page)
    .getByRole('radio', { name: 'Observe', exact: true })
    .check();
  const captures = [];
  for (const [scene, viewport] of [
    ['desktop', { width: 1440, height: 900 }],
    ['narrow', { width: 390, height: 844 }],
  ] as const) {
    await page.setViewportSize(viewport);
    const sheet = panel(page).locator('.automation-settings-scroll');
    await sheet.evaluate((element) => {
      element.scrollTop = 0;
    });
    await expect(
      panel(page).getByRole('button', { name: 'Save Policy', exact: true }),
    ).toBeInViewport({ ratio: 1 });
    expect(
      await sheet.evaluate(
        (element) => element.scrollWidth <= element.clientWidth + 1,
      ),
    ).toBe(true);
    const path = `test-results/automation-${test.info().project.name}-settings-configured-${scene}.png`;
    await workspace(page).screenshot({ path });
    expect(
      await panel(page).evaluate(
        (element) => element.scrollWidth <= element.clientWidth + 1,
      ),
    ).toBe(true);
    captures.push({
      scene,
      path,
      url: page.url(),
      viewport: page.viewportSize(),
      windowBounds: await workspace(page).boundingBox(),
    });
  }
  await writeFile(
    `test-results/automation-${test.info().project.name}-configured-captures.json`,
    JSON.stringify({ synthetic: true, unsaved: true, captures }, null, 2) +
      '\n',
    { mode: 0o600 },
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  await panel(page).getByRole('radio', { name: 'Auto', exact: true }).check();
  await panel(page).getByRole('radio', { name: 'Off', exact: true }).check();
  await panel(page).getByText('Adjust allowance', { exact: true }).click();
  await panel(page).getByLabel('Daily assessments', { exact: true }).fill('0');
  await panel(page).getByLabel('Daily tasks', { exact: true }).fill('0');
  await panel(page).getByText('Adjust allowance', { exact: true }).click();
  expect(writes).toEqual([]);
  await panel(page)
    .getByRole('button', { name: 'Save Policy', exact: true })
    .click();
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0]).toMatchObject({
    enabled: false,
    mode: 'auto',
    firstAgentId: agents[0].id,
    participantAgentIds: [agents[0].id],
    dailyEvaluations: 0,
    dailyTasks: 0,
  });
  await expect(
    panel(page).getByText('Unsaved policy', { exact: true }),
  ).toHaveCount(0);
  await panel(page)
    .getByRole('radio', { name: 'Observe', exact: true })
    .check();
  await expect(
    panel(page).getByText('Use 1–1000 assessments per day.', { exact: true }),
  ).toBeVisible();
  await expect(
    panel(page).getByLabel('Daily assessments', { exact: true }),
  ).toBeHidden();
  await expect(panel(page).getByRole('alert')).toBeInViewport({ ratio: 1 });
  await expect(
    panel(page).getByRole('button', { name: 'Save Policy', exact: true }),
  ).toBeDisabled();
  await page.setViewportSize({ width: 390, height: 712 });
  await expect(showField).toBeInViewport({ ratio: 1 });
  await showField.click();
  const daily = panel(page).getByLabel('Daily assessments', { exact: true });
  await expect(daily).toBeFocused();
  await expect(daily).toBeInViewport({ ratio: 1 });
  await daily.fill('2');
  await panel(page).getByLabel('Daily tasks', { exact: true }).fill('3');
  const actions = panel(page).getByLabel('Actions', { exact: true });
  await actions.fill('0');
  await panel(page).getByText('Adjust allowance', { exact: true }).click();
  await expect(actions).toBeHidden();
  await expect(showField).toBeInViewport({ ratio: 1 });
  await showField.press('Enter');
  await expect(actions).toBeFocused();
  await expect(actions).toBeInViewport({ ratio: 1 });
  await expect(panel(page).getByRole('alert')).toBeInViewport({ ratio: 1 });
  expect(writes).toHaveLength(1);
  expect(
    (
      await (
        await page.request.get(`/api/rooms/${room.id}/tasks?view=summary`)
      ).json()
    ).tasks,
  ).toEqual([]);
  expect(errors.errors).toEqual([]);
});

test('recent activity pins older pages, escapes original text and fits narrow windows', async ({
  page,
  browserName,
}) => {
  const errors = watchPageErrors(page, browserName);
  await signIn(page);
  const room = await createRoom(
    page,
    `Automation history ${randomUUID().slice(0, 8)}`,
  );
  const requests: URL[] = [];
  const untrusted =
    '<script>window.sourceExecuted = true</script>\nKeep all original context.';
  let newest = 40;
  let decisionReads = 0;
  await page.route(
    '**/api/automation-evaluations/fixture-evaluation',
    (route) => {
      decisionReads++;
      const evaluation: Evaluation = {
        id: 'fixture-evaluation',
        status: 'observed',
        policy: {
          id: 'fixture-policy',
          roomId: room.id,
          sourceId: 'room',
          revision: 3,
          ownerUserId: 'member-7',
          enabled: true,
          mode: 'observe',
          rules: 'Prepare a concise reviewable proposal for a clear request.',
          allowedActorIds: ['external-7'],
          participantAgentIds: ['agent-7'],
          firstAgentId: 'agent-7',
          maxTurns: 6,
          maxModelRequests: 24,
          dailyEvaluations: 20,
          dailyTasks: 5,
          allowAnswers: false,
          allowComments: false,
          credentialConfigured: false,
          startAfter: 0,
        },
        events: [],
        tasks: [],
        totalTasks: 0,
        tasksOmitted: false,
        modelRevision: 'fixture-model',
        assessment: {
          outcome: 'execute',
          goal: 'Prepare a reviewable proposal.',
          reason: 'The message asks for a proposal covered by the rule.',
        },
        createdAt: '2026-11-03T02:00:00Z',
      };
      return route.fulfill({ json: evaluation });
    },
  );
  const event = (seq: number, values: Partial<SourceEvent>): SourceEvent => ({
    seq,
    id: `fixture-event-${seq}`,
    roomId: room.id,
    sourceId: 'room',
    threadKey: `${room.id}:room`,
    kind: 'room.message',
    actorId: 'external-7',
    actorLogin: 'A teammate',
    actorKind: 'human',
    content: 'A synthetic discussion event.',
    occurredAt: '2026-11-03T02:00:00Z',
    status: 'ignored',
    ...values,
  });
  let olderRequests = 0;
  let olderAvailable = false;
  await page.route(`**/api/rooms/${room.id}/automation-events?*`, (route) => {
    const url = new URL(route.request().url());
    requests.push(url);
    expect(url.searchParams.get('direction')).toBe('desc');
    const older = url.searchParams.has('before');
    if (older) {
      olderRequests++;
      expect(url.searchParams.get('before')).toBe('38');
      expect(url.searchParams.get('through')).toBe('40');
    }
    if (older && !olderAvailable)
      return route.fulfill({
        status: 503,
        json: {
          error: 'Earlier events are temporarily unavailable.',
          code: 'unavailable',
        },
      });
    const through = Number(url.searchParams.get('through') ?? newest);
    const response: SourceEventPage = {
      items: older
        ? [event(20, { preview: 'An earlier discussion.', content: untrusted })]
        : [
            ...(through > 40
              ? [event(41, { preview: 'A newly arrived request.' })]
              : []),
            event(40, {
              sourceId: 'fixture-github',
              externalEventId: 'fixture-original-event',
              repository: 'camp-example/acceptance',
              number: 42,
              kind: 'issues.opened',
              actorLogin: 'github-teammate',
              preview: 'Prepare the onboarding proposal.',
              status: 'needs_attention',
              assessmentReason: 'Review the source rule before continuing.',
            }),
            event(39, {
              preview: 'Can you prepare a concise proposal?',
              content: untrusted,
              status: 'observed',
              assessmentOutcome: 'execute',
              assessmentReason: 'The request is covered by the saved rule.',
              evaluationId: 'fixture-evaluation',
            }),
            event(38, {
              sourceId: 'task',
              kind: 'task.cancel',
              preview: 'Cancelled the earlier draft.',
              status: 'stopped',
              content: '',
            }),
          ],
      through,
      nextAfter: null,
      nextBefore: older ? null : 38,
      hasMore: !older,
    };
    return route.fulfill({ json: response });
  });
  await openActivity(page);
  await expect(
    workspace(page).getByRole('button', { name: 'GitHub', exact: true }),
  ).toHaveCount(0);
  await expect(
    panel(page).getByRole('form', { name: 'Automation policy' }),
  ).toHaveCount(0);
  const events = panel(page).getByRole('region', { name: 'Automation events' });
  const titles = events.locator('.automation-event-title');
  await expect(titles).toHaveText([
    'Prepare the onboarding proposal.',
    'Can you prepare a concise proposal?',
    'Cancelled the earlier draft.',
  ]);
  await expect(
    events.getByText('Would start a collaboration', { exact: true }),
  ).toBeVisible();
  await expect(
    events.getByText('Collaboration stopped', { exact: true }),
  ).toBeVisible();
  expect(decisionReads).toBe(0);
  const proposal = events
    .locator('li')
    .filter({ hasText: 'Can you prepare a concise proposal?' });
  await proposal.getByText('Details', { exact: true }).click();
  await expect(proposal.locator('pre')).toHaveText(untrusted);
  expect(await page.evaluate(() => 'sourceExecuted' in window)).toBe(false);
  await proposal.getByText('Assessment decision', { exact: true }).click();
  await expect(
    proposal.getByText('Prepare a reviewable proposal.', { exact: true }),
  ).toBeVisible();
  expect(decisionReads).toBeGreaterThanOrEqual(1);
  await proposal.getByText('Details', { exact: true }).click();

  newest = 41;
  await events.getByRole('button', { name: 'Older Events' }).click();
  await expect(events.getByRole('alert')).toContainText(
    'Earlier events are temporarily unavailable.',
  );
  await expect(titles).toHaveCount(0);
  expect(requests.at(-1)?.searchParams.get('before')).toBe('38');
  expect(requests.at(-1)?.searchParams.get('through')).toBe('40');
  await events.getByRole('button', { name: 'Newer Events' }).click();
  await expect(titles).toHaveCount(3);
  expect(requests.at(-1)?.searchParams.get('through')).toBe('40');
  await expect(
    events.getByText('A newly arrived request.', { exact: true }),
  ).toHaveCount(0);
  await events.getByRole('button', { name: 'Older Events' }).click();
  await expect(events.getByRole('alert')).toContainText(
    'Earlier events are temporarily unavailable.',
  );
  olderAvailable = true;
  await events
    .getByRole('button', { name: 'Retry Events', exact: true })
    .click();
  await expect(titles).toHaveText('An earlier discussion.');
  await expect(events.getByRole('alert')).toHaveCount(0);
  expect(olderRequests).toBeGreaterThanOrEqual(2);
  expect(requests.at(-1)?.searchParams.get('before')).toBe('38');
  expect(requests.at(-1)?.searchParams.get('through')).toBe('40');
  await events.getByRole('button', { name: 'Newer Events' }).click();
  await expect(titles).toHaveCount(3);
  expect(requests.at(-1)?.searchParams.get('through')).toBe('40');
  await expect(
    events.getByText('A newly arrived request.', { exact: true }),
  ).toHaveCount(0);
  await events.getByRole('button', { name: 'Refresh Events' }).click();
  await expect(titles).toHaveCount(4);
  await expect(titles.first()).toHaveText('A newly arrived request.');
  await expect(
    events.getByRole('button', { name: 'Newer Events' }),
  ).toHaveCount(0);

  const captures: Record<string, unknown>[] = [];

  async function capture(scene: string) {
    await panel(page).evaluate((element) => {
      element.scrollTop = 0;
    });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
    expect(
      await panel(page).evaluate(
        (element) => element.scrollWidth <= element.clientWidth + 1,
      ),
    ).toBe(true);
    const path = `test-results/automation-${test.info().project.name}-${scene}.png`;
    await workspace(page).screenshot({ path });
    captures.push({
      scene,
      path,
      url: page.url(),
      viewport: page.viewportSize(),
      windowBounds: await workspace(page).boundingBox(),
    });
  }

  await page.setViewportSize({ width: 1440, height: 900 });
  await capture('activity-desktop');
  await page.setViewportSize({ width: 390, height: 844 });
  await capture('activity-narrow');
  await panel(page)
    .getByRole('tab', { name: 'Sources & rules', exact: true })
    .click();
  await expect(
    panel(page).getByRole('radio', { name: 'Off', exact: true }),
  ).toBeChecked();
  await panel(page)
    .getByLabel('Rules', { exact: true })
    .fill('Prepare a concise proposal when an approved teammate requests one.');
  await capture('settings-narrow');
  await page.setViewportSize({ width: 1440, height: 900 });
  await capture('settings-desktop');
  await writeFile(
    `test-results/automation-${test.info().project.name}-captures.json`,
    JSON.stringify({ synthetic: true, captures }, null, 2) + '\n',
    { mode: 0o600 },
  );
  expect(errors.errors).toEqual([]);
});

test('activity source filters reach storage and new events do not shift older pages', async ({
  page,
  browserName,
}) => {
  const errors = watchPageErrors(page, browserName);
  await signIn(page);
  const room = await createRoom(
    page,
    `Activity filtering ${randomUUID().slice(0, 8)}`,
  );
  const secret = 'private-synthetic-activity-filter-secret';
  const created = await mutate(page, `/rooms/${room.id}/github-sources`, {
    requestId: randomUUID(),
    repository: 'camp-example/activity-filter',
    secret,
  });
  expect(created.ok()).toBe(true);
  const { source } = (await created.json()) as { source: { id: string } };
  for (let index = 1; index <= 21; index++) {
    const posted = await mutate(page, `/rooms/${room.id}/messages`, {
      requestId: randomUUID(),
      content: `Discussion ${String(index).padStart(2, '0')}`,
      postOnly: true,
    });
    expect(posted.ok()).toBe(true);
  }
  const original = JSON.stringify({
    action: 'opened',
    repository: { id: 124, full_name: 'camp-example/activity-filter' },
    sender: { id: 7, login: 'github-teammate', type: 'User' },
    issue: {
      id: 991,
      number: 42,
      title: 'Newest GitHub observation',
      body: 'Read without starting work.',
    },
  });
  const ingress = await fetch(
    new URL(`/api/hooks/github/${source.id}`, page.url()),
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-GitHub-Event': 'issues',
        'X-GitHub-Delivery': randomUUID(),
        'X-Hub-Signature-256': `sha256=${createHmac('sha256', secret).update(original).digest('hex')}`,
      },
      body: original,
    },
  );
  expect(ingress.ok).toBe(true);
  await openActivity(page);
  const events = panel(page).getByRole('region', { name: 'Automation events' });
  const titles = events.locator('.automation-event-title');
  await expect(titles).toHaveCount(20);
  await expect(titles.first()).toContainText('Newest GitHub observation');
  await panel(page)
    .getByLabel('Activity source', { exact: true })
    .selectOption('room');
  await expect(titles).toHaveCount(20);
  await expect(titles.first()).toHaveText('Discussion 21');
  await expect(titles.last()).toHaveText('Discussion 02');
  await events.getByRole('button', { name: 'Older Events' }).click();
  await expect(titles).toHaveText('Discussion 01');
  const later = await mutate(page, `/rooms/${room.id}/messages`, {
    requestId: randomUUID(),
    content: 'Discussion after snapshot',
    postOnly: true,
  });
  expect(later.ok()).toBe(true);
  await expect(titles).toHaveText('Discussion 01');
  await events.getByRole('button', { name: 'Newer Events' }).click();
  await expect(titles.first()).toHaveText('Discussion 21');
  await expect(titles).toHaveCount(20);
  await events.getByRole('button', { name: 'Refresh Events' }).click();
  await expect(titles.first()).toHaveText('Discussion after snapshot');
  await expect(
    events.getByRole('button', { name: 'Newer Events' }),
  ).toHaveCount(0);
  await panel(page)
    .getByLabel('Activity source', { exact: true })
    .selectOption('task');
  await expect(
    events.getByText('No activity yet.', { exact: true }),
  ).toBeVisible();
  await panel(page)
    .getByLabel('Activity source', { exact: true })
    .selectOption(source.id);
  await expect(titles).toHaveCount(1);
  await expect(titles.first()).toContainText('Newest GitHub observation');
  await events.getByText('Details', { exact: true }).click();
  await events
    .getByRole('button', { name: 'Review GitHub Event', exact: true })
    .click();
  const inbox = panel(page).getByRole('region', {
    name: 'GitHub events',
    exact: true,
  });
  await expect(
    inbox.getByRole('heading', {
      name: 'Newest GitHub observation',
      exact: true,
    }),
  ).toBeVisible();
  await inbox
    .getByRole('button', { name: 'Back to Events', exact: true })
    .click();
  await inbox
    .getByRole('button', { name: 'Back to Activity', exact: true })
    .click();
  await expect(
    panel(page).getByLabel('Activity source', { exact: true }),
  ).toHaveValue(source.id);
  await expect(titles).toHaveCount(1);
  await panel(page)
    .getByLabel('Activity source', { exact: true })
    .selectOption('');
  await expect(titles.first()).toHaveText('Discussion after snapshot');
  expect(
    (
      await (
        await page.request.get(`/api/rooms/${room.id}/tasks?view=summary`)
      ).json()
    ).tasks,
  ).toEqual([]);
  expect(errors.errors).toEqual([]);
});

test('comment credential recovery keeps the synthetic token out of browser storage', async ({
  page,
  browserName,
}) => {
  const errors = watchPageErrors(page, browserName);
  await signIn(page);
  const room = await createRoom(
    page,
    `Comment credential ${randomUUID().slice(0, 8)}`,
  );
  const created = await mutate(page, `/rooms/${room.id}/github-sources`, {
    requestId: randomUUID(),
    repository: 'camp-example/automation',
    secret: 'private-synthetic-browser-webhook-secret',
  });
  expect(created.ok()).toBe(true);
  const { source } = (await created.json()) as { source: { id: string } };
  const configured = await mutate(
    page,
    `/rooms/${room.id}/automation-policies/${source.id}`,
    {
      requestId: randomUUID(),
      revision: 0,
      enabled: false,
      mode: 'observe',
      rules: '',
      allowedActorIds: [],
      participantAgentIds: [],
      firstAgentId: '',
      maxTurns: 6,
      maxModelRequests: 24,
      dailyEvaluations: 20,
      dailyTasks: 5,
      allowAnswers: false,
      allowComments: false,
    },
    'PUT',
  );
  expect(configured.ok()).toBe(true);
  await openAutomation(page);
  await panel(page)
    .getByLabel('Event source', { exact: true })
    .selectOption(source.id);
  await panel(page)
    .getByText('Comment credential · Not configured', { exact: true })
    .click();
  let submissions = 0;
  await page.route(
    `**/api/github-sources/${source.id}/comment-credential`,
    async (route) => {
      submissions++;
      const response = await route.fetch();
      expect(response.ok()).toBe(true);
      return route.abort('failed');
    },
  );
  // This keyless Server stores only a synthetic credential under a disabled
  // policy. No GitHub request or real credential is used by this scenario.
  const token = 'camp-synthetic-browser-comment-token-only';
  await panel(page).getByLabel('GitHub account ID', { exact: true }).fill('7');
  await panel(page)
    .getByLabel('GitHub comment token', { exact: true })
    .fill(token);
  await panel(page)
    .getByLabel('Event source', { exact: true })
    .selectOption('room');
  await expect(
    panel(page).getByLabel('Event source', { exact: true }),
  ).toHaveValue(source.id);
  await expect(
    panel(page).getByText(
      'Save or clear these credential edits before leaving.',
    ),
  ).toBeVisible();
  await panel(page).getByRole('tab', { name: 'Activity', exact: true }).click();
  await panel(page).getByRole('button', { name: 'Back to Discussion' }).click();
  await expect(
    panel(page).getByRole('tab', { name: 'Sources & rules', exact: true }),
  ).toHaveAttribute('aria-selected', 'true');
  await expect(
    panel(page).getByLabel('GitHub comment token', { exact: true }),
  ).toHaveValue(token);
  expect(submissions).toBe(0);
  await panel(page)
    .getByRole('button', { name: 'Clear Credential Edits', exact: true })
    .click();
  await expect(
    panel(page).getByLabel('GitHub comment token', { exact: true }),
  ).toHaveValue('');
  await panel(page)
    .getByLabel('Event source', { exact: true })
    .selectOption('room');
  await expect(
    panel(page).getByLabel('Event source', { exact: true }),
  ).toHaveValue('room');
  await panel(page)
    .getByLabel('Event source', { exact: true })
    .selectOption(source.id);
  await panel(page)
    .getByText('Comment credential · Not configured', { exact: true })
    .click();
  await panel(page).getByLabel('GitHub account ID', { exact: true }).fill('7');
  await panel(page)
    .getByLabel('GitHub comment token', { exact: true })
    .fill(token);
  await panel(page)
    .getByRole('button', { name: 'Save Comment Credential' })
    .click();
  await expect(
    panel(page).getByRole('button', { name: 'Check Saved Operation' }),
  ).toBeVisible();
  expect(
    await page.evaluate(() =>
      JSON.stringify({
        local: { ...localStorage },
        session: { ...sessionStorage },
      }),
    ),
  ).not.toContain(token);
  await errors.reload();
  await openApp(page, 'Discussion');
  await openAutomationForRecovery(page);
  await panel(page)
    .getByLabel('Event source', { exact: true })
    .selectOption(source.id);
  await panel(page)
    .getByText('Comment credential · Configured', { exact: true })
    .click();
  await expect(
    panel(page).getByLabel('GitHub comment token', { exact: true }),
  ).toHaveValue('');
  await panel(page)
    .getByRole('button', { name: 'Check Saved Operation' })
    .click();
  await expect(
    panel(page).getByRole('button', { name: 'Check Saved Operation' }),
  ).toHaveCount(0);
  expect(submissions).toBe(1);
  expect(errors.errors).toEqual([]);
});

test('following an event and recovering an unknown comment retain their explicit targets', async ({
  page,
  browserName,
}) => {
  const errors = watchPageErrors(page, browserName);
  await signIn(page);
  const room = await createRoom(
    page,
    `Follow and reconcile ${randomUUID().slice(0, 8)}`,
  );
  const { user } = (await (
    await page.request.get('/api/auth/status')
  ).json()) as { user: { id: string } };
  const task = await sessionOwner(page, {
    id: `fixture-task-${randomUUID()}`,
    roomId: room.id,
    resourceId: room.resourceId,
    requestedByUserId: user.id,
    threadRootId: '',
    originMessageId: '',
    goal: 'Keep the proposal current.',
    status: 'running',
    revision: 1,
    participants: [],
    currentAgentId: '',
    activeRunId: '',
    baseSharedCommit: '',
    checkpointCommit: '',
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
    createdAt: '2026-11-03T02:00:00Z',
    updatedAt: '2026-11-03T02:00:00Z',
  });
  const event = {
    seq: 1,
    id: 'fixture-room-event',
    roomId: room.id,
    sourceId: 'room',
    threadKey: `${room.id}:room`,
    kind: 'room.message',
    actorId: user.id,
    actorLogin: 'Browser Owner',
    actorKind: 'user',
    content: 'A separate discussion for this proposal.',
    occurredAt: '2026-11-03T02:00:00Z',
    status: 'context',
    taskId: task.id,
  };
  let subscriptions: Subscription[] = [];
  let subscriptionWrites = 0;
  let delivery: Delivery = {
    id: `fixture-delivery-${randomUUID()}`,
    taskId: task.id,
    sourceId: 'fixture-github',
    policyId: 'fixture-policy',
    revision: 1,
    repository: 'camp-example/automation',
    repositoryId: 7,
    number: 42,
    body: 'The proposal is ready for your review.',
    marker: 'fixture-marker',
    status: 'unknown',
    reason: 'The response was lost.',
    createdAt: '2026-11-03T02:00:00Z',
  };
  let reconciliations = 0;
  let resends = 0;
  let recoveryId = '';
  let commentsAvailable = false;
  const withdrawn: Delivery = {
    ...delivery,
    id: `${delivery.id}-withdrawn`,
    status: 'withdrawn',
    reason: 'No further comment was sent.',
  };
  let failed: Delivery = {
    ...delivery,
    id: `${delivery.id}-failed`,
    status: 'failed',
    reason: 'Repair comment permissions before retrying.',
  };
  let repairedRetries = 0;
  let withdrawnUnknown: Delivery = {
    ...withdrawn,
    id: `${delivery.id}-withdrawn-unknown`,
    number: 43,
    withdrawn: true,
    attempts: [
      {
        revision: 1,
        actorId: 7,
        startedAt: '2026-11-03T02:00:00Z',
        outcome: 'unknown',
      },
      {
        revision: 3,
        actorId: 8,
        startedAt: '2026-11-03T02:02:00Z',
        outcome: 'sent',
      },
      { actorId: 7, outcome: 'unknown' },
    ],
    receiptScanLimited: true,
    receipts: [
      {
        commentId: 101,
        actorId: 7,
        url: 'https://github.com/camp-example/automation/issues/43#issuecomment-101',
      },
      {
        commentId: 102,
        actorId: 8,
        url: 'https://github.com/camp-example/automation/issues/43#issuecomment-102',
      },
    ],
  };
  let withdrawnChecks = 0;
  const withdrawnLegacy: Delivery = {
    ...withdrawn,
    id: `${delivery.id}-withdrawn-legacy`,
    number: 44,
    status: 'unknown',
    withdrawn: true,
  };
  // Browser-only task/outbox fixtures. Storage and channel tests establish
  // actual admission, target validation and external delivery behavior.
  await page.route('**/api/work-items?view=followable&*', (route) => {
    const query = new URL(route.request().url()).searchParams;
    expect(query.get('roomId')).toBe(room.id);
    expect(query.get('scope')).toBe('team');
    const more = !query.get('cursor');
    return route.fulfill({
      json: {
        items: more
          ? [
              {
                id: 'other',
                goal: 'An earlier draft',
                activeTaskId: 'other-session',
              },
            ]
          : [{ id: task.workItemId, goal: task.goal, activeTaskId: task.id }],
        nextCursor: more ? 'next-page' : '',
        hasMore: more,
      },
    });
  });
  await page.route(`**/api/tasks/${task.id}?*`, (route) =>
    route.fulfill({ json: { task } }),
  );
  await page.route(`**/api/rooms/${room.id}/automation-events?*`, (route) =>
    route.fulfill({
      json: { items: [event], through: 1, nextAfter: null, hasMore: false },
    }),
  );
  await page.route(`**/api/tasks/${task.id}/subscriptions`, (route) => {
    if (route.request().method() === 'GET')
      return route.fulfill({ json: { subscriptions } });
    subscriptionWrites++;
    const input = route.request().postDataJSON() as Record<string, unknown>;
    expect(input).toMatchObject({
      sourceId: 'room',
      threadKey: event.threadKey,
      enabled: true,
      revision: 0,
    });
    const subscription: Subscription = {
      id: 'fixture-subscription',
      taskId: task.id,
      sourceId: 'room',
      threadKey: event.threadKey,
      enabled: true,
      revision: 1,
    };
    subscriptions = [subscription];
    return route.fulfill({ json: { subscription } });
  });
  await page.route(`**/api/tasks/${task.id}/deliveries?*`, (route) =>
    commentsAvailable
      ? route.fulfill({
          json: {
            deliveries: [
              delivery,
              withdrawn,
              failed,
              withdrawnUnknown,
              withdrawnLegacy,
            ],
            nextCursor: '',
          },
        })
      : route.fulfill({
          status: 503,
          json: {
            error: 'Comments are temporarily unavailable.',
            code: 'unavailable',
          },
        }),
  );
  await page.route(
    `**/api/automation-deliveries/${withdrawnUnknown.id}/*`,
    (route) => {
      expect(route.request().url()).toMatch(/\/reconcile$/);
      withdrawnChecks++;
      withdrawnUnknown = {
        ...withdrawnUnknown,
        revision: withdrawnUnknown.revision + 1,
        status: 'sending',
      };
      return route.fulfill({ json: { delivery: withdrawnUnknown } });
    },
  );
  await page.route(
    `**/api/automation-deliveries/${failed.id}/resend`,
    (route) => {
      repairedRetries++;
      failed = { ...failed, revision: 2, status: 'pending', reason: '' };
      return route.fulfill({ json: { delivery: failed } });
    },
  );
  await page.route(
    `**/api/automation-deliveries/${delivery.id}/*`,
    async (route) => {
      const input = route.request().postDataJSON() as {
        requestId: string;
        revision: number;
      };
      if (route.request().url().endsWith('/reconcile')) {
        reconciliations++;
        recoveryId = input.requestId;
        delivery = {
          ...delivery,
          revision: 2,
          reason: 'The comment was not found; delivery remains unknown.',
        };
        return route.abort('failed');
      }
      resends++;
      delivery = { ...delivery, revision: 3, status: 'pending', reason: '' };
      return route.fulfill({ json: { delivery } });
    },
  );
  await page.route('**/api/automation-requests/*', (route) => {
    expect(route.request().url()).toContain(recoveryId);
    return route.fulfill({ json: { kind: 'delivery', delivery } });
  });
  // These fixtures replace state already read by the Discussion. Start a fresh
  // query session after installing them instead of relying on idle polling.
  await errors.reload();
  await openApp(page, 'Discussion');
  await openActivity(page);
  const events = panel(page).getByRole('region', { name: 'Automation events' });
  await events.getByText('Details', { exact: true }).click();
  await events.getByRole('button', { name: 'Follow in active work…' }).click();
  const chooser = events.locator('.automation-follow');
  await chooser.getByRole('button', { name: 'Next', exact: true }).click();
  await chooser
    .getByLabel('Active work', { exact: true })
    .selectOption(task.id);
  await events
    .getByRole('button', { name: 'Follow Conversation', exact: true })
    .click();
  await expect(events.getByRole('status')).toHaveText(
    `Conversation followed in ${task.goal}.`,
  );
  expect(subscriptionWrites).toBe(1);
  await events.getByRole('button', { name: 'Open work' }).click();
  await work(page)
    .getByRole('button', { name: 'Review and continue…' })
    .click();
  await work(page).getByRole('tab', { name: 'Session setup' }).click();
  const comments = work(page).getByRole('region', {
    name: 'GitHub comments',
  });
  await expect(
    work(page).getByRole('checkbox', {
      name: 'Follow conversation',
      exact: true,
    }),
  ).toBeChecked();
  await expect(comments.getByRole('alert')).toContainText(
    'Comments are temporarily unavailable.',
  );
  commentsAvailable = true;
  await comments.getByRole('button', { name: 'Retry Comments' }).click();
  await expect(
    comments.getByText('Delivery not confirmed', { exact: true }),
  ).toBeVisible();
  const rows = comments.locator('.automation-deliveries > li');
  const pendingRow = rows.nth(0);
  const withdrawnRow = rows.nth(1);
  await expect(
    withdrawnRow.getByRole('button', {
      name: /Retry|Resend|Check GitHub Delivery/,
    }),
  ).toHaveCount(0);
  const legacyWithdrawal = rows.nth(4);
  await expect(
    legacyWithdrawal.getByText('An earlier send is still unconfirmed.', {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    legacyWithdrawal.getByRole('button', { name: 'Check GitHub Delivery' }),
  ).toBeEnabled();
  await expect(
    legacyWithdrawal.getByRole('button', { name: /Retry|Resend/ }),
  ).toHaveCount(0);
  const unknownWithdrawal = rows.nth(3);
  await expect(
    unknownWithdrawal.getByText('An earlier send is still unconfirmed.', {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    unknownWithdrawal.getByRole('button', { name: /Retry|Resend/ }),
  ).toHaveCount(0);
  await unknownWithdrawal
    .getByText('Delivery details', { exact: true })
    .click();
  await expect(
    unknownWithdrawal.getByText('GitHub account 7', { exact: false }).first(),
  ).toBeVisible();
  await expect(
    unknownWithdrawal.getByRole('link', { name: 'Comment 101', exact: true }),
  ).toHaveAttribute('href', withdrawnUnknown.receipts![0].url);
  await expect(
    unknownWithdrawal.getByRole('link', { name: 'Comment 102', exact: true }),
  ).toHaveAttribute('href', withdrawnUnknown.receipts![1].url);
  await expect(
    unknownWithdrawal.getByText('Delivery not confirmed', { exact: false }),
  ).toHaveCount(2);
  await expect(
    unknownWithdrawal.getByText('Time not recorded', { exact: false }),
  ).toBeVisible();
  await expect(
    unknownWithdrawal.getByText('Some matching comments may not be listed.', {
      exact: true,
    }),
  ).toBeVisible();
  await expect(unknownWithdrawal).not.toContainText('Invalid Date');
  await unknownWithdrawal
    .getByRole('button', { name: 'Check GitHub Delivery' })
    .click();
  await expect(
    unknownWithdrawal.getByText('Checking GitHub delivery', { exact: true }),
  ).toBeVisible();
  await expect(
    unknownWithdrawal.getByText('An earlier send is still unconfirmed.', {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    unknownWithdrawal.getByRole('button', {
      name: /Retry|Resend|Check GitHub Delivery/,
    }),
  ).toHaveCount(0);
  expect(withdrawnChecks).toBe(1);
  await pendingRow
    .getByRole('button', { name: 'Check GitHub Delivery' })
    .click();
  await expect(
    pendingRow.getByRole('button', { name: 'Check Saved Operation' }),
  ).toBeVisible();
  await expect(
    pendingRow.getByRole('button', { name: 'Resend Comment…' }),
  ).toBeDisabled();
  await pendingRow
    .getByRole('button', { name: 'Check Saved Operation' })
    .click();
  await expect(
    pendingRow.getByRole('button', { name: 'Check Saved Operation' }),
  ).toHaveCount(0);
  expect(reconciliations).toBe(1);
  await pendingRow.getByRole('button', { name: 'Resend Comment…' }).click();
  await expect(page.getByRole('dialog')).toContainText(
    'this can create a duplicate',
  );
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Cancel', exact: true })
    .click();
  expect(resends).toBe(0);
  await pendingRow.getByRole('button', { name: 'Resend Comment…' }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Resend Comment', exact: true })
    .click();
  await expect(
    comments.getByText('Waiting to send', { exact: true }),
  ).toBeVisible();
  expect(resends).toBe(1);
  await comments
    .getByRole('button', { name: 'Retry Comment', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(repairedRetries).toBe(1);
  expect(errors.errors).toEqual([]);
});

test('unavailable receipt storage sends nothing and rapid submission keeps one write', async ({
  page,
  browserName,
}) => {
  const errors = watchPageErrors(page, browserName);
  await signIn(page);
  const room = await createRoom(
    page,
    `Receipt storage ${randomUUID().slice(0, 8)}`,
  );
  await openAutomation(page);
  await panel(page)
    .getByLabel('Rules', { exact: true })
    .fill('Keep this draft when browser receipt storage fails.');
  let submissions = 0;
  await page.route(
    `**/api/rooms/${room.id}/automation-policies/room`,
    (route) => {
      submissions++;
      return route.fallback();
    },
  );
  await page.evaluate(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key.includes(':automation-operation:'))
        throw new DOMException(
          'Synthetic receipt storage failure',
          'QuotaExceededError',
        );
      return original.call(this, key, value);
    };
    Object.assign(window, {
      restoreAutomationReceiptStorage: () => {
        Storage.prototype.setItem = original;
      },
    });
  });
  await panel(page)
    .getByRole('button', { name: 'Save Policy', exact: true })
    .click();
  await expect(panel(page).getByRole('alert')).toContainText(
    'Camp could not retain this request',
  );
  await expect(
    panel(page).getByRole('button', { name: 'Check Saved Operation' }),
  ).toHaveCount(0);
  await expect(panel(page).getByLabel('Rules', { exact: true })).toBeEnabled();
  expect(submissions).toBe(0);
  await page.evaluate(() =>
    (
      window as unknown as { restoreAutomationReceiptStorage: () => void }
    ).restoreAutomationReceiptStorage(),
  );
  await panel(page)
    .getByRole('form', { name: 'Automation policy' })
    .evaluate((form) => {
      (form as HTMLFormElement).requestSubmit();
      (form as HTMLFormElement).requestSubmit();
    });
  await expect
    .poll(
      async () =>
        (
          await (
            await page.request.get(`/api/rooms/${room.id}/automation-policies`)
          ).json()
        ).policies.length,
    )
    .toBe(1);
  expect(submissions).toBe(1);
  expect(errors.errors).toEqual([]);
});

test('cancelling an unconfirmed operation preserves its draft and fences a late write', async ({
  page,
  browserName,
}) => {
  const errors = watchPageErrors(page, browserName);
  await signIn(page);
  const room = await createRoom(
    page,
    `Cancel unconfirmed ${randomUUID().slice(0, 8)}`,
  );
  await openAutomation(page);
  const rules = 'Preserve these edits after cancellation.';
  await panel(page).getByLabel('Rules', { exact: true }).fill(rules);
  const path = `/rooms/${room.id}/automation-policies/room`;
  let original: Record<string, unknown> = {};
  const pattern = `**/api${path}`;
  await page.route(pattern, (route) => {
    original = route.request().postDataJSON() as Record<string, unknown>;
    return route.abort('failed');
  });
  let cancellations = 0;
  await page.route('**/api/automation-requests/*/cancel', async (route) => {
    cancellations++;
    const response = await route.fetch();
    expect(response.ok()).toBe(true);
    return route.abort('failed');
  });
  await panel(page)
    .getByRole('button', { name: 'Save Policy', exact: true })
    .click();
  await panel(page)
    .getByRole('button', { name: 'Check Saved Operation' })
    .click();
  await panel(page)
    .getByRole('button', { name: 'Cancel Unconfirmed Operation' })
    .click();
  await panel(page)
    .getByRole('button', { name: 'Check Saved Operation' })
    .click();
  await expect(
    panel(page).getByText('Operation cancelled.', { exact: true }),
  ).toBeVisible();
  await expect(panel(page).getByLabel('Rules', { exact: true })).toHaveValue(
    rules,
  );
  await expect(
    panel(page).getByRole('button', { name: 'Save Policy', exact: true }),
  ).toBeEnabled();
  expect(cancellations).toBe(1);
  const late = await mutate(page, path, original, 'PUT');
  expect(late.status()).toBe(409);
  expect((await late.json()).code).toBe('request_cancelled');
  expect(
    (
      await (
        await page.request.get(`/api/rooms/${room.id}/automation-policies`)
      ).json()
    ).policies,
  ).toEqual([]);
  await page.unroute(pattern);
  await panel(page)
    .getByRole('button', { name: 'Save Policy', exact: true })
    .click();
  await expect
    .poll(
      async () =>
        (
          await (
            await page.request.get(`/api/rooms/${room.id}/automation-policies`)
          ).json()
        ).policies[0]?.rules,
    )
    .toBe(rules);
  expect(errors.errors).toEqual([]);
});

test('credential edits retain their policy baseline across Room catalog denial until the newer policy is reviewed', async ({
  page,
  browserName,
}) => {
  const errors = watchPageErrors(page, browserName);
  await signIn(page);
  const room = await createRoom(
    page,
    `Credential baseline ${randomUUID().slice(0, 8)}`,
  );
  const created = await mutate(page, `/rooms/${room.id}/github-sources`, {
    requestId: randomUUID(),
    repository: 'camp-example/credential-review',
    secret: 'private-synthetic-credential-review-secret',
  });
  expect(created.ok()).toBe(true);
  const { source } = (await created.json()) as { source: { id: string } };
  const input = {
    requestId: randomUUID(),
    revision: 0,
    enabled: false,
    mode: 'observe',
    rules: 'Original saved rules.',
    allowedActorIds: [],
    participantAgentIds: [],
    firstAgentId: '',
    maxTurns: 6,
    maxModelRequests: 24,
    dailyEvaluations: 20,
    dailyTasks: 5,
    allowAnswers: false,
    allowComments: false,
  };
  expect(
    (
      await mutate(
        page,
        `/rooms/${room.id}/automation-policies/${source.id}`,
        input,
        'PUT',
      )
    ).ok(),
  ).toBe(true);
  await openAutomation(page);
  await panel(page)
    .getByLabel('Event source', { exact: true })
    .selectOption(source.id);
  await panel(page)
    .getByText('Comment credential · Not configured', { exact: true })
    .click();
  const token = 'camp-synthetic-reviewed-comment-token-only';
  let submittedRevision = 0;
  await page.route(
    `**/api/github-sources/${source.id}/comment-credential`,
    (route) => {
      submittedRevision = (
        route.request().postDataJSON() as { revision: number }
      ).revision;
      return route.fallback();
    },
  );
  await panel(page).getByLabel('GitHub account ID', { exact: true }).fill('7');
  await panel(page)
    .getByLabel('GitHub comment token', { exact: true })
    .fill(token);
  const denied = 'The Room catalog is unavailable.';
  await page.route('**/api/rooms', (route) =>
    route.fulfill({ status: 403, json: { error: denied } }),
  );
  await page.evaluate(() =>
    document.dispatchEvent(new Event('visibilitychange')),
  );
  const alert = workspace(page).getByRole('alert').filter({ hasText: denied });
  await expect(alert).toBeVisible();
  await expect(workspace(page).locator('.automation-credential')).toHaveCount(
    0,
  );
  expect(
    (
      await mutate(
        page,
        `/rooms/${room.id}/automation-policies/${source.id}`,
        {
          ...input,
          requestId: randomUUID(),
          revision: 1,
          rules: 'A newer saved policy.',
        },
        'PUT',
      )
    ).ok(),
  ).toBe(true);
  await page.unroute('**/api/rooms');
  await alert.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(
    panel(page).getByLabel('GitHub account ID', { exact: true }),
  ).toHaveValue('7');
  await panel(page).getByRole('button', { name: 'Refresh Policies' }).click();
  await expect(
    panel(page).getByText(
      'The policy changed while you edited this credential. Review the saved policy before continuing.',
    ),
  ).toBeVisible();
  await expect(
    panel(page).getByLabel('GitHub comment token', { exact: true }),
  ).toHaveValue(token);
  await expect(
    panel(page).getByRole('button', { name: 'Save Comment Credential' }),
  ).toBeDisabled();
  await panel(page).getByRole('button', { name: 'Use Current Policy' }).click();
  expect(submittedRevision).toBe(0);
  await panel(page)
    .getByRole('button', { name: 'Save Comment Credential' })
    .click();
  await expect(
    panel(page).getByLabel('GitHub comment token', { exact: true }),
  ).toHaveValue('');
  expect(submittedRevision).toBe(2);
  expect(errors.errors).toEqual([]);
});

test('refreshing Room Activity hides a frozen page when access to the latest events is denied', async ({
  page,
}, info) => {
  await signIn(page);
  const room = await createRoom(
    page,
    `Denied events ${randomUUID().slice(0, 8)}`,
  );
  const message = 'The accepted discussion event.';
  await post(page, room.name, message);
  await openActivity(page);
  const events = panel(page).getByRole('region', { name: 'Automation events' });
  const row = events.getByText(message, { exact: true });
  await expect(row).toBeVisible();
  const path = `**/api/rooms/${room.id}/automation-events?*`;
  const latest = (url: URL) => !url.searchParams.has('through');
  const seen: string[] = [];
  let denied = true;
  await page.route(path, (route) => {
    const url = new URL(route.request().url());
    seen.push(url.search);
    if (denied && latest(url))
      return route.fulfill({
        status: 403,
        json: { error: 'Activity is unavailable to this account.' },
      });
    return route.continue();
  });
  await events
    .getByRole('button', { name: 'Refresh Events', exact: true })
    .click();
  const alert = events.getByRole('alert');
  await expect(alert).toContainText('Activity is unavailable to this account.');
  await events.screenshot({
    path: info.outputPath('denied-activity-head.png'),
  });
  await expect(row).toHaveCount(0);
  denied = false;
  seen.length = 0;
  await alert
    .getByRole('button', { name: 'Retry Events', exact: true })
    .click();
  await expect(row).toBeVisible();
  await expect(alert).toHaveCount(0);
  expect(latest(new URL(seen[0], page.url()))).toBe(true);
});
