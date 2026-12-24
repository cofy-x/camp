import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import {
  createRoom,
  mutate,
  openApp,
  openWorkAction,
  signIn,
  work,
  workspace,
} from './team-helpers';
import { watchPageErrors } from './page-errors';

test('Work records a goal in the visible Room and preserves the date across a collapsed draft', async ({
  page,
}) => {
  await signIn(page);
  const room = await createRoom(
    page,
    `Personal capture ${randomUUID().slice(0, 8)}`,
  );
  await openApp(page, 'Work');
  const win = work(page);
  await win
    .getByRole('combobox', { name: 'Room', exact: true })
    .selectOption(room.id);
  const capture = win.getByRole('form', { name: 'New work', exact: true });
  const goal = capture.getByLabel('What needs to happen?', { exact: true });
  const delegate = capture.getByRole('checkbox', { name: 'Delegate to AI' });
  await expect(goal).toBeEditable();
  await expect(delegate).toHaveCount(0);
  const title = 'Follow up on the draft next week';
  await goal.fill(title);
  await expect(delegate).not.toBeChecked();
  await capture.getByText('Details', { exact: true }).click();
  await capture.getByLabel('Due date', { exact: true }).fill('2030-09-10');
  await capture.getByRole('button', { name: 'Collapse', exact: true }).click();
  await expect(delegate).toHaveCount(0);
  await expect(goal).toHaveValue(title);
  await goal.focus();
  await expect(
    capture.getByText('Due 2030-09-10', { exact: true }),
  ).toBeVisible();
  await expect(
    capture.getByRole('button', { name: 'Start work', exact: true }),
  ).toHaveCount(0);
  const saving = page.waitForRequest(
    (request) =>
      request.method() === 'POST' &&
      request.url().endsWith(`/rooms/${room.id}/work-items`),
  );
  await capture
    .getByRole('button', { name: 'Keep track', exact: true })
    .click();
  expect((await saving).postDataJSON()).toMatchObject({
    goal: title,
    start: false,
    dueAt: '2030-09-10',
  });
  const detail = win.getByRole('region', {
    name: 'Work item detail',
    exact: true,
  });
  await expect(
    detail.getByRole('heading', { name: title, exact: true }),
  ).toBeVisible();
  await expect(
    detail.getByText('Due 2030-09-10', { exact: true }),
  ).toBeVisible();
  await expect(
    detail.getByText('Start work unavailable.', { exact: true }),
  ).toHaveCount(0);
  await detail.getByRole('button', { name: 'Mark done…', exact: true }).click();
  await expect(
    detail.getByRole('form', { name: 'Next step' }),
  ).not.toContainText('delivery');
});

test('global creation preserves the goal and isolates Room settings without replacing scoped drafts', async ({
  page,
  browserName,
}) => {
  const errors = watchPageErrors(page, browserName);
  await signIn(page);
  // Do not visit this Room first: its accepted context must not already be in
  // the shared read cache when the settings response is held below.
  const createdRoom = await mutate(page, '/rooms', {
    name: `Goal first ${randomUUID().slice(0, 8)}`,
  });
  expect(createdRoom.ok()).toBe(true);
  const { room: first } = await createdRoom.json();
  const second = await createRoom(
    page,
    `Goal second ${randomUUID().slice(0, 8)}`,
  );
  const scopedKey = `work-item-create:${first.id}:manual`;
  const scoped = { goal: 'Keep this separate Room draft.' };
  expect(
    (
      await mutate(
        page,
        '/me/drafts/conversation',
        {
          key: scopedKey,
          revision: 0,
          value: scoped,
        },
        'PUT',
      )
    ).ok(),
  ).toBe(true);
  const globalKey = 'work-item-create::manual';
  const draftUrl = `/api/me/drafts/conversation?key=${encodeURIComponent(globalKey)}`;
  const scopedUrl = `/api/me/drafts/conversation?key=${encodeURIComponent(scopedKey)}`;
  await openApp(page, 'Work');
  await openWorkAction(page, 'New work…');
  const room = work(page).getByRole('combobox', { name: 'Room', exact: true });
  const goal = work(page).getByLabel('What needs to happen?', { exact: true });
  const request = 'Prepare the customer release brief.';
  await expect(room.locator('option:checked')).toHaveText('general');
  await expect(goal).toBeEditable();
  await goal.fill(request);
  await expect(
    work(page).getByRole('button', { name: 'Start work', exact: true }),
  ).toHaveCount(0);
  await expect(
    work(page).getByRole('button', { name: 'Keep track', exact: true }),
  ).toBeEnabled();
  await expect(work(page).locator('.work-grant')).toHaveCount(0);
  await expect
    .poll(
      async () =>
        (await (await page.request.get(draftUrl)).json()).draft.value?.goal,
    )
    .toBe(request);

  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(`**/api/rooms/${first.id}/members`, async (route) => {
    await held;
    await route.continue();
  });
  try {
    await room.selectOption(first.id);
    await expect(goal).toHaveValue(request);
    await expect(
      work(page).getByRole('button', { name: 'Keep track', exact: true }),
    ).toBeEnabled();
    await goal.fill(`${request} Include the checklist.`);
    await expect(goal).toBeFocused();
    const delegate = work(page).getByRole('checkbox', {
      name: 'Delegate to AI',
    });
    await delegate.check();
    await expect(
      work(page).getByRole('button', { name: 'Start work', exact: true }),
    ).toBeDisabled();
    await goal.focus();
    release();
    await expect(work(page).locator('.work-grant')).toContainText(
      'Team-visible draft',
    );
    await expect(goal).toBeFocused();
    const allowance = work(page).getByText('Allowance', { exact: true });
    await allowance.click();
    const requests = work(page).getByLabel('Model requests', { exact: true });
    await requests.fill('7');
    await expect(work(page).locator('.work-grant-limits')).toContainText(
      '7 model requests',
    );
    await allowance.click();
    await expect(requests).toBeHidden();
    await expect(
      work(page)
        .locator('summary')
        .filter({ hasText: 'Allowance' })
        .getByText(/7 requests/),
    ).toBeVisible();
    await room.selectOption(second.id);
    await expect(goal).toHaveValue(`${request} Include the checklist.`);
    await expect(delegate).not.toBeChecked();
    await expect(requests).toHaveCount(0);
    await room.selectOption(first.id);
    await expect(requests).toHaveValue('7');
    expect(
      (await (await page.request.get(scopedUrl)).json()).draft.value,
    ).toEqual(scoped);
    await work(page)
      .getByRole('button', { name: 'Back to Work', exact: true })
      .click();
    await openWorkAction(page, 'New work…');
    await expect(goal).toHaveValue(`${request} Include the checklist.`);
    await expect(room.locator('option:checked')).toHaveText('general');
    await room.selectOption(first.id);
    await expect(
      work(page).getByRole('button', { name: 'Keep track', exact: true }),
    ).toBeEnabled();
    await work(page)
      .getByRole('button', { name: 'Keep track', exact: true })
      .click();
    const detail = work(page).getByRole('region', {
      name: 'Work item detail',
      exact: true,
    });
    await expect(detail.getByRole('heading', { name: request })).toBeVisible();
    await detail.getByText('Full goal', { exact: true }).click();
    await expect(
      detail.getByText(`${request} Include the checklist.`, { exact: true }),
    ).toBeVisible();
    expect(
      (await (await page.request.get(draftUrl)).json()).draft.value,
    ).toBeNull();
    expect(
      (await (await page.request.get(scopedUrl)).json()).draft.value,
    ).toEqual(scoped);
    const { items } = await (
      await page.request.get(`/api/rooms/${first.id}/work-items`)
    ).json();
    expect(items).toHaveLength(1);
    expect(items[0].budget.maxModelRequests).toBe(7);
    const { item: recorded } = await (
      await page.request.get(`/api/work-items/${items[0].id}`)
    ).json();
    expect(recorded.tasks).toHaveLength(0);
    expect(errors.errors).toEqual([]);
  } finally {
    release();
  }
});

test('a long matter goal keeps the current question reachable and retains full-text reading across views', async ({
  page,
  browserName,
}) => {
  const errors = watchPageErrors(page, browserName);
  await signIn(page);
  const room = await createRoom(
    page,
    `Readable goal ${randomUUID().slice(0, 8)}`,
  );
  const goal = [
    'Prepare the customer release brief.',
    '',
    '# Release checklist',
    '',
    'Owner: Operations',
    'Next action: Verify the saved document.',
    '',
    'Use the existing requirements and confirm the launch date. '.repeat(15),
  ].join('\n');
  const created = await mutate(page, `/rooms/${room.id}/work-items`, {
    requestId: randomUUID(),
    goal,
  });
  expect(created.ok()).toBe(true);
  const { item } = await created.json();
  const question = 'Should we propose Tuesday or Thursday?';
  expect(
    (
      await mutate(page, `/work-items/${item.id}/actions/request_judgment`, {
        requestId: randomUUID(),
        revision: item.revision,
        comment: 'The release date needs confirmation.',
        question,
      })
    ).ok(),
  ).toBe(true);
  await openApp(page, 'Work');
  await work(page)
    .getByRole('combobox', { name: 'Room', exact: true })
    .selectOption(room.id);
  await work(page)
    .getByRole('button', {
      name: new RegExp('^Prepare the customer release brief'),
    })
    .click();
  const detail = work(page).getByRole('region', {
    name: 'Work item detail',
    exact: true,
  });
  await expect(
    detail.getByRole('heading', {
      name: 'Prepare the customer release brief.',
      exact: true,
    }),
  ).toBeVisible();
  const original = detail.locator('details.goal-disclosure');
  const toggle = original.locator('summary');
  const checklist = original.getByRole('heading', {
    name: 'Release checklist',
    exact: true,
  });
  await expect(toggle).toHaveText('Full goal');
  await expect(original).not.toHaveAttribute('open');
  await expect(checklist).toHaveCount(0);
  await expect(
    detail.getByRole('heading', { name: question, exact: true }),
  ).toBeInViewport();
  await toggle.press('Enter');
  await expect(original).toHaveAttribute('open', '');
  await expect(checklist).toBeVisible();
  expect(
    await original
      .locator('p')
      .filter({ hasText: 'Owner: Operations' })
      .innerText(),
  ).toBe('Owner: Operations\nNext action: Verify the saved document.');
  await detail.getByRole('button', { name: 'Activity', exact: true }).click();
  const back = detail.getByRole('button', {
    name: 'Back to item',
    exact: true,
  });
  await expect(back).toBeFocused();
  await expect(original).toBeHidden();
  await back.click();
  await expect(original).toHaveAttribute('open', '');
  await expect(checklist).toBeVisible();
  await toggle.press('Space');
  await expect(original).not.toHaveAttribute('open');
  await expect(toggle).toBeFocused();
  await expect(
    detail.getByRole('heading', { name: question, exact: true }),
  ).toBeInViewport();
  expect(errors.errors).toEqual([]);
});

test('message overflow is keyboard accessible and opening it preserves the composer', async ({
  page,
  browserName,
}) => {
  const errors = watchPageErrors(page, browserName);
  await signIn(page);
  const room = await createRoom(
    page,
    `Message actions ${randomUUID().slice(0, 8)}`,
  );
  const posted = await mutate(page, `/rooms/${room.id}/messages`, {
    requestId: randomUUID(),
    content: 'Prepare the release checklist.',
    postOnly: true,
  });
  expect(posted.ok()).toBe(true);
  const { message } = await posted.json();
  const row = workspace(page).locator(`[data-message-id="${message.id}"]`);
  await expect(
    row.getByRole('button', { name: 'Reply in thread', exact: true }),
  ).toBeVisible();
  await expect(
    row.getByRole('button', { name: 'Ask agent…', exact: true }),
  ).toHaveCount(0);
  const input = workspace(page).getByLabel(`Message ${room.name}`, {
    exact: true,
  });
  await input.fill('Keep this unfinished reply.');
  const more = row.getByRole('button', {
    name: 'More message actions',
    exact: true,
  });
  await more.focus();
  await more.press('ArrowDown');
  for (const name of ['Ask agent…', 'Follow up…', 'Remember this…'])
    await expect(
      page.getByRole('menuitem', { name, exact: true }),
    ).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(more).toBeFocused();
  await expect(input).toHaveValue('Keep this unfinished reply.');
  expect(errors.errors).toEqual([]);
});
