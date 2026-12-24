import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import type {
  ModelSettings,
  Readiness,
} from '../../apps/dashboard/src/features/settings/api';
import {
  createRoom,
  library,
  openApp,
  settings,
  signIn,
  work,
  workspace,
} from './team-helpers';
import { fixtureNotifications } from './fixture-notifications';
import type { User } from '../../apps/dashboard/src/team/api';

const observation: Readiness = {
  ready: true,
  checkedAt: '2026-10-27T09:00:00Z',
  components: [
    {
      id: 'model',
      label: 'Model configuration',
      status: 'ready',
      detail: 'A shared model configuration is saved.',
    },
    {
      id: 'connection',
      label: 'Provider connection',
      status: 'unknown',
      detail: 'No model response has been observed.',
    },
    {
      id: 'execution',
      label: 'Runner execution reports',
      status: 'ready',
      detail: 'The execution environment passed its local checks.',
      checkedAt: '2026-10-27T09:00:00Z',
      lastSuccessAt: '2026-10-27T09:00:00Z',
      lastSuccess: 'Sandbox startup and cleanup succeeded.',
      lastFailureAt: '2026-10-26T08:00:00Z',
      lastFailure: 'The container service was unavailable.',
    },
    {
      id: 'first-task',
      label: 'Native task',
      status: 'unknown',
      detail: 'No successful native task has been recorded.',
    },
  ],
};

function preparation(page: Page) {
  return settings(page).getByRole('region', {
    name: 'Getting Ready',
    exact: true,
  });
}

function statusRow(page: Page, label: string) {
  return preparation(page)
    .locator('.camp-preparation-status > div')
    .filter({ has: page.locator('dt').getByText(label, { exact: true }) });
}

async function selectPanel(page: Page, id: string, title: string) {
  await expect(settings(page).getByRole('main')).toBeVisible();
  const chooser = settings(page).getByLabel('Control panel', { exact: true });
  if (await chooser.isVisible()) await chooser.selectOption(id);
  else
    await settings(page)
      .getByRole('navigation', { name: 'Settings sections' })
      .getByRole('button', { name: title, exact: true })
      .click();
  await expect(settings(page).locator('.p9-window-title')).toHaveText(
    `${title} — Settings`,
  );
}

test('model details remain keyboard accessible while locked fields explain their source without exposing the key', async ({
  page,
}) => {
  await signIn(page);
  const model: ModelSettings = {
    model: 'shared-model',
    baseUrl: 'https://provider.example/v1',
    maxTokens: 4096,
    maxSteps: 8,
    timeoutSeconds: 180,
    apiKeyConfigured: true,
    revision: 'settings-preview',
    fields: {
      model: { source: 'managed', overridden: false },
      baseUrl: { source: 'environment', overridden: true },
      apiKey: { source: 'env-file', overridden: true },
      maxTokens: { source: 'managed', overridden: false },
      maxSteps: { source: 'default', overridden: false },
      timeoutSeconds: { source: 'default', overridden: false },
    },
  };
  let writes = 0;
  let failRead = true;
  await page.route('**/api/settings/models', (route) => {
    if (route.request().method() !== 'GET') writes++;
    else if (failRead)
      return route.fulfill({
        status: 503,
        json: { error: 'Model settings temporarily unavailable.' },
      });
    return route.fulfill({ json: model });
  });
  await openApp(page, 'Settings');
  await selectPanel(page, 'models', 'Models');
  const app = settings(page);
  await expect(app.getByRole('alert')).toContainText(
    'Model settings temporarily unavailable.',
  );
  failRead = false;
  await app.getByRole('button', { name: 'Retry Model Settings' }).click();
  await expect(
    app.getByRole('form', { name: 'Model settings', exact: true }),
  ).toBeVisible();
  await expect(
    app.getByRole('heading', { name: 'Model Connection', exact: true }),
  ).toHaveCount(0);
  const modelInput = app.getByLabel('Model', { exact: true });
  await expect(modelInput).toHaveValue(model.model);
  await expect(modelInput).toHaveAccessibleDescription('Team settings');
  const baseURL = app.getByLabel('API base URL', { exact: true });
  await expect(baseURL).toBeDisabled();
  await expect(baseURL).toHaveAccessibleDescription(
    'Server environment · Locked',
  );
  const key = app.getByLabel('API key', { exact: true });
  await expect(key).toBeDisabled();
  await expect(key).toHaveValue('');
  await expect(key).toHaveAttribute('type', 'password');
  await expect(key).toHaveAccessibleDescription('Server .env · Locked');
  await expect(
    app.getByRole('button', { name: 'Clear Saved Key', exact: true }),
  ).toHaveCount(0);

  const limits = app.locator('details').filter({
    has: page.locator('summary').getByText('Request limits', { exact: true }),
  });
  await expect(limits).not.toHaveAttribute('open');
  await limits.locator('summary').focus();
  await limits.locator('summary').press('Enter');
  const tokens = app.getByLabel('Output tokens / request', { exact: true });
  await expect(tokens).toHaveValue('4096');
  await expect(limits).toContainText('These limits are not a billing cap.');
  await tokens.fill('0');
  await limits.locator('summary').click();
  await app
    .getByRole('button', { name: 'Save Model Settings', exact: true })
    .click();
  await expect(limits).toHaveAttribute('open');
  await expect(tokens).toBeFocused();
  expect(writes).toBe(0);
  await tokens.fill('2048');
  await limits.locator('summary').click();

  const details = app.locator('details').filter({
    has: page.locator('summary').filter({
      hasText: /^Configuration details$/,
    }),
  });
  const summary = details.locator('summary');
  await expect(details).not.toHaveAttribute('open');
  await modelInput.fill('another-model');
  await summary.focus();
  await summary.press('Enter');
  await expect(details).toHaveAttribute('open');
  await expect(summary).toBeFocused();
  await expect(details).toContainText('Configuration priority:');
  await expect(details).toContainText(
    'queued work keeps its existing settings',
  );
  await summary.press('Space');
  await expect(details).not.toHaveAttribute('open');
  await expect(modelInput).toHaveValue('another-model');
  await expect(tokens).toHaveValue('2048');
  await expect(
    app.getByRole('button', { name: 'Save Model Settings', exact: true }),
  ).toBeEnabled();
  expect(writes).toBe(0);
});

test('clearing a saved model key preserves other unsaved settings', async ({
  page,
}) => {
  await signIn(page);
  const model: ModelSettings = {
    model: 'shared-model',
    baseUrl: 'https://provider.example/v1',
    maxTokens: 4096,
    maxSteps: 8,
    timeoutSeconds: 180,
    apiKeyConfigured: true,
    revision: 'settings-preview',
    fields: {},
  };
  const writes: unknown[] = [];
  await page.route('**/api/settings/models', (route) => {
    if (route.request().method() === 'GET')
      return route.fulfill({ json: model });
    writes.push(route.request().postDataJSON());
    return route.fulfill({ json: { ...model, apiKeyConfigured: false } });
  });
  await openApp(page, 'Settings');
  await selectPanel(page, 'models', 'Models');
  const app = settings(page);
  const name = app.getByLabel('Model', { exact: true });
  const key = app.getByLabel('API key', { exact: true });
  await name.fill('updated-model');
  await key.fill('synthetic-replacement-key');
  await app
    .getByRole('button', { name: 'Clear Saved Key', exact: true })
    .click();
  await expect(
    app.getByText('Saved key cleared.', { exact: true }),
  ).toBeVisible();
  await expect(name).toHaveValue('updated-model');
  await expect(key).toHaveValue('synthetic-replacement-key');
  await expect(
    app.getByRole('button', { name: 'Save Model Settings', exact: true }),
  ).toBeEnabled();
  expect(writes).toEqual([{ clearApiKey: true }]);
});

test('a saved model with missing audit evidence uses the confirmed revision without resubmitting', async ({
  page,
}, info) => {
  if (info.project.name === 'webkit')
    await page.setViewportSize({ width: 900, height: 480 });
  await signIn(page);
  let saved: ModelSettings = {
    model: 'initial-model',
    baseUrl: 'https://provider.example/v1',
    maxTokens: 4096,
    maxSteps: 8,
    timeoutSeconds: 180,
    apiKeyConfigured: false,
    revision: 'initial',
    fields: {},
  };
  const writes: unknown[] = [];
  const message =
    'Model settings were saved, but the audit record could not be confirmed.';
  await page.route('**/api/settings/models', (route) => {
    if (route.request().method() === 'GET') {
      if (writes.length)
        return route.fulfill({
          status: 503,
          json: { error: 'Readback unavailable.' },
        });
      return route.fulfill({ json: saved });
    }
    const input = route.request().postDataJSON();
    writes.push(input);
    saved = {
      ...saved,
      model: input.model ?? saved.model,
      apiKeyConfigured: !input.clearApiKey,
      revision: String(writes.length),
    };
    return route.fulfill({
      status: 500,
      json: { code: 'settings_audit_failed', error: message, saved },
    });
  });
  await openApp(page, 'Settings');
  await selectPanel(page, 'models', 'Models');
  const app = settings(page);
  const name = app.getByLabel('Model', { exact: true });
  const key = app.getByLabel('API key', { exact: true });
  const submit = app.getByRole('button', {
    name: 'Save Model Settings',
    exact: true,
  });
  await name.fill('updated-model');
  await key.fill('synthetic-form-key');
  await submit.click();
  await expect(app.getByRole('form').getByRole('alert')).toContainText(message);
  await app.screenshot({ path: info.outputPath('model-audit-result.png') });
  await expect(key).toHaveValue('');
  await expect(submit).toBeDisabled();
  await expect(name).toHaveValue('updated-model');

  const clear = app.getByRole('button', {
    name: 'Clear Saved Key',
    exact: true,
  });
  await name.fill('unsaved-edit');
  await key.fill('synthetic-next-edit');
  await clear.click();
  await expect(clear).toHaveCount(0);
  await expect(name).toHaveValue('unsaved-edit');
  await expect(key).toHaveValue('synthetic-next-edit');
  await expect(submit).toBeEnabled();
  await expect(
    app.getByText('Readback unavailable.', { exact: false }),
  ).toBeVisible();
  expect(writes).toEqual([
    { model: 'updated-model', apiKey: 'synthetic-form-key' },
    { clearApiKey: true },
  ]);
});

test('failed model saves preserve edits until save or discard', async ({
  page,
}) => {
  await signIn(page);
  const saved: ModelSettings = {
    model: 'saved-model',
    baseUrl: 'https://provider.example/v1',
    maxTokens: 4096,
    maxSteps: 8,
    timeoutSeconds: 180,
    apiKeyConfigured: false,
    revision: 'review-model',
    fields: {},
  };
  let writes = 0;
  await page.route('**/api/settings/models', (route) => {
    if (route.request().method() === 'GET')
      return route.fulfill({ json: saved });
    writes++;
    return route.fulfill({
      status: 503,
      json: { error: 'Could not save the model.' },
    });
  });
  await openApp(page, 'Settings');
  await selectPanel(page, 'models', 'Models');
  const app = settings(page);
  const name = app.getByLabel('Model', { exact: true });
  const key = app.getByLabel('API key', { exact: true });
  await name.fill('updated-model');
  await key.fill('synthetic-unsaved-key');
  await app
    .getByRole('button', { name: 'Save Model Settings', exact: true })
    .click();
  await expect(app.getByRole('alert')).toContainText(
    'Could not save the model.',
  );
  const chooser = app.getByLabel('Control panel', { exact: true });
  if (await chooser.isVisible()) await chooser.selectOption('readiness');
  else
    await app
      .getByRole('navigation', { name: 'Settings sections' })
      .getByRole('button', { name: 'Getting Ready', exact: true })
      .click();
  await expect(app.locator('.p9-window-title')).toHaveText('Models — Settings');
  await expect(
    app.getByText('Save or discard the model edits before leaving.'),
  ).toBeVisible();
  const close = app.getByRole('button', {
    name: 'Close Models — Settings',
    exact: true,
  });
  await close.click();
  await expect(name).toHaveValue('updated-model');
  await expect(key).toHaveValue('synthetic-unsaved-key');
  expect(
    await page.evaluate(() =>
      JSON.stringify({ ...localStorage, ...sessionStorage }),
    ),
  ).not.toContain('synthetic-unsaved-key');
  await app.getByRole('button', { name: 'Discard Edits', exact: true }).click();
  await expect(name).toHaveValue('saved-model');
  await expect(key).toHaveValue('');
  await expect(app.getByRole('alert')).toHaveCount(0);
  await close.click();
  await expect(app).toHaveCount(0);
  expect(writes).toBe(1);
});

test('Models observes other administrators while preserving staged edits and original write receipts', async ({
  page,
}, info) => {
  const notify = await fixtureNotifications(page);
  await signIn(page);
  let observed: ModelSettings = {
    model: 'initial-model',
    baseUrl: 'https://provider.example/v1',
    maxTokens: 4096,
    maxSteps: 8,
    timeoutSeconds: 180,
    apiKeyConfigured: false,
    revision: 'initial',
    fields: {},
  };
  let readStarted = false;
  let releaseRead = () => {};
  const heldRead = new Promise<void>((resolve) => {
    releaseRead = resolve;
  });
  let hold = false;
  let failure = 0;
  const writes: unknown[] = [];
  await page.route('**/api/settings/models', async (route) => {
    if (route.request().method() === 'PATCH') {
      const patch = route.request().postDataJSON();
      writes.push(patch);
      observed = {
        ...observed,
        model: patch.model,
        apiKeyConfigured: true,
        revision: 'saved',
      };
      return route.fulfill({ json: observed });
    }
    const snapshot = observed;
    if (hold) {
      hold = false;
      readStarted = true;
      await heldRead;
    }
    if (failure)
      return route.fulfill({
        status: failure,
        json: { error: 'Cannot read model settings.' },
      });
    return route.fulfill({ json: snapshot });
  });
  await openApp(page, 'Settings');
  await selectPanel(page, 'models', 'Models');
  const app = settings(page);
  const form = app.getByRole('form', { name: 'Model settings' });
  const model = form.getByLabel('Model', { exact: true });
  const url = form.getByLabel('API base URL', { exact: true });
  const key = form.getByLabel('API key', { exact: true });
  await expect(model).toHaveValue('initial-model');

  async function notifyModel() {
    await notify('management.updated', '', observed.revision);
  }

  observed = { ...observed, model: 'another-admin-model', revision: 'remote' };
  await notifyModel();
  await expect(model).toHaveValue('another-admin-model');
  await model.fill('local-model');
  await key.fill('synthetic-private-test-key');
  observed = {
    ...observed,
    model: 'newer-remote-model',
    baseUrl: 'https://new.example/v1',
    revision: 'newer',
  };
  await notifyModel();
  await expect(url).toHaveValue(observed.baseUrl);
  await expect(model).toHaveValue('local-model');
  await expect(key).toHaveValue('synthetic-private-test-key');
  await form.screenshot({
    path: info.outputPath('models-preserved-edits.png'),
  });

  failure = 503;
  await notifyModel();
  await expect(app.getByRole('alert')).toContainText(
    'Cannot read model settings.',
  );
  await expect(model).toHaveValue('local-model');
  failure = 0;
  await app.getByRole('button', { name: 'Retry Model Settings' }).click();
  await expect(app.getByRole('alert')).toHaveCount(0);

  hold = true;
  await notifyModel();
  await expect.poll(() => readStarted).toBe(true);
  try {
    await form
      .getByRole('button', { name: 'Save Model Settings', exact: true })
      .click();
    await expect(
      app.getByText('Model settings saved.', { exact: true }),
    ).toBeVisible();
    await expect(key).toHaveValue('');
    await expect(model).toHaveValue('local-model');
    expect(writes).toEqual([
      { model: 'local-model', apiKey: 'synthetic-private-test-key' },
    ]);
  } finally {
    releaseRead();
  }
  await expect(model).toHaveValue('local-model');
  await expect(
    form.getByRole('button', { name: 'Save Model Settings', exact: true }),
  ).toBeDisabled();

  await model.fill('discard-on-denial');
  await key.fill('synthetic-withdrawn-key');
  failure = 403;
  await notifyModel();
  await expect(model).toHaveCount(0);
  await expect(key).toHaveCount(0);
  failure = 0;
  await app.getByRole('button', { name: 'Retry Model Settings' }).click();
  await expect(model).toHaveValue('local-model');
  await expect(key).toHaveValue('');
  await expect(form.getByRole('button', { name: 'Discard Edits' })).toHaveCount(
    0,
  );
});

test('a forbidden model save immediately removes settings and private edits through a transient retry', async ({
  page,
}) => {
  await signIn(page);
  const current = (await (
    await page.request.get('/api/settings/models')
  ).json()) as ModelSettings;
  let status = 200;
  await page.route('**/api/settings/models', (route) => {
    if (route.request().method() === 'PATCH') {
      status = 503;
      return route.fulfill({
        status: 403,
        json: { error: 'Administrator access was withdrawn.' },
      });
    }
    return status === 200
      ? route.fulfill({ json: current })
      : route.fulfill({
          status,
          json: { error: 'Settings could not be rechecked.' },
        });
  });
  await openApp(page, 'Settings');
  await selectPanel(page, 'models', 'Models');
  const app = settings(page);
  const key = app.getByLabel('API key', { exact: true });
  const model = app.getByLabel('Model', { exact: true });
  await model.fill('withdrawn-model-edit');
  await key.fill('synthetic-withdrawn-key');
  await app
    .getByRole('button', { name: 'Save Model Settings', exact: true })
    .click();
  await expect(app.getByRole('alert')).toContainText(
    'Administrator access was withdrawn.',
  );
  await expect(model).toHaveCount(0);
  await app.getByRole('button', { name: 'Retry Model Settings' }).click();
  await expect(app.getByRole('alert')).toContainText(
    'Settings could not be rechecked.',
  );
  await expect(key).toHaveCount(0);
  status = 200;
  await app.getByRole('button', { name: 'Retry Model Settings' }).click();
  await expect(model).toHaveValue(current.model);
  await expect(key).toHaveValue('');
  await expect(app.getByRole('button', { name: 'Discard Edits' })).toHaveCount(
    0,
  );
});

for (const lateStatus of [200, 403])
  test(`losing administrator access discards the private editor through a delayed model write (${lateStatus})`, async ({
    page,
  }) => {
    const notify = await fixtureNotifications(page);
    await signIn(page);
    const user = (await (await page.request.get('/api/auth/status')).json())
      .user as User;
    const members = (await (await page.request.get('/api/team/members')).json())
      .members as User[];
    const stored = (await (
      await page.request.get('/api/settings/models')
    ).json()) as ModelSettings;
    let allowed = true;
    let observed = stored;
    let saving = false;
    let release = () => {};
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route('**/api/team/members', (route) =>
      route.fulfill({
        json: {
          members: members.map((member) =>
            member.id === user.id
              ? { ...member, role: allowed ? 'admin' : 'member' }
              : member,
          ),
        },
      }),
    );
    await page.route('**/api/settings/models', async (route) => {
      if (route.request().method() === 'PATCH') {
        saving = true;
        await pending;
        return lateStatus === 200
          ? route.fulfill({
              json: { ...stored, model: 'late-receipt', revision: 'late' },
            })
          : route.fulfill({
              status: 403,
              json: { error: 'Past permission denied.' },
            });
      }
      return allowed
        ? route.fulfill({ json: observed })
        : route.fulfill({
            status: 403,
            json: { error: 'Administrator access required.' },
          });
    });
    await openApp(page, 'Settings');
    await selectPanel(page, 'models', 'Models');
    const app = settings(page);
    const model = app.getByLabel('Model', { exact: true });
    const key = app.getByLabel('API key', { exact: true });
    await model.fill('late-receipt');
    await key.fill('synthetic-pending-key');
    await app
      .getByRole('button', { name: 'Save Model Settings', exact: true })
      .click();
    await expect.poll(() => saving).toBe(true);
    const receipt = page.waitForResponse(
      (response) =>
        response.url().endsWith('/api/settings/models') &&
        response.request().method() === 'PATCH',
    );
    try {
      allowed = false;
      await notify('team.changed', '', user.id);
      await expect(app.locator('.p9-window-title')).toHaveText(
        'Account — Settings',
      );
      await expect(model).toHaveCount(0);
      allowed = true;
      await notify('team.changed', '', user.id);
      await expect(app.locator('.p9-window-title')).toHaveText(
        'Models — Settings',
      );
      await expect(model).toHaveValue(stored.model);
      await expect(key).toHaveValue('');
      await expect(
        app.getByRole('button', { name: 'Save Model Settings', exact: true }),
      ).toBeDisabled();
      await model.fill('restored-editor');
    } finally {
      release();
    }
    await (await receipt).finished();
    observed = {
      ...stored,
      baseUrl: 'https://restored.example/v1',
      revision: 'restored',
    };
    await notify('management.updated', '', observed.revision);
    await expect(app.getByLabel('API base URL', { exact: true })).toHaveValue(
      observed.baseUrl,
    );
    await expect(model).toHaveValue('restored-editor');
    await expect(
      app.getByText('Model settings saved.', { exact: true }),
    ).toHaveCount(0);
  });

test('Storage imports the chosen Server directory and opens the resource in Files', async ({
  page,
}) => {
  await signIn(page);
  const room = await createRoom(
    page,
    `Import destination ${randomUUID().slice(0, 8)}`,
  );
  const receipt = await (
    await page.request.get(`/api/resources/${room.resourceId}`)
  ).json();
  await page.route('**/api/settings/storage', async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      json: { ...(await response.json()), importRoots: ['/allowed'] },
    });
  });
  const writes: unknown[] = [];
  await page.route('**/api/resources', (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    const input = route.request().postDataJSON();
    writes.push(input);
    if (input.path !== '/allowed/notes')
      return route.fulfill({
        status: 403,
        json: { error: 'The directory is outside the allowed import roots.' },
      });
    return route.fulfill({ json: receipt });
  });
  await openApp(page, 'Settings');
  await selectPanel(page, 'storage', 'Storage');
  const form = settings(page).getByRole('group', {
    name: 'Import from Server',
  });
  const name = form.getByLabel('Name', { exact: true });
  const path = form.getByLabel('Server directory');
  const save = form.getByRole('button', { name: 'Import Copy' });
  await name.fill('Project notes');
  await path.fill('/outside');
  await save.click();
  await expect(settings(page).getByRole('alert')).toContainText(
    'outside the allowed import roots',
  );
  await expect(name).toHaveValue('Project notes');
  await expect(path).toHaveValue('/outside');
  await path.fill('/allowed/notes');
  const files = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname ===
      `/api/resources/${room.resourceId}/files`,
  );
  await save.click();
  expect((await files).ok()).toBe(true);
  await expect(library(page)).toBeVisible();
  expect(writes).toEqual([
    { name: 'Project notes', path: '/outside' },
    { name: 'Project notes', path: '/allowed/notes' },
  ]);
});

test('remote environment settings show Server concurrency without inventing Runner limits', async ({
  page,
}) => {
  await signIn(page);
  await page.route('**/api/settings/environments', (route) =>
    route.fulfill({
      json: {
        platform: 'Remote Linux runners',
        nodeVersion: 'Runner capability',
        packageManager: 'Runner capability',
        commandNetwork: false,
        concurrency: 2,
        checks: 'Resource-specific checks on the assigned runner.',
        limits: {
          maxFiles: 10000,
          maxFileBytes: 8388608,
          maxProjectBytes: 134217728,
        },
      },
    }),
  );
  await openApp(page, 'Settings');
  await selectPanel(page, 'environments', 'Environments');
  const app = settings(page);
  await expect(
    app.getByText('Remote Linux runners', { exact: true }),
  ).toBeVisible();
  await expect(
    app.locator('dt').getByText('Server concurrency', { exact: true }),
  ).toBeVisible();
  await expect(app.locator('dd').getByText('2', { exact: true })).toBeVisible();
  await expect(
    app.getByText('Per-command limits', { exact: true }),
  ).toHaveCount(0);
  await expect(app.getByText('Command network', { exact: true })).toHaveCount(
    0,
  );
  await expect(app.getByText('Runner capability', { exact: true })).toHaveCount(
    0,
  );
  await expect(
    app.getByText('Configure Room checks in Files under Environment.'),
  ).toBeVisible();
  await app.getByRole('button', { name: 'Open Runners', exact: true }).click();
  await expect(page.locator('[data-window-id="runners:main"]')).toBeVisible();
});

test('narrow model setup keeps exit actions visible and returns to the same Room draft', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 556 });
  await signIn(page);
  const room = await createRoom(
    page,
    `Model setup ${randomUUID().slice(0, 8)}`,
  );
  const composer = workspace(page).getByRole('form', { name: 'Room composer' });
  const message = composer.getByLabel('Message ' + room.name, { exact: true });
  const text = 'Prepare a proposal for the release notes.';
  await message.fill(text);
  const setup = composer.getByRole('button', { name: 'Set up…' });
  await setup.click();
  const app = settings(page);
  const configure = app.getByRole('button', { name: 'Configure Model…' });
  const back = app.getByRole('button', { name: 'Back to Discussion' });
  await expect(back).toBeInViewport({ ratio: 1 });
  await configure.click();
  const name = app.getByLabel('Model', { exact: true });
  await expect(name).toBeEditable();
  const original = await name.inputValue();
  await name.fill(original + '-draft');
  await app.getByText('Request limits', { exact: true }).click();
  await app.getByText('Configuration details', { exact: true }).click();
  await app.getByText('Run timeout', { exact: true }).scrollIntoViewIfNeeded();
  await app.getByLabel('Control panel', { exact: true }).click();
  await page
    .getByRole('listbox')
    .getByRole('option', { name: 'Getting Ready', exact: true })
    .click();
  await expect(app.getByRole('alert')).toBeInViewport({ ratio: 1 });
  await expect(
    app.getByRole('button', { name: 'Save Model Settings' }),
  ).toBeInViewport({ ratio: 1 });
  const discard = app.getByRole('button', { name: 'Discard Edits' });
  await expect(discard).toBeInViewport({ ratio: 1 });
  await expect(name).toHaveValue(original + '-draft');
  await discard.click();
  await expect(name).toHaveValue(original);
  await app.getByRole('button', { name: 'View setup status' }).click();
  const heading = app.getByRole('heading', { name: 'Connect a model' });
  await expect(heading).toBeInViewport({ ratio: 1 });
  await app.getByText('Diagnostic details', { exact: true }).click();
  await app.locator('.camp-readiness li').last().scrollIntoViewIfNeeded();
  await back.click();
  await expect(workspace(page)).toHaveClass(/is-active/);
  await expect(message).toHaveValue(text);
  await setup.click();
  await expect(heading).toBeInViewport({ ratio: 1 });
});

test('Getting Ready checks Room access after the model and Runner and never starts work automatically', async ({
  page,
}) => {
  await signIn(page);
  const room = await createRoom(
    page,
    `First setup ${randomUUID().slice(0, 8)}`,
  );
  let stage = 'model';
  const mutations: string[] = [];
  page.on('request', (request) => {
    if (
      request.method() === 'POST' &&
      /\/api\/(agents|runner-enrollments|rooms\/[^/]+\/(messages|agents|tasks|work-items))/.test(
        request.url(),
      )
    )
      mutations.push(request.url());
  });
  await page.route('**/api/settings/readiness', (route) =>
    route.fulfill({
      json: {
        ...observation,
        ready: ['task', 'done'].includes(stage),
        components: observation.components.map((component) => ({
          ...component,
          ...(component.id === 'execution' && stage === 'unavailable'
            ? {
                issue: 'runner_unavailable',
                detail:
                  'The connected Runner is unavailable. Check its status.',
              }
            : {}),
          status:
            component.id === 'model'
              ? stage === 'model'
                ? 'missing'
                : 'ready'
              : component.id === 'execution'
                ? ['task', 'done'].includes(stage)
                  ? 'ready'
                  : 'missing'
                : component.id === 'first-task'
                  ? stage === 'done'
                    ? 'ready'
                    : 'unknown'
                  : component.status,
        })),
      },
    }),
  );
  await openApp(page, 'Settings');
  const next = preparation(page).getByRole('region', {
    name: 'Next setup step',
  });
  await expect(settings(page).locator('.p9-window-title')).toHaveText(
    'Getting Ready — Settings',
  );
  await expect(
    preparation(page).getByRole('heading', {
      name: 'Getting Ready',
      exact: true,
    }),
  ).toHaveCount(0);
  await expect(next.getByRole('heading')).toHaveText('Connect a model');
  await expect(
    preparation(page).getByRole('button', {
      name: 'Model Settings',
      exact: true,
    }),
  ).toHaveCount(0);
  await next
    .getByRole('button', { name: 'Configure Model…', exact: true })
    .focus();
  await page.keyboard.press('Enter');
  await expect(
    settings(page).getByRole('group', {
      name: 'Model connection',
      exact: true,
    }),
  ).toBeVisible();
  await expect(settings(page).locator('.p9-window-title')).toHaveText(
    'Models — Settings',
  );
  stage = 'runner';
  await selectPanel(page, 'readiness', 'Getting Ready');
  await expect(next.getByRole('heading')).toHaveText('Connect a Runner');
  await expect(next).toContainText('supported Mac or Linux machine');
  await expect(next).not.toContainText('Mac can run the Server');
  await next
    .getByRole('button', { name: 'Connect Runner…', exact: true })
    .click();
  await expect(
    page.getByRole('region', { name: 'Connect Runner', exact: true }),
  ).toBeVisible();
  stage = 'unavailable';
  await openApp(page, 'Settings');
  await expect(next.getByRole('heading')).toHaveText('Check your Runners');
  await expect(statusRow(page, 'Runner reports')).toContainText(
    'The connected Runner is unavailable.',
  );
  await next.getByRole('button', { name: 'Open Runners', exact: true }).click();
  await expect(
    page.getByRole('region', { name: 'Connect Runner', exact: true }),
  ).not.toBeVisible();
  stage = 'task';
  await openApp(page, 'Settings');
  await expect(next.getByRole('heading')).toHaveText('Choose where to work');
  await next.getByLabel('Room', { exact: true }).selectOption(room.id);
  await expect(next.getByRole('button', { name: 'New work…' })).toHaveCount(0);
  await expect(statusRow(page, 'Native task')).toContainText(
    'Not yet verified',
  );
  await next.getByRole('button', { name: 'Open Runners', exact: true }).click();
  await expect(
    page.getByRole('region', { name: 'Connect Runner', exact: true }),
  ).not.toBeVisible();
  stage = 'done';
  await page
    .locator('[data-window-id="runners:main"]')
    .getByRole('button', { name: 'Back to Settings' })
    .click();
  await expect(next.getByRole('heading')).toHaveText('Choose where to work');
  await expect(statusRow(page, 'Native task')).toContainText(
    'Succeeded previously',
  );
  await expect(next.getByRole('button', { name: 'New work…' })).toHaveCount(0);
  await preparation(page)
    .getByRole('button', { name: 'Open Work', exact: true })
    .click();
  await expect(work(page)).toHaveClass(/is-active/);
  expect(mutations).toEqual([]);
});

test('a private Runner needs a usable Room Agent before setup can propose delegated work', async ({
  page,
}) => {
  await signIn(page);
  const goal = 'Keep this goal while I connect my first Runner.';
  await work(page)
    .getByLabel('What needs to happen?', { exact: true })
    .fill(goal);
  const room = await createRoom(
    page,
    `Personal setup ${randomUUID().slice(0, 8)}`,
  );
  const { user } = await (await page.request.get('/api/auth/status')).json();
  const runnerId = randomUUID();
  const agentId = randomUUID();
  const writes: string[] = [];
  const agentsURL = `/api/rooms/${room.id}/agents`;
  const { members } = await (
    await page.request.get(`/api/rooms/${room.id}/members`)
  ).json();
  const requests: Record<string, unknown>[] = [];
  await page.route('**/api/settings/readiness', (route) =>
    route.fulfill({ json: observation }),
  );
  await page.route('**/api/runners', (route) =>
    route.fulfill({
      json: {
        runners: [
          {
            id: runnerId,
            name: 'My Mac',
            ownerUserId: user.id,
            enabled: true,
            online: true,
            teamShared: false,
            capabilities: { ready: true },
          },
        ],
      },
    }),
  );
  await page.route('**/api/execution-defaults', (route) =>
    route.fulfill({ json: { personalRunnerId: runnerId, teamRunnerId: '' } }),
  );
  await page.route(`**/api/rooms/${room.id}/members`, (route) =>
    route.fulfill({ json: { members } }),
  );
  await page.route(`**${agentsURL}`, (route) => {
    const input = route.request().postDataJSON();
    requests.push(input);
    const agent = { ...input, id: agentId, ownerUserId: user.id, revision: 1 };
    members.push(agent);
    return route.fulfill({ json: { agent } });
  });
  let allowed = false;
  await page.route(`**/api/rooms/${room.id}/work-execution?*`, (route) => {
    if (new URL(route.request().url()).searchParams.get('agentId') === agentId)
      return route.fulfill({
        json: allowed
          ? {}
          : {
              issue: {
                code: 'runner_forbidden',
                message: 'Runner access was withdrawn.',
              },
            },
      });
    return route.continue();
  });
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (
      request.method() !== 'GET' &&
      /^\/api\/(agents|rooms|runners|runner-enrollments|execution-defaults)(\/|$)/.test(
        path,
      )
    )
      writes.push(path);
  });
  await workspace(page).getByRole('button', { name: 'Set up…' }).click();
  const setup = preparation(page);
  const add = setup.getByRole('button', {
    name: 'Create and Add',
    exact: true,
  });
  const start = setup.getByRole('button', { name: 'New work…', exact: true });
  await expect(setup.getByLabel('Room', { exact: true })).toHaveValue(room.id);
  await expect(setup.getByLabel('Runner', { exact: true })).toHaveValue(
    runnerId,
  );
  await expect(start).toHaveCount(0);
  await expect(
    setup.getByRole('checkbox', {
      name: 'Allow this Agent to edit Room files',
    }),
  ).not.toBeChecked();
  expect(writes).toEqual([]);
  await add.click();
  await expect(setup).toContainText('Runner access was withdrawn.');
  await expect(start).toHaveCount(0);
  allowed = true;
  await setup.getByRole('button', { name: 'Refresh Status' }).click();
  await expect(start).toBeEnabled();
  await expect(setup.getByLabel('Agent', { exact: true })).toHaveValue(agentId);
  expect(requests).toEqual([
    expect.objectContaining({ access: 'read', preferredRunnerId: runnerId }),
  ]);
  await start.click();
  await expect(
    work(page).getByLabel('What needs to happen?', { exact: true }),
  ).toHaveValue(goal);
  await expect(
    work(page).getByRole('checkbox', { name: 'Delegate to AI' }),
  ).toBeChecked();
  await expect(
    work(page).getByRole('group', { name: 'Agent access' }),
  ).toContainText(String(requests[0].name));
  expect(writes).toEqual([agentsURL]);
});

test('Getting Ready separates capabilities and remains usable when another settings panel fails', async ({
  page,
}, testInfo) => {
  await signIn(page);
  let storageReads = 0;
  let checks = 0;
  await page.route('**/api/settings/readiness', (route) =>
    route.fulfill({ json: observation }),
  );
  await page.route('**/api/settings/readiness/recheck', (route) => {
    checks++;
    return route.fulfill({ json: observation });
  });
  await page.route('**/api/settings/storage', (route) => {
    storageReads++;
    return route.fulfill({
      status: 503,
      json: { error: 'Storage settings are temporarily unavailable.' },
    });
  });
  await openApp(page, 'Settings');
  await expect(statusRow(page, 'Model settings')).toContainText('Configured');
  await expect(statusRow(page, 'Model connection')).toContainText(
    'Not verified',
  );
  await expect(statusRow(page, 'Runner reports')).toContainText('Available');
  await expect(statusRow(page, 'Document reading')).toHaveCount(0);
  await expect(statusRow(page, 'Native task')).toContainText(
    'Not yet verified',
  );
  const openWork = preparation(page).getByRole('button', {
    name: 'Open Work',
    exact: true,
  });
  await expect(openWork).toBeInViewport();
  const overflow = await settings(page)
    .locator('.camp-settings-content')
    .evaluate((element) => element.scrollWidth > element.clientWidth);
  expect(overflow).toBe(false);
  expect(storageReads).toBe(0);
  expect(checks).toBe(0);
  await page.screenshot({
    path: testInfo.outputPath('getting-ready-capabilities.png'),
  });
  await openWork.click();
  await expect(work(page)).toHaveClass(/is-active/);

  await openApp(page, 'Settings');
  await selectPanel(page, 'storage', 'Storage');
  await expect(settings(page).getByRole('alert')).toContainText(
    'Storage settings are temporarily unavailable.',
  );
  await selectPanel(page, 'readiness', 'Getting Ready');
  await expect(statusRow(page, 'Runner reports')).toContainText('Available');
  await expect(preparation(page).getByRole('alert')).toHaveCount(0);
  expect(storageReads).toBe(1);
  expect(checks).toBe(0);
});

test('status refresh uses GET, keeps work available, and retains observations after failure', async ({
  page,
}) => {
  await signIn(page);
  let reads = 0;
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/settings/readiness', async (route) => {
    expect(route.request().method()).toBe('GET');
    reads++;
    if (reads === 2) {
      await held;
      return route.fulfill({
        status: 503,
        json: { error: 'Status refresh failed.' },
      });
    }
    return route.fulfill({ json: observation });
  });
  await openApp(page, 'Settings');
  await expect(statusRow(page, 'Runner reports')).toContainText('Available');
  expect(reads).toBe(1);
  await preparation(page)
    .getByRole('button', { name: 'Refresh Status', exact: true })
    .click();
  const checking = preparation(page).getByRole('button', {
    name: 'Refreshing Status…',
    exact: true,
  });
  try {
    await expect(checking).toBeDisabled();
    await expect(statusRow(page, 'Runner reports')).toContainText('Available');
    await expect(preparation(page)).not.toContainText('New work waits');
    await checking.press('Enter');
    await expect.poll(() => reads).toBe(2);
  } finally {
    release();
  }
  await expect(preparation(page).getByRole('alert')).toContainText(
    'Status refresh failed. Previous observations are shown below.',
  );
  await expect(
    preparation(page).getByRole('button', {
      name: 'Refresh Status',
      exact: true,
    }),
  ).toHaveCount(0);
  await expect(
    preparation(page).getByRole('button', {
      name: 'Retry Status',
      exact: true,
    }),
  ).toHaveCount(1);
  await expect(statusRow(page, 'Runner reports')).toContainText('Available');
  await preparation(page)
    .getByText(/^Diagnostic details/)
    .click();
  const runtime = preparation(page)
    .locator('.camp-readiness > li')
    .filter({ hasText: 'Runner execution reports' });
  await runtime.getByText('Previous observations', { exact: true }).click();
  await expect(runtime).toContainText('Sandbox startup and cleanup succeeded.');
  await expect(runtime).toContainText('The container service was unavailable.');
  const previousReads = reads;
  await preparation(page)
    .getByRole('button', { name: 'Retry Status', exact: true })
    .click();
  await expect(preparation(page).getByRole('alert')).toHaveCount(0);
  await expect.poll(() => reads).toBe(previousReads + 1);
  await expect(runtime).toContainText('Sandbox startup and cleanup succeeded.');
  await expect(runtime).toContainText('The container service was unavailable.');
});

test('status loading can be retried without running checks and refreshes after returning from Models', async ({
  page,
}) => {
  await signIn(page);
  let failStatus = true;
  let reads = 0;
  let checks = 0;
  let current: Readiness = {
    ...observation,
    ready: false,
    components: observation.components.map((item) =>
      item.id === 'model' || item.id === 'execution'
        ? {
            ...item,
            status: 'missing',
            detail: 'The shared execution setup is incomplete.',
          }
        : item,
    ),
  };
  await page.route('**/api/settings/readiness', (route) => {
    reads++;
    return failStatus
      ? route.fulfill({
          status: 503,
          json: { error: 'Setup status is temporarily unavailable.' },
        })
      : route.fulfill({ json: current });
  });
  await page.route('**/api/settings/readiness/recheck', (route) => {
    checks++;
    return route.fulfill({ json: current });
  });
  await openApp(page, 'Settings');
  await expect(preparation(page).getByRole('alert')).toContainText(
    'Setup status is temporarily unavailable.',
  );
  await expect(
    preparation(page).getByRole('button', {
      name: 'Open Work',
      exact: true,
    }),
  ).toBeEnabled();
  failStatus = false;
  await preparation(page)
    .getByRole('button', { name: 'Retry Status', exact: true })
    .click();
  await expect(statusRow(page, 'Model connection')).toContainText(
    'Not verified',
  );
  await expect(statusRow(page, 'Model settings')).toContainText(
    'Setup required',
  );
  await expect(statusRow(page, 'Runner reports')).toContainText('Unavailable');
  await expect(
    preparation(page).getByRole('button', {
      name: 'Open Work',
      exact: true,
    }),
  ).toBeEnabled();
  await preparation(page)
    .getByRole('button', { name: 'Configure Model…', exact: true })
    .click();
  await expect(
    settings(page).getByRole('group', {
      name: 'Model connection',
      exact: true,
    }),
  ).toBeVisible();
  await expect(settings(page).locator('.p9-window-title')).toHaveText(
    'Models — Settings',
  );
  current = {
    ...observation,
    components: observation.components.map((item) =>
      item.id === 'connection'
        ? {
            ...item,
            status: 'ready',
            checkedAt: '2026-10-27T10:00:00Z',
            detail: 'A response was observed for an explicit Agent request.',
          }
        : item.id === 'first-task'
          ? {
              ...item,
              status: 'ready',
              checkedAt: '2026-10-27T09:30:00Z',
              detail: 'A native task succeeded previously.',
            }
          : item,
    ),
  };
  const previousReads = reads;
  await selectPanel(page, 'readiness', 'Getting Ready');
  await expect(statusRow(page, 'Model connection')).toContainText(
    'Response observed',
  );
  await expect(statusRow(page, 'Runner reports')).toContainText('Available');
  await expect(statusRow(page, 'Native task')).toContainText(
    'Succeeded previously',
  );
  await preparation(page)
    .getByText(/^Diagnostic details/)
    .click();
  const nativeTask = preparation(page)
    .locator('.camp-readiness > li')
    .filter({ hasText: 'Native task' });
  const recordedAt = await page.evaluate(() =>
    new Date('2026-10-27T09:30:00Z').toLocaleString(),
  );
  await expect(nativeTask).toContainText(`Observed ${recordedAt}`);
  await expect.poll(() => reads).toBe(previousReads + 1);
  expect(checks).toBe(0);
});

test('panel navigation refreshes status and aborts an older pending read', async ({
  page,
}) => {
  await signIn(page);
  let reads = 0;
  let releaseOlderRead = () => {};
  const heldRead = new Promise<void>((resolve) => {
    releaseOlderRead = resolve;
  });
  const newerObservation: Readiness = {
    ...observation,
    components: observation.components.map((item) =>
      item.id === 'connection'
        ? {
            ...item,
            status: 'ready',
            checkedAt: '2026-10-27T10:00:00Z',
            detail: 'A response was observed for an explicit Agent request.',
          }
        : item,
    ),
  };
  await page.route('**/api/settings/readiness', async (route) => {
    expect(route.request().method()).toBe('GET');
    const number = ++reads;
    if (number === 2) await heldRead;
    await route.fulfill({
      json: number >= 3 ? newerObservation : observation,
    });
  });
  await openApp(page, 'Settings');
  await expect(statusRow(page, 'Runner reports')).toContainText('Available');
  await preparation(page)
    .getByRole('button', { name: 'Refresh Status', exact: true })
    .click();
  try {
    await expect.poll(() => reads).toBe(2);
    const olderRequestFailed = page.waitForEvent(
      'requestfailed',
      (request) =>
        new URL(request.url()).pathname === '/api/settings/readiness',
    );
    await selectPanel(page, 'models', 'Models');
    expect((await olderRequestFailed).failure()).not.toBeNull();
    await selectPanel(page, 'readiness', 'Getting Ready');
    await expect(statusRow(page, 'Model connection')).toContainText(
      'Response observed',
    );
    expect(reads).toBe(3);
    releaseOlderRead();
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
    await expect(statusRow(page, 'Model connection')).toContainText(
      'Response observed',
    );
    await expect(preparation(page).getByRole('alert')).toHaveCount(0);
  } finally {
    releaseOlderRead();
  }
});

test('reasoning mode is explicit and can return to the provider default without changing request limits', async ({
  page,
}) => {
  await signIn(page);
  const before = await (await page.request.get('/api/settings/models')).json();
  await openApp(page, 'Settings');
  await selectPanel(page, 'models', 'Models');
  const app = settings(page);
  await app
    .locator('summary')
    .getByText('Request limits', { exact: true })
    .click();
  const effort = app.getByRole('combobox', {
    name: 'Reasoning effort',
    exact: true,
  });
  await expect(effort).toHaveValue(before.reasoningEffort ?? '');
  await effort.selectOption('off');
  await app
    .getByRole('button', { name: 'Save Model Settings', exact: true })
    .click();
  await expect(
    app.getByText('Model settings saved.', { exact: true }),
  ).toBeVisible();
  let current = await (await page.request.get('/api/settings/models')).json();
  expect(current.reasoningEffort).toBe('off');
  expect(current.maxTokens).toBe(before.maxTokens);
  expect(current.maxSteps).toBe(before.maxSteps);
  expect(current.timeoutSeconds).toBe(before.timeoutSeconds);
  await effort.selectOption('');
  await expect(
    app.getByText('Model settings saved.', { exact: true }),
  ).toHaveCount(0);
  await app
    .getByRole('button', { name: 'Save Model Settings', exact: true })
    .click();
  await expect(
    app.getByText('Model settings saved.', { exact: true }),
  ).toBeVisible();
  current = await (await page.request.get('/api/settings/models')).json();
  expect(current.reasoningEffort ?? '').toBe('');
  expect(current.maxTokens).toBe(before.maxTokens);
});
