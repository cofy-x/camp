import { randomUUID } from 'node:crypto';
import { expect, test as base, type Page } from '@playwright/test';
import type { Runner } from '../../apps/dashboard/src/features/runners/api';
import { remoteBrowserEnvironment } from './remote-browser-helpers';
import { mutate, openWorkAction, roomWorkPage, work } from './team-helpers';

type Remote = Awaited<ReturnType<typeof remoteBrowserEnvironment>>;
const test = base.extend<{ remote: Remote }>({
  remote: async ({ browserName }, use, info) => {
    const remote = await remoteBrowserEnvironment(info, browserName);
    try {
      await use(remote);
    } finally {
      await remote.close();
    }
  },
  baseURL: async ({ remote }, use) => use(remote.origin),
});

test.use({ trace: 'off' });

async function post(page: Page, path: string, data: unknown) {
  const response = await mutate(page, path, data);
  expect(response.ok(), path).toBe(true);
  return response.json();
}

async function setup(page: Page, remote: Remote) {
  await remote.setup(page);
  const { token } = await post(page, '/runner-enrollments', { name: 'Studio' });
  await remote.join('Studio', token);
  const runner = async () =>
    (
      (await (await page.request.get('/api/runners')).json())
        .runners as Runner[]
    )[0];
  await expect
    .poll(runner)
    .toMatchObject({ online: true, capabilities: { ready: true } });
  const { room } = await post(page, '/rooms', { name: 'Workshop' });
  const { agent } = await post(page, `/rooms/${room.id}/agents`, {
    name: 'Inventory reader',
    handle: 'reader',
    access: 'read',
    enabled: true,
    preferredRunnerId: (await runner()).id,
  });
  return { room, agent };
}

test('a bounded AI schedule needs explicit consent and recovers a lost response without duplicating the grant', async ({
  page,
  remote,
}, info) => {
  const { room, agent } = await setup(page, remote);
  const window = work(page);
  const button = (name: string) =>
    window.getByRole('button', { name, exact: true });
  const field = (name: string) => window.getByLabel(name, { exact: true });
  const goal =
    'Review badge inventory.\nRead notes.md and report any shortages. Leave the original untouched.';
  await openWorkAction(page, 'New work…');
  await window
    .getByRole('combobox', { name: 'Room', exact: true })
    .selectOption(room.id);
  await field('What needs to happen?').fill(goal);
  await button('Keep track').click();
  await button('Schedule AI…').click();
  await field('Agent').selectOption(agent.id);
  await expect(field('Repeat')).toHaveValue('daily');
  await field('Repeat').selectOption('interval');
  await field('Every (minutes)').fill('15');
  await field('Runs').fill('2');
  await field('Model requests per run').fill('96');
  await expect(button('Preview schedule')).toBeDisabled();
  await field('Model requests per run').fill('6');
  const future = await page.evaluate(() => {
    const date = new Date(Date.now() + 3600000);
    return new Date(date.getTime() - date.getTimezoneOffset() * 60000)
      .toISOString()
      .slice(0, 19);
  });
  await field('First run').fill(future);
  await window.screenshot({ path: info.outputPath('schedule-form.png') });
  await button('Preview schedule').click();
  const preview = window.getByRole('region', { name: 'Review AI schedule' });
  await expect(preview).toContainText('Leave the original untouched.');
  await expect(preview).toContainText(
    'The final successful run completes this Work.',
  );
  await expect(preview.getByText('Completion test for each run')).toHaveCount(
    0,
  );
  await expect(preview).toContainText('12 requests total');
  await expect(preview).toContainText('Read access');
  await expect(preview).toContainText('Studio');
  await window.screenshot({ path: info.outputPath('schedule-preview.png') });
  const read = async () => (await roomWorkPage(page, room.id)).items[0];
  const before = await read();
  expect(before.schedule).toBeUndefined();
  await button('Edit schedule').click();
  await expect(field('Every (minutes)')).toHaveValue('15');
  await field('Model requests per run').fill('5');
  await button('Preview schedule').click();
  await expect(preview).toContainText('10 requests total');

  let grants = 0;
  await page.route(
    `**/work-items/${before.id}/actions/schedule`,
    async (route) => {
      grants++;
      const response = await route.fetch();
      expect(response.ok()).toBe(true);
      await route.abort();
    },
  );
  await button('Authorize schedule').click();
  await button('Check status').click();
  const status = window.getByRole('region', {
    name: 'AI schedule',
    exact: true,
  });
  await expect(status).toContainText('0 of 2 started');
  await expect(status).toContainText('Next');
  await expect(status).toContainText('5 model requests per run');
  await expect(
    status.getByRole('progressbar', { name: '0 of 2 started' }),
  ).toHaveAttribute('max', '2');
  await expect(button('Delegate to AI…')).toHaveCount(0);
  expect((await read()).schedule).toMatchObject({
    runs: 2,
    requestsPerRun: 5,
    intervalMinutes: 15,
  });
  await window.screenshot({ path: info.outputPath('scheduled.png') });
  await button('Pause schedule').click();
  await expect(status).toContainText('Schedule paused');
  await button('Back to Work').click();
  await window
    .getByLabel('View', { exact: true })
    .selectOption({ label: 'Scheduled' });
  await window.locator(`[data-work-row="${before.id}"]`).click();
  await expect(status).toContainText('Schedule paused');
  await button('Resume schedule').click();
  await expect(button('Pause schedule')).toBeEnabled();
  await button('End schedule').click();
  await expect(button('Schedule AI…')).toBeEnabled();
  expect((await read()).schedule).toBeUndefined();
  await button('Activity').click();
  await expect(
    window.getByText('AI schedule authorized', { exact: true }),
  ).toHaveCount(1);
  await expect(
    window.getByText('Schedule ended', { exact: true }),
  ).toBeVisible();
  expect(grants).toBe(1);
});

test('a changed Agent blocks admission and a failed run keeps its approved scope until the owner ends the schedule', async ({
  page,
  remote,
}, info) => {
  const { room, agent } = await setup(page, remote);
  const { agent: second } = await post(page, `/rooms/${room.id}/agents`, {
    name: 'Reviewer',
    handle: 'reviewer',
    access: 'read',
    enabled: true,
    preferredRunnerId: agent.preferredRunnerId,
  });

  async function authorize(goal: string, agentId: string, runs = 2) {
    const { item } = await post(page, `/rooms/${room.id}/work-items`, {
      requestId: randomUUID(),
      goal,
    });
    const schedule = {
      agentId,
      repeat: 'daily',
      timeZone: 'UTC',
      runs,
      requestsPerRun: 4,
      resumeAt: new Date(Date.now() + 5000).toISOString(),
    };
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries({
      ...schedule,
      revision: item.revision,
    }))
      query.set(key, String(value));
    const preview = await page.request.get(
      `/api/work-items/${item.id}/schedule-preview?${query}`,
    );
    expect(preview.ok()).toBe(true);
    await post(page, `/work-items/${item.id}/actions/schedule`, {
      requestId: randomUUID(),
      revision: item.revision,
      schedule: { ...schedule, grant: (await preview.json()).grant },
    });
    return item.id;
  }

  const blocked = await authorize('Prepare an inventory note.', agent.id);
  const update = await mutate(
    page,
    `/agents/${agent.id}`,
    {
      revision: agent.revision,
      name: agent.name,
      handle: agent.handle,
      preferredRunnerId: agent.preferredRunnerId,
      enabled: true,
      access: 'read',
      instructions: 'Also check returns.',
    },
    'PATCH',
  );
  expect(update.ok()).toBe(true);
  const failed = await authorize('Review orders.\n[fixture:fail]', second.id);
  const completed = await authorize('Summarize recent returns.', agent.id, 1);
  const win = work(page);
  const button = (name: string) =>
    win.getByRole('button', { name, exact: true });
  const rows = async () => (await roomWorkPage(page, room.id)).items;
  await expect
    .poll(
      async () => (await rows()).find((row) => row.id === blocked)?.schedule,
      { timeout: 15000 },
    )
    .toMatchObject({ paused: true, started: 0 });
  await win.locator(`[data-work-row="${blocked}"]`).click();
  await expect(button('Resume schedule')).toHaveCount(0);
  await expect(button('View activity')).toBeVisible();
  await win.screenshot({ path: info.outputPath('schedule-blocked.png') });
  await button('End schedule').click();
  await expect(button('Schedule AI…')).toBeEnabled();
  await button('Back to Work').click();
  await win.locator(`[data-work-row="${failed}"]`).click();
  await expect(button('Review and continue…')).toBeVisible({ timeout: 15000 });
  await win.screenshot({ path: info.outputPath('schedule-interrupted.png') });
  await button('Review and continue…').click();
  await button('Continue…').click();
  await expect(win.getByLabel('Additional model requests')).toHaveCount(0);
  await expect(win.getByLabel('Change participants or Runners')).toHaveCount(0);
  await button('Back to Work Item').click();
  await button('End schedule').click();
  await expect(button('End schedule')).toHaveCount(0);
  await button('Review and continue…').click();
  await button('Continue…').click();
  await expect(win.getByLabel('Additional model requests')).toBeEditable();
  await expect(win.getByLabel('Change participants or Runners')).toBeEnabled();
  await button('Back to Work Item').click();
  await button('Back to Work').click();
  await win
    .getByLabel('View', { exact: true })
    .selectOption({ label: 'Completed' });
  await win.locator(`[data-work-row="${completed}"]`).click();
  await expect(win.getByText(/Schedule complete\./)).toBeVisible();
  await expect(button('Pause schedule')).toHaveCount(0);
  await win.screenshot({ path: info.outputPath('schedule-complete.png') });
  await button('Archive Work').click();
  await expect(button('Restore to Completed')).toBeEnabled();
  await button('Back to Work').click();
  const archived = win.locator(`[data-work-row="${completed}"]`);
  await expect(archived).toHaveCount(0);
  await win
    .getByLabel('View', { exact: true })
    .selectOption({ label: 'Archived' });
  await archived.click();
  await expect(win.getByText(/Schedule complete\./)).toBeVisible();
  await win.screenshot({ path: info.outputPath('schedule-archived.png') });
  await button('Restore to Completed').click();
  await expect(button('Archive Work')).toBeEnabled();
  await button('Back to Work').click();
  await expect(archived).toHaveCount(0);
  await win
    .getByLabel('View', { exact: true })
    .selectOption({ label: 'Completed' });
  await expect(archived).toBeVisible();
});

test('a revised completion test requires a fresh schedule preview', async ({
  page,
  remote,
}) => {
  const { room, agent } = await setup(page, remote);
  const { item } = await post(page, `/rooms/${room.id}/work-items`, {
    requestId: randomUUID(),
    goal: 'Check available inventory.',
    completionMode: 'automatic',
    completionCriteria: 'List all items below the minimum.',
  });
  const win = work(page);
  const click = (name: string) =>
    win.getByRole('button', { name, exact: true }).click();
  await win.locator(`[data-work-row="${item.id}"]`).click();
  await click('Schedule AI…');
  await win.getByLabel('Agent', { exact: true }).selectOption(agent.id);
  await click('Preview schedule');
  const preview = win.getByRole('region', { name: 'Review AI schedule' });
  await expect(preview).toContainText('Completion test for each run');
  await expect(preview).toContainText(item.completionCriteria);
  const updated = 'List all shortages and verify subtotals.';
  await post(page, `/work-items/${item.id}/actions/completion`, {
    requestId: randomUUID(),
    revision: item.revision,
    completionMode: 'automatic',
    completionCriteria: updated,
  });
  await expect(
    preview.getByRole('button', { name: 'Authorize schedule' }),
  ).toBeDisabled();
  await click('Edit schedule');
  await click('Preview schedule');
  await expect(preview).toContainText(updated);
  await expect(
    preview.getByRole('button', { name: 'Authorize schedule' }),
  ).toBeEnabled();
});
