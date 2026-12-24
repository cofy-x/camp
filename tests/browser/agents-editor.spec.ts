import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import type { Agent } from '../../apps/dashboard/src/features/workspace/api';
import {
  createRoom,
  mutate,
  openApp,
  openRoomMore,
  signIn,
  workspace,
} from './team-helpers';

async function createAgent(page: Page, name: string) {
  const stamp = randomUUID().slice(0, 8);
  const response = await mutate(page, '/agents', {
    name: `${name} ${stamp}`,
    handle: `editor-${stamp}`,
    access: 'read',
    enabled: true,
    instructions: 'Review the requested file.',
  });
  expect(response.ok()).toBeTruthy();
  return ((await response.json()) as { agent: Agent }).agent;
}

test('Agent editing retains the draft across selection and close, and saves against its original revision', async ({
  page,
}) => {
  await signIn(page);
  const room = await createRoom(
    page,
    `Agent editor ${randomUUID().slice(0, 8)}`,
  );
  const first = await createAgent(page, 'Draft Agent');
  const other = await createAgent(page, 'Room Agent');
  expect(
    (
      await mutate(page, `/rooms/${room.id}/members/${other.id}`, {}, 'PUT')
    ).ok(),
  ).toBeTruthy();
  await openApp(page, 'Agents');
  const app = page.locator('[data-window-id="agents:main"]');
  const chooser = app.getByLabel('Agent', { exact: true });
  const sidebar = app.getByRole('navigation', { name: 'Agents', exact: true });
  const title = app.locator('.p9-window-title');
  const editor = app.getByRole('form', { name: 'Agent settings', exact: true });
  const name = editor.getByRole('textbox', { name: 'Name', exact: true });
  const handle = editor.getByRole('textbox', { name: 'Handle', exact: true });
  const responsibilities = editor.getByRole('textbox', {
    name: 'Responsibilities',
    exact: true,
  });
  const save = editor.getByRole('button', { name: 'Save Agent', exact: true });
  const scope = 'Changes apply in every Room this Agent joins.';
  const close = app.getByRole('button', {
    name: `Close Edit ${first.name} — Agents`,
    exact: true,
  });
  const warning = editor.getByText(
    'Save or cancel your Agent edits before leaving.',
    { exact: true },
  );

  await expect(app.locator('.panel-heading')).toBeVisible();

  async function select(agent: Agent) {
    if (await chooser.isVisible()) await chooser.selectOption(agent.id);
    else
      await sidebar
        .getByRole('button', { name: new RegExp(agent.name) })
        .click();
  }

  await select(first);
  await app.getByRole('button', { name: 'Edit Agent…', exact: true }).click();
  await expect(save).toBeInViewport();
  await expect(name).toHaveValue(first.name);
  await expect(handle).toBeVisible();
  await expect(handle).toHaveValue(first.handle);
  await expect(save).toBeDisabled();
  await expect(editor.getByText(scope, { exact: true })).toHaveCount(0);
  await name.fill(`${first.name} `);
  await expect(save).toBeDisabled();
  await name.press('Enter');
  await expect(editor).toBeVisible();
  const draft =
    'Keep these local responsibilities while I check another Agent.';
  await responsibilities.fill(draft);
  await expect(save).toBeEnabled();
  await expect(save).toHaveAccessibleDescription(scope);
  await responsibilities.fill(first.instructions);
  await expect(save).toBeDisabled();
  await expect(editor.getByText(scope, { exact: true })).toHaveCount(0);
  await responsibilities.fill(draft);
  await select(other);
  await expect(warning).toBeVisible();
  await expect(responsibilities).toHaveValue(draft);
  await expect(title).toHaveText(`Edit ${first.name} — Agents`);

  await openApp(page, 'Discussion');
  await workspace(page)
    .getByLabel('Room members')
    .getByRole('button', { name: other.name + ' details', exact: true })
    .click();
  await expect(app).toHaveClass(/is-active/);
  await expect(title).toHaveText(`Edit ${first.name} — Agents`);
  await close.click();
  await expect(warning).toBeVisible();
  await expect(responsibilities).toHaveValue(draft);

  const newer = await mutate(
    page,
    `/agents/${first.id}`,
    { name: `Updated ${first.name}`, revision: first.revision },
    'PATCH',
  );
  expect(newer.ok()).toBeTruthy();
  if (await chooser.isVisible()) {
    await expect(
      chooser.locator('option', { hasText: `Updated ${first.name}` }),
    ).toHaveCount(1);
  } else {
    await expect(
      sidebar.getByRole('button', {
        name: new RegExp(`Updated ${first.name}`),
      }),
    ).toBeVisible();
  }

  let releaseSave: () => void;
  const held = new Promise<void>((resolve) => {
    releaseSave = resolve;
  });
  await page.route(`**/api/agents/${first.id}`, async (route) => {
    if (route.request().method() !== 'PATCH') return route.continue();
    await held;
    return route.continue();
  });
  const requested = page.waitForRequest(
    (request) =>
      request.url().endsWith(`/api/agents/${first.id}`) &&
      request.method() === 'PATCH',
  );
  try {
    await save.click();
    expect((await requested).postDataJSON()).toMatchObject({
      instructions: draft,
      revision: first.revision,
    });
    await expect(
      editor.getByRole('button', { name: 'Cancel', exact: true }),
    ).toBeDisabled();
    await close.click();
    await expect(
      editor.getByText('Wait for the Agent update to finish.', { exact: true }),
    ).toBeVisible();
  } finally {
    releaseSave!();
  }
  await expect(editor.getByRole('alert')).toContainText('The agent changed.');
  await expect(responsibilities).toHaveValue(draft);
  await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
  await select(other);
  await expect(title).toHaveText(`${other.name} — Agents`);
});

test('landscape Agent creation and editing keep the fields and save actions in view', async ({
  page,
}) => {
  await page.setViewportSize({ width: 768, height: 360 });
  await signIn(page);
  await openApp(page, 'Agents');
  const app = page.locator('[data-window-id="agents:main"]');
  const name = `Writer ${randomUUID().slice(0, 8)}`;
  const create = app.getByRole('button', { name: 'New Agent…' });
  const edit = app.getByRole('button', { name: 'Edit Agent…' });
  const role = app.getByRole('textbox', { name: 'Responsibilities' });
  await create.click();
  await expect(create).toBeDisabled();
  await app.getByRole('textbox', { name: 'Name', exact: true }).fill(name);
  await role.fill('Draft field guides.');
  const submit = app.getByRole('button', { name: 'Create Agent' });
  await expect(submit).toBeInViewport({ ratio: 1 });
  await submit.click();
  await expect(app.locator('.p9-window-title')).toHaveText(`${name} — Agents`);
  await edit.click();
  await role.fill('Review each guide with its owner.\n'.repeat(24));
  const save = app.getByRole('button', { name: 'Save Agent' });
  await expect(role).toBeInViewport({ ratio: 1 });
  await expect(save).toBeInViewport({ ratio: 1 });
  await app.getByRole('checkbox', { name: 'Enabled' }).scrollIntoViewIfNeeded();
  await expect(save).toBeInViewport({ ratio: 1 });
  await save.click();
  await expect(app.locator('.camp-agent-role')).toContainText(
    'Review each guide',
  );
  await expect(edit).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(edit).toBeInViewport({ ratio: 1 });
});

test('a short Agent editor scrolls its fields above the save footer', async ({
  page,
  isMobile,
}) => {
  await page.setViewportSize({ width: isMobile ? 390 : 718, height: 520 });
  await signIn(page);
  await openApp(page, 'Agents');
  const app = page.locator('[data-window-id="agents:main"]');
  await app.getByRole('button', { name: 'Edit Agent…', exact: true }).click();
  const editor = app.getByRole('form', { name: 'Agent settings', exact: true });
  const fields = editor.locator('.workspace-agent-editor-fields');
  const footer = editor.locator('footer');
  const save = footer.getByRole('button', { name: 'Save Agent', exact: true });
  await expect(save).toBeInViewport({ ratio: 1 });
  const before = (await footer.boundingBox())!;

  const enabled = editor.getByRole('checkbox', {
    name: 'Enabled',
    exact: true,
  });
  await enabled.scrollIntoViewIfNeeded();
  await enabled.focus();
  await expect(enabled).toBeInViewport({ ratio: 1 });
  await expect(enabled).toBeFocused();
  expect(await fields.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
  const fieldBounds = (await fields.boundingBox())!;
  expect(fieldBounds.y + fieldBounds.height).toBeLessThanOrEqual(before.y + 1);
  expect((await footer.boundingBox())!.y).toBeCloseTo(before.y, 0);
  await expect(save).toBeInViewport({ ratio: 1 });
  await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(editor).toHaveCount(0);
});

for (const [view, catalog] of [
  ['application', 'agents'],
  ['room', 'agents'],
  ['room', 'rooms'],
] as const)
  test(`the ${view} Agent editor retains unsaved instructions while the ${catalog} catalog is revoked`, async ({
    page,
  }, info) => {
    await signIn(page);
    const room = await createRoom(
      page,
      `Denied agents ${randomUUID().slice(0, 8)}`,
    );
    const agent = await createAgent(page, 'Selected Agent');
    let win = workspace(page);
    if (view === 'room') {
      await openRoomMore(page, 'Agents…');
      const row = win.getByRole('listitem').filter({ hasText: agent.name });
      await row.getByRole('button', { name: 'Edit', exact: true }).click();
    } else {
      await openApp(page, 'Agents');
      win = page.locator('[data-window-id="agents:main"]');
      await expect(win.locator('.panel-heading')).toBeVisible();
      const chooser = win.getByLabel('Agent', { exact: true });
      if (await chooser.isVisible()) await chooser.selectOption(agent.id);
      else
        await win
          .getByRole('navigation', { name: 'Agents', exact: true })
          .getByRole('button', { name: new RegExp(agent.name) })
          .click();
      await win
        .getByRole('button', { name: 'Edit Agent…', exact: true })
        .click();
    }
    const instructions = win.getByRole('textbox', {
      name: 'Responsibilities',
      exact: true,
    });
    await expect(instructions).toHaveValue('Review the requested file.');
    const draft = 'An unsubmitted change to the Agent responsibilities.';
    await instructions.fill(draft);
    if (catalog === 'rooms') {
      const access = win.getByRole('combobox', { name: 'File access' });
      await access.scrollIntoViewIfNeeded();
      await access.click();
      await expect(page.getByRole('listbox')).toBeVisible();
    }
    const routePattern = `**/api/${catalog}`;
    const error = `The ${catalog} catalog is unavailable.`;
    await page.route(routePattern, (route) =>
      route.fulfill({
        status: 403,
        json: { error },
      }),
    );
    await page.evaluate(() =>
      document.dispatchEvent(new Event('visibilitychange')),
    );
    const alert = win.getByRole('alert').filter({ hasText: error });
    await expect(alert).toBeVisible();
    await win.screenshot({ path: info.outputPath('denied-agent-editor.png') });
    await expect(instructions).toHaveCount(0);
    if (view === 'application')
      await expect(win.locator('.p9-window-title')).toHaveText('Agents');
    if (catalog === 'rooms') {
      await expect(page.getByRole('listbox')).toHaveCount(0);
      await expect(win.locator('.workspace-agent-editor')).toHaveCount(0);
      await expect(win.locator('.p9-window-title')).toHaveText('Discussion');
      await win
        .getByRole('button', { name: 'Close Discussion', exact: true })
        .click();
      await expect(alert).toBeVisible();
    }
    await page.unroute(routePattern);
    await alert.getByRole('button', { name: /Retry/ }).click();
    await expect(instructions).toHaveValue(draft);
    await expect(page.getByRole('listbox')).toHaveCount(0);
    if (catalog === 'rooms') {
      await page.route(routePattern, async (route) => {
        const response = await route.fetch();
        const result = await response.json();
        await route.fulfill({
          response,
          json: {
            rooms: result.rooms.filter(
              (entry: { id: string }) => entry.id !== room.id,
            ),
          },
        });
      });
      await page.evaluate(() =>
        document.dispatchEvent(new Event('visibilitychange')),
      );
      await expect(instructions).toHaveCount(0);
      await expect(win.locator('.p9-window-title')).not.toContainText(
        room.name,
      );
      await expect(
        win.getByRole('form', { name: 'Room composer', exact: true }),
      ).toBeVisible();
    }
  });
