import { fixtureNotifications } from './fixture-notifications';
import { randomUUID } from 'node:crypto';
import { expect, test, type Page, type Route } from '@playwright/test';
import type { LibraryResource } from '../../apps/dashboard/src/features/library/api';
import type {
  Runner,
  SourceImport,
  SourceImportInput,
} from '../../apps/dashboard/src/features/runners/api';
import type {
  Agent,
  Room,
} from '../../apps/dashboard/src/features/workspace/api';
import {
  createRoom,
  library,
  mockMemberRole,
  mutate,
  openApp,
  owner,
  signIn,
  switchAccount,
  workspace,
} from './team-helpers';

const runners: Runner[] = [
  {
    id: 'ui-runner-a',
    name: 'Linux Studio',
    teamShared: true,
    enabled: true,
    revoked: false,
    online: false,
    lastSeenAt: '',
    runtime: 'native',
    capabilities: {
      executor: 'native',
      ready: true,
      slots: 1,
      dshVersion: 'pinned',
      layerfsVersion: 'pinned',
    },
  },
  {
    id: 'ui-runner-b',
    name: 'Protocol Fixture',
    teamShared: true,
    enabled: true,
    revoked: false,
    online: true,
    lastSeenAt: '2026-10-28T10:00:00Z',
    runtime: 'fixture',
    capabilities: { executor: 'fixture', ready: true, slots: 1 },
  },
];

async function mockRunners(page: Page) {
  await page.route('**/api/runners', (route) =>
    route.fulfill({ json: { runners } }),
  );
  await page.route('**/api/runner-enrollments', (route) =>
    route.fulfill({ json: { enrollments: [] } }),
  );
  await page.route('**/api/execution-defaults', (route) =>
    route.fulfill({
      json: {
        personalRunnerId: '',
        personalRevision: 0,
        teamRunnerId: '',
        teamRevision: 0,
      },
    }),
  );
  await page.route('**/api/runners/*/agents', (route) =>
    route.fulfill({ json: { agentIds: [] } }),
  );
  await page.route('**/api/runners/*/sources', (route) =>
    route.fulfill({
      json: {
        sources: [
          {
            id: 'source-notes',
            alias: 'Team Notes',
            revision: 'source-config-4',
            available: true,
          },
        ],
      },
    }),
  );
}

const runnerApp = (page: Page) =>
  page.locator('[data-window-id="runners:main"]');

const runnerDetail = (page: Page) =>
  runnerApp(page).getByRole('region', { name: 'Runner details', exact: true });

async function selectRunner(page: Page, runner: Runner) {
  await expect(runnerDetail(page)).toBeVisible();
  const chooser = runnerApp(page).getByLabel('Runner', { exact: true });
  if (await chooser.isVisible()) await chooser.selectOption(runner.id);
  else
    await runnerApp(page)
      .getByRole('navigation', { name: 'Runners', exact: true })
      .getByRole('button', { name: runner.name, exact: true })
      .click();
  await expect(runnerApp(page).locator('.p9-window-title')).toHaveText(
    `${runner.name} — Runners`,
  );
}

async function connectRunner(page: Page) {
  await runnerApp(page)
    .getByRole('button', { name: 'Connect Runner…', exact: true })
    .click();
  await expect(runnerApp(page).locator('.p9-window-title')).toHaveText(
    'Connect Runner — Runners',
  );
  const panel = runnerApp(page).getByRole('region', {
    name: 'Connect Runner',
    exact: true,
  });
  return panel;
}

async function openImport(page: Page) {
  const drawer = library(page).getByRole('button', {
    name: 'Sources',
    exact: true,
    includeHidden: true,
  });
  await expect(drawer).toBeAttached();
  if (await drawer.isVisible()) await drawer.click();
  await library(page)
    .getByRole('button', { name: 'Import from Runner…', exact: true })
    .click();
  await expect(library(page).locator('.p9-window-title')).toHaveText(
    'Import from Runner — Files',
  );
  const panel = library(page).getByRole('region', {
    name: 'Import from Runner',
    exact: true,
  });
  await expect(panel).toBeVisible();
  await expect(
    panel.getByRole('heading', { name: 'Import from Runner', exact: true }),
  ).toHaveCount(0);
  return panel;
}

test('Imported working files retain the initial Runner snapshot provenance', async ({
  page,
}, info) => {
  await signIn(page);
  const room = await createRoom(
    page,
    `snapshot-proof-${info.project.name}-${info.repeatEachIndex}-${info.retry}`,
  );
  const listing = await (
    await page.request.get(`/api/resources/${room.resourceId}/files`)
  ).json();
  const saved = await mutate(
    page,
    `/resources/${room.resourceId}/files`,
    {
      requestId: randomUUID(),
      expectedCommit: listing.commit,
      path: 'notes.md',
      content: '# Imported notes\n\nAn editable Camp copy.',
    },
    'PUT',
  );
  expect(saved.ok()).toBeTruthy();
  const initial = (await saved.json()).publication.commit as string;
  const later = await mutate(
    page,
    `/resources/${room.resourceId}/files`,
    {
      requestId: randomUUID(),
      expectedCommit: initial,
      path: 'final.md',
      content:
        '# Revised notes\n\nThis later work is not the imported snapshot.',
    },
    'PUT',
  );
  expect(later.ok()).toBeTruthy();
  await page.route('**/api/library', async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as {
      resources: LibraryResource[];
      rooms: Room[];
    };
    await route.fulfill({
      response,
      json: {
        ...body,
        resources: body.resources.map((resource) =>
          resource.id === room.resourceId
            ? {
                ...resource,
                source: {
                  kind: 'source',
                  origin: 'runner',
                  resourceId: resource.id,
                  title: 'Team Notes',
                  commit: initial,
                  sourceRunnerId: 'runner-that-captured-source',
                  sourceImportId: 'original-import-receipt',
                  createdAt: '2026-10-28T10:00:00Z',
                },
              }
            : resource,
        ),
      },
    });
  });
  try {
    await workspace(page)
      .getByRole('button', { name: 'Files', exact: true })
      .click();
    const file = library(page).getByRole('region', { name: 'Selected file' });
    await expect(file).toContainText(
      'This later work is not the imported snapshot.',
    );
    await file.getByRole('tab', { name: 'Source', exact: true }).click();
    await expect(
      file.getByRole('heading', { name: 'Team Notes', exact: true }),
    ).toBeVisible();
    await expect(file).toContainText('do not write back');
    await expect(file).not.toContainText('runner-that-captured-source');
    await expect(file).not.toContainText('original-import-receipt');
    await expect(
      file.getByRole('button', { name: 'Edit Text', exact: true }),
    ).toBeEnabled();
    await expect(
      file.getByRole('button', { name: 'Create Working Copy…', exact: true }),
    ).toHaveCount(0);
    await file
      .getByRole('button', { name: 'Open Imported Snapshot', exact: true })
      .click();
    await expect(library(page)).toContainText('Historical version · read only');
    await expect(file).toContainText('An editable Camp copy.');
    await expect(file).not.toContainText(
      'This later work is not the imported snapshot.',
    );
    await expect(
      file.getByRole('button', { name: 'Edit Text', exact: true }),
    ).toBeDisabled();
  } finally {
    // Files refreshes can still be reading routed API responses when the
    // assertions finish. Drain them before Playwright disposes the context.
    await page.unrouteAll({ behavior: 'wait' });
  }
});

test('Runner navigation separates connection codes from machine details and retains the private connection draft', async ({
  page,
}, info) => {
  await mockRunners(page);
  const connectionReads: string[] = [];
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (request.method() === 'GET' && path === '/api/runner-enrollments')
      connectionReads.push(path);
  });
  let enrollments = 0;
  let revoked = false;
  await page.route('**/api/runner-enrollments', async (route) => {
    if (route.request().method() === 'GET')
      return route.fulfill({ json: { enrollments: [] } });
    enrollments++;
    expect(route.request().postDataJSON()).toMatchObject({
      name: 'Second Linux machine',
    });
    await route.fulfill({
      json: {
        enrollment: {
          id: 'enrollment-ui',
          name: 'Second Linux machine',
          expiresAt: '2030-01-01T00:00:00Z',
        },
        token: 'private-browser-test-credential',
      },
    });
  });
  await page.route(
    '**/api/runner-enrollments/enrollment-ui/revoke',
    (route) => {
      revoked = true;
      return route.fulfill({ json: {} });
    },
  );
  await signIn(page);
  await openApp(page, 'Runners');
  const app = runnerApp(page);
  const detail = runnerDetail(page);
  await selectRunner(page, runners[0]);
  await expect(detail).toContainText('Offline');
  await expect(app.getByLabel('Runner name', { exact: true })).toBeHidden();
  const chooser = app.getByLabel('Runner', { exact: true });
  if (info.project.name === 'touch') {
    await chooser.tap();
    await page
      .getByRole('listbox', { name: 'Runner', exact: true })
      .getByRole('option', { name: runners[1].name, exact: true })
      .tap();
  } else {
    const target = app
      .getByRole('navigation', { name: 'Runners', exact: true })
      .getByRole('button', { name: runners[1].name, exact: true });
    await target.focus();
    await page.keyboard.press('Enter');
  }
  await expect(app.locator('.p9-window-title')).toHaveText(
    `${runners[1].name} — Runners`,
  );
  await expect(detail).toContainText('Test executor');
  await expect(detail).not.toContainText('Execution ready');
  await expect(detail.getByText('pinned', { exact: true })).toHaveCount(0);
  await detail.getByRole('tab', { name: 'Overview', exact: true }).focus();
  await page.keyboard.press('End');
  await expect(
    detail.getByRole('tab', { name: 'Diagnostics', exact: true }),
  ).toHaveAttribute('aria-selected', 'true');
  await expect(detail).toContainText('Team Notes');
  await page.keyboard.press('Home');
  await expect(
    detail.getByRole('tab', { name: 'Overview', exact: true }),
  ).toHaveAttribute('aria-selected', 'true');
  await expect(detail.getByText('Team Notes', { exact: true })).toHaveCount(0);

  await expect(
    detail.getByRole('button', {
      name: /^(Verify Runner|Resume Verification)…$/,
    }),
  ).toHaveCount(0);
  if (['chromium', 'touch'].includes(info.project.name))
    await app.screenshot({ path: info.outputPath('runners-overview.png') });

  if (info.project.name !== 'touch') {
    const edge = (await app.locator('[data-resize="e"]').boundingBox())!;
    const before = (await app.boundingBox())!;
    await page.mouse.move(edge.x + edge.width / 2, edge.y + edge.height / 2);
    await page.mouse.down();
    await page.mouse.move(
      edge.x + edge.width / 2 - (before.width - 520),
      edge.y + edge.height / 2,
      { steps: 5 },
    );
    await page.mouse.up();
  }
  await expect(chooser).toBeVisible();
  await expect(chooser).toHaveValue(runners[1].id);
  await chooser.focus();
  await chooser.press('Home');
  await chooser.press('Enter');
  await expect(app.locator('.p9-window-title')).toHaveText(
    `${runners[0].name} — Runners`,
  );
  await chooser.press('End');
  await chooser.press('Enter');
  await expect(app.locator('.p9-window-title')).toHaveText(
    `${runners[1].name} — Runners`,
  );
  expect(
    await detail.evaluate(
      (element) => element.scrollWidth > element.clientWidth,
    ),
  ).toBe(false);

  expect(connectionReads).toHaveLength(0);
  const connect = await connectRunner(page);
  await expect.poll(() => connectionReads).toContain('/api/runner-enrollments');
  await connect
    .getByLabel('Runner name', { exact: true })
    .fill('Second Linux machine');
  await app
    .getByRole('button', { name: 'Back to Runners', exact: true })
    .click();
  await expect(app.locator('.p9-window-title')).toHaveText(
    `${runners[1].name} — Runners`,
  );
  await app.getByRole('button', { name: 'Refresh', exact: true }).click();
  await connectRunner(page);
  await expect(connect.getByLabel('Runner name', { exact: true })).toHaveValue(
    'Second Linux machine',
  );
  await connect
    .getByRole('button', { name: 'Create Connection Code', exact: true })
    .click();
  await expect(
    connect.getByLabel('Connection code', { exact: true }),
  ).toHaveValue('private-browser-test-credential');
  expect(enrollments).toBe(1);
  expect(
    await page.evaluate(() =>
      JSON.stringify({ ...localStorage, ...sessionStorage }),
    ),
  ).not.toContain('private-browser-test-credential');
  await app
    .getByRole('button', { name: 'Back to Runners', exact: true })
    .click();
  await connectRunner(page);
  await expect(
    connect.getByLabel('Connection code', { exact: true }),
  ).toHaveValue('private-browser-test-credential');
  if (['chromium', 'touch'].includes(info.project.name))
    await app.screenshot({
      path: info.outputPath('runners-connect.png'),
      mask: [connect.getByLabel('Connection code', { exact: true })],
    });
  await connect
    .getByRole('button', { name: 'Revoke Code', exact: true })
    .click();
  await expect(
    connect.getByText('Connection code revoked.', { exact: true }),
  ).toBeVisible();
  expect(revoked).toBe(true);
  await expect(
    connect.getByLabel('Connection code', { exact: true }),
  ).toHaveCount(0);
  await app
    .getByRole('button', { name: 'Back to Runners', exact: true })
    .click();
  await detail
    .getByRole('button', { name: 'Runner actions', exact: true })
    .click();
  await page.getByRole('menuitem', { name: 'Revoke…', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Revoke Runner Access' });
  await expect(dialog).toContainText(runners[1].name);
  await expect(dialog).toContainText('new private data directory');
  await dialog
    .getByRole('button', { name: 'Keep Access', exact: true })
    .click();
});

test('Runner setup keeps pairing visible in landscape and refreshes connection status without issuing a code', async ({
  page,
}) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await signIn(page);
  await openApp(page, 'Runners');
  const app = runnerApp(page);
  const codes = '**/api/runner-enrollments';
  let writes = 0;
  await page.route(codes, (route) => {
    if (route.request().method() === 'GET') return route.continue();
    writes++;
    return route.abort();
  });
  const opening = page.waitForResponse(codes);
  const panel = await connectRunner(page);
  await opening;
  const name = panel.getByRole('textbox', { name: 'Runner name' });
  const create = panel.getByRole('button', { name: 'Create Connection Code' });
  await expect(name).toBeInViewport({ ratio: 1 });
  await expect(create).toBeInViewport({ ratio: 1 });
  await expect(create).toBeDisabled();
  await name.fill('Studio');
  const refreshed = page.waitForResponse(codes);
  await app.getByRole('button', { name: 'Refresh', exact: true }).click();
  await refreshed;
  await expect(name).toHaveValue('Studio');
  await expect(create).toBeEnabled();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(create).toBeInViewport({ ratio: 1 });
  expect(writes).toBe(0);
});

test('Connect Runner shows source setup and keeps hidden codes revocable', async ({
  page,
}, info) => {
  await mockRunners(page);
  let saved:
    | { id: string; name: string; expiresAt: string; revoked?: boolean }
    | undefined;
  let revoked = false;
  await page.route('**/api/runner-enrollments', (route) => {
    if (route.request().method() === 'GET')
      return route.fulfill({ json: { enrollments: saved ? [saved] : [] } });
    saved = {
      id: 'forgotten-code',
      name: 'Private machine',
      expiresAt: '2030-01-01T00:00:00Z',
    };
    return route.fulfill({
      json: { enrollment: saved, token: 'discard-this-one-time-code' },
    });
  });
  await page.route(
    '**/api/runner-enrollments/forgotten-code/revoke',
    (route) => {
      saved = { ...saved!, revoked: true };
      revoked = true;
      return route.fulfill({ json: {} });
    },
  );
  await signIn(page);
  await openApp(page, 'Runners');
  const panel = await connectRunner(page);
  await expect(panel).toContainText(
    'make install && make build && make runtime',
  );
  await expect(panel).toContainText('macOS 15+');
  await expect(panel).toContainText('Ubuntu 24.04 amd64');
  if (['chromium', 'touch'].includes(info.project.name))
    await runnerApp(page).screenshot({
      path: info.outputPath('runners-connect-start.png'),
    });
  if (info.project.name === 'chromium')
    await page.setViewportSize({ width: 1152, height: 520 });
  await panel
    .getByLabel('Runner name', { exact: true })
    .fill('Private machine');
  await panel
    .getByRole('button', { name: 'Create Connection Code', exact: true })
    .click();
  await expect(
    panel.getByLabel('Connection code', { exact: true }),
  ).toHaveValue('discard-this-one-time-code');
  await expect(panel).toContainText('save it before hiding');
  await expect(panel).toContainText(
    `./dist/camp runner setup --server '${new URL(page.url()).origin}' --name 'Private machine'`,
  );
  expect(
    await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  ).toBe(true);
  await panel.getByRole('button', { name: 'Hide Code', exact: true }).click();
  await expect(
    panel.getByLabel('Connection code', { exact: true }),
  ).toHaveCount(0);
  await panel
    .getByText('Pending connection codes (1)', { exact: true })
    .click();
  await expect(panel).toContainText('Hidden codes cannot be shown again');
  if (['chromium', 'touch'].includes(info.project.name))
    await runnerApp(page).screenshot({
      path: info.outputPath('runners-revocation.png'),
    });
  await panel.getByRole('button', { name: 'Revoke', exact: true }).click();
  await expect(panel).toContainText('Connection code revoked.');
  await expect(
    panel.getByText('Pending connection codes (1)', { exact: true }),
  ).toHaveCount(0);
  expect(revoked).toBe(true);
});

test('revoked Runner stays visible without stale default labels or controls', async ({
  page,
}) => {
  await mockRunners(page);
  const revoked = { ...runners[0], enabled: false, revoked: true };
  await page.route('**/api/runners', (route) =>
    route.fulfill({ json: { runners: [revoked, runners[1]] } }),
  );
  await page.route('**/api/execution-defaults', (route) =>
    route.fulfill({
      json: {
        personalRunnerId: revoked.id,
        personalRevision: 3,
        teamRunnerId: revoked.id,
        teamRevision: 4,
      },
    }),
  );
  await signIn(page);
  await openApp(page, 'Runners');
  await selectRunner(page, revoked);
  await expect(
    runnerDetail(page).getByText('Access revoked', { exact: false }),
  ).toBeVisible();
  await expect(
    runnerApp(page).getByText('Your default', { exact: false }),
  ).toHaveCount(0);
  await expect(
    runnerApp(page).getByText('Team fallback', { exact: false }),
  ).toHaveCount(0);
  await runnerDetail(page)
    .getByRole('tab', { name: 'Access', exact: true })
    .click();
  await expect(
    runnerDetail(page).getByText('Access has been revoked.', { exact: true }),
  ).toBeVisible();
  await expect(
    runnerDetail(page).getByRole('region', {
      name: 'Default Runner',
      exact: true,
    }),
  ).toHaveCount(0);
});

test('personal Runner defaults expose a concurrent revision without overwriting it', async ({
  page,
}) => {
  await mockRunners(page);
  let saved = {
    personalRunnerId: runners[0].id,
    personalRevision: 3,
    teamRunnerId: '',
    teamRevision: 1,
  };
  let writes = 0;
  await page.route('**/api/execution-defaults', async (route) => {
    if (route.request().method() === 'GET')
      return route.fulfill({ json: saved });
    const body = route.request().postDataJSON();
    writes++;
    if (writes === 1) {
      expect(body).toEqual({
        scope: 'personal',
        runnerId: runners[1].id,
        revision: 3,
      });
      saved = {
        ...saved,
        personalRunnerId: runners[1].id,
        personalRevision: 4,
      };
      return route.fulfill({
        status: 409,
        json: {
          code: 'revision_conflict',
          error: 'Default Runner changed in another window.',
        },
      });
    }
    expect(body).toEqual({
      scope: 'personal',
      runnerId: runners[0].id,
      revision: 4,
    });
    saved = { ...saved, personalRunnerId: body.runnerId, personalRevision: 5 };
    return route.fulfill({ json: saved });
  });
  await signIn(page);
  await openApp(page, 'Runners');
  const panel = page.locator('[data-window-id="runners:main"]');
  const detail = runnerDetail(page);
  await selectRunner(page, runners[0]);
  await detail.getByRole('tab', { name: 'Access', exact: true }).click();
  await expect(detail).toContainText('Your default');
  await selectRunner(page, runners[1]);
  await detail.getByRole('tab', { name: 'Access', exact: true }).click();
  await detail
    .getByRole('button', { name: 'Use as My Default', exact: true })
    .click();
  await expect(detail.getByRole('alert')).toContainText(
    'changed in another window',
  );
  await detail
    .getByRole('button', { name: 'Refresh Access', exact: true })
    .click();
  await expect(detail).toContainText('Your default');
  await panel.getByRole('button', { name: 'Refresh', exact: true }).click();
  await selectRunner(page, runners[0]);
  await detail.getByRole('tab', { name: 'Access', exact: true }).click();
  await detail
    .getByRole('button', { name: 'Use as My Default', exact: true })
    .click();
  await expect(detail).toContainText('Your default');
  expect(writes).toBe(2);
});

test('Runner Access grants only the selected machine and keeps management private to its owner', async ({
  page,
}, info) => {
  const notify = await fixtureNotifications(page);
  await mockRunners(page);
  await signIn(page);
  const user = await mockMemberRole(page);
  const owned = {
    ...runners[0],
    ownerUserId: user.id,
    teamShared: false,
  };
  const other = {
    ...runners[1],
    ownerUserId: 'other-owner',
    teamShared: false,
  };
  await page.route('**/api/runners', (route) =>
    route.fulfill({ json: { runners: [owned, other] } }),
  );
  let agentStatus = 200;
  await page.route('**/api/agents', (route) =>
    agentStatus !== 200
      ? route.fulfill({
          status: agentStatus,
          json: { error: 'Agent catalog unavailable' },
        })
      : route.fulfill({
          json: {
            agents: [
              {
                id: 'guest-agent',
                name: 'Shared Researcher',
                handle: 'shared-researcher',
                ownerUserId: 'other-owner',
                access: 'read',
                enabled: true,
                revision: 1,
                instructions: '',
                icon: 'agent',
                createdAt: '',
                updatedAt: '',
              },
            ],
          },
        }),
  );
  let grantStatus = 200;
  const grants: string[] = [];
  const changes: { method: string; path: string }[] = [];
  let grantReads = 0;
  await page.route(`**/api/runners/${owned.id}/agents`, (route) => {
    grantReads++;
    return grantStatus !== 200
      ? route.fulfill({
          status: grantStatus,
          json: { error: `Grant read ${grantStatus}` },
        })
      : route.fulfill({ json: { agentIds: grants } });
  });
  await page.route(`**/api/runners/${owned.id}/agents/guest-agent`, (route) => {
    const method = route.request().method();
    changes.push({ method, path: new URL(route.request().url()).pathname });
    if (method === 'PUT') grants.push('guest-agent');
    else {
      grants.splice(0);
      return route.abort('failed');
    }
    return route.fulfill({ json: { agentIds: grants } });
  });
  await page.reload();
  await openApp(page, 'Runners');
  const detail = runnerDetail(page);
  await selectRunner(page, other);
  await detail.getByRole('tab', { name: 'Access', exact: true }).click();
  await expect(
    detail.getByRole('button', { name: 'Runner actions', exact: true }),
  ).toHaveCount(0);
  await expect(
    detail.getByRole('checkbox', {
      name: 'Allow all Agents',
      exact: true,
    }),
  ).toHaveCount(0);
  await expect(
    detail.getByRole('button', { name: 'Use as My Default', exact: true }),
  ).toHaveCount(0);
  await selectRunner(page, owned);
  await detail.getByRole('tab', { name: 'Access', exact: true }).click();
  await expect(
    detail.getByRole('button', { name: 'Use as My Default', exact: true }),
  ).toBeVisible();
  await expect(
    detail.getByRole('button', { name: 'Use as Team Default', exact: true }),
  ).toHaveCount(0);
  const grant = detail.getByRole('checkbox', {
    name: 'Shared Researcher',
    exact: true,
  });
  await expect(grant).not.toBeChecked();
  await grant.click();
  await expect(grant).toBeChecked();
  await selectRunner(page, other);
  await detail.getByRole('tab', { name: 'Access', exact: true }).click();
  await expect(detail.getByRole('checkbox')).toHaveCount(0);
  await selectRunner(page, owned);
  await detail.getByRole('tab', { name: 'Access', exact: true }).click();
  await expect(grant).toBeChecked();
  await detail.getByRole('tab', { name: 'Overview' }).click();
  const hiddenReads = grantReads;
  const changed = page.waitForResponse(
    (response) => new URL(response.url()).pathname === '/api/runners',
  );
  await notify('runner.updated', '', owned.id);
  await changed;
  expect(grantReads).toBe(hiddenReads);
  await detail.getByRole('tab', { name: 'Access', exact: true }).click();
  await expect(grant).toBeChecked();
  grantStatus = 503;
  await notify('runner.updated', '', owned.id);
  const refresh = detail.getByRole('button', { name: 'Refresh Access' });
  await expect(
    detail.getByText('Grant read 503', { exact: false }),
  ).toBeVisible();
  await expect(grant).toBeChecked();
  grantStatus = 403;
  await refresh.click();
  await expect(
    detail.getByText('Grant read 403', { exact: false }),
  ).toBeVisible();
  await expect(grant).toHaveCount(0);
  grantStatus = 200;
  await refresh.click();
  await expect(grant).toBeChecked();
  agentStatus = 403;
  await notify('agent.updated', '', 'guest-agent');
  await expect(
    detail.getByText('Agent catalog unavailable', { exact: false }),
  ).toBeVisible();
  await expect(grant).toHaveCount(0);
  agentStatus = 200;
  await refresh.click();
  await expect(grant).toBeChecked();
  if (['chromium', 'touch'].includes(info.project.name))
    await runnerApp(page).screenshot({
      path: info.outputPath('runners-access.png'),
    });
  await grant.click();
  await expect(detail.getByRole('alert')).toContainText(
    'Cannot reach the desktop server',
  );
  await expect(grant).toBeChecked();
  await refresh.click();
  await expect(grant).not.toBeChecked();
  expect(changes).toEqual([
    { method: 'PUT', path: `/api/runners/${owned.id}/agents/guest-agent` },
    { method: 'DELETE', path: `/api/runners/${owned.id}/agents/guest-agent` },
  ]);
});

test('Runner reconnect between pointer down and up keeps the import action stationary and submits once', async ({
  page,
}, info) => {
  await mockRunners(page);
  let online = false;
  let runnerReads = 0;
  await page.route('**/api/runners', (route) => {
    runnerReads++;
    return route.fulfill({
      json: {
        runners: runners.map((runner, index) =>
          index === 0 ? { ...runner, online } : runner,
        ),
      },
    });
  });
  const requests: SourceImportInput[] = [];
  const value: SourceImport = {
    id: 'pointer-import',
    runnerId: runners[0].id,
    sourceId: 'source-notes',
    sourceAlias: 'Team Notes',
    roomName: 'Pointer import',
    status: 'queued',
    createdAt: '2026-10-29T12:00:00Z',
    updatedAt: '2026-10-29T12:00:00Z',
  };
  await page.route('**/api/source-imports', (route) => {
    if (route.request().method() === 'GET')
      return route.fulfill({ json: { sourceImports: [] } });
    requests.push(route.request().postDataJSON() as SourceImportInput);
    return route.fulfill({ json: { sourceImport: value } });
  });
  await page.route('**/api/source-imports/pointer-import', (route) =>
    route.fulfill({ json: { sourceImport: value } }),
  );
  await signIn(page);
  await openApp(page, 'Files');
  const panel = await openImport(page);
  await panel
    .getByLabel('Source Runner', { exact: true })
    .selectOption(runners[0].id);
  await panel
    .getByLabel('Registered directory', { exact: true })
    .selectOption('source-notes');
  await panel
    .getByLabel('New Room name', { exact: true })
    .fill('Pointer import');
  await expect(
    panel.getByText('This snapshot will wait until the Runner reconnects.', {
      exact: true,
    }),
  ).toBeVisible();
  const button = panel.getByRole('button', {
    name: 'Import Snapshot',
    exact: true,
  });
  const before = (await button.boundingBox())!;
  await page.mouse.move(
    before.x + before.width / 2,
    before.y + before.height / 2,
  );
  await page.mouse.down();
  try {
    online = true;
    const previousReads = runnerReads;
    const response = await mutate(page, '/rooms', {
      name: `pointer-status-${info.project.name}`,
    });
    expect(response.ok()).toBe(true);
    await expect.poll(() => runnerReads).toBeGreaterThan(previousReads);
    await expect(
      panel.getByText('This snapshot will wait until the Runner reconnects.', {
        exact: true,
      }),
    ).toHaveCount(0);
    const after = (await button.boundingBox())!;
    expect(Math.abs(after.y - before.y)).toBeLessThan(1);
    await expect(
      panel.getByLabel('New Room name', { exact: true }),
    ).toHaveValue('Pointer import');
  } finally {
    await page.mouse.up();
  }
  await expect(panel.getByRole('status')).toContainText('Waiting for Runner');
  expect(requests).toHaveLength(1);
  expect(requests[0]).toMatchObject({
    runnerId: runners[0].id,
    sourceId: 'source-notes',
    roomName: 'Pointer import',
  });
});

test('Runner imports recover an uncertain receipt after closing the panel and cancel without losing identity', async ({
  page,
}, info) => {
  await mockRunners(page);
  await signIn(page);
  await createRoom(page, `runner-import-${info.project.name}`);
  const requests: SourceImportInput[] = [];
  let value: SourceImport = {
    id: 'ui-import',
    runnerId: runners[0].id,
    sourceId: 'source-notes',
    sourceAlias: 'Team Notes',
    roomName: 'Imported notes',
    status: 'capturing',
    createdAt: '2026-10-28T10:00:00Z',
    updatedAt: '2026-10-28T10:00:00Z',
  };
  await page.route('**/api/source-imports', async (route) => {
    if (route.request().method() === 'GET')
      return route.fulfill({ json: { sourceImports: [] } });
    requests.push(route.request().postDataJSON() as SourceImportInput);
    if (requests.length === 1)
      return route.fulfill({
        status: 503,
        json: {
          error: 'The receipt connection was interrupted.',
          code: 'unavailable',
        },
      });
    await route.fulfill({ json: { sourceImport: value } });
  });
  await page.route('**/api/source-imports/ui-import', (route) =>
    route.fulfill({ json: { sourceImport: value } }),
  );
  await page.route('**/api/source-imports/ui-import/cancel', (route) => {
    value = {
      ...value,
      status: 'cancelled',
      updatedAt: '2026-10-28T10:00:01Z',
    };
    return route.fulfill({ json: { sourceImport: value } });
  });
  await openApp(page, 'Files');
  const title = library(page).locator('.p9-window-title');
  await expect(title).toHaveText(/.+ — Files$/);
  const originalTitle = (await title.textContent())!;
  let panel = await openImport(page);
  await expect(
    panel.getByRole('group', { name: 'Directory snapshot', exact: true }),
  ).toBeVisible();
  await panel
    .getByLabel('Source Runner', { exact: true })
    .selectOption(runners[0].id);
  await panel
    .getByLabel('Registered directory', { exact: true })
    .selectOption('source-notes');
  await panel
    .getByLabel('New Room name', { exact: true })
    .fill('Imported notes');
  await expect(panel).toContainText('original directory stays unchanged');
  await panel
    .getByRole('button', { name: 'Import Snapshot', exact: true })
    .click();
  await expect(panel.getByRole('alert')).toContainText(
    'receipt connection was interrupted',
  );
  await panel
    .getByRole('button', { name: 'Back to Files', exact: true })
    .click();
  await expect(title).toHaveText(originalTitle);
  panel = await openImport(page);
  await panel
    .getByRole('button', { name: 'Check Import Receipt', exact: true })
    .click();
  await expect(panel.getByRole('status')).toContainText('Capturing snapshot');
  expect(requests).toHaveLength(2);
  expect(requests[1]).toEqual(requests[0]);
  expect(requests[0]).toMatchObject({
    sourceId: 'source-notes',
    expectedSourceRevision: 'source-config-4',
    roomName: 'Imported notes',
  });
  expect(requests[0]).not.toHaveProperty('sourcePath');
  await panel
    .getByRole('button', { name: 'Cancel Import', exact: true })
    .click();
  await expect(panel.getByRole('status')).toContainText('Import cancelled');
  await expect(
    panel.getByRole('button', { name: 'Import Another Snapshot', exact: true }),
  ).toBeEnabled();
});

for (const late of ['accepted', 'rejected'] as const) {
  test(`a late ${late} import response preserves a newer frozen request`, async ({
    page,
  }, info) => {
    await mockRunners(page);
    await signIn(page);
    const arrived = deferred(),
      release = deferred();
    const secondArrived = deferred(),
      confirmSecond = deferred();
    const requests: SourceImportInput[] = [];
    const first: SourceImport = {
      id: 'first-import',
      runnerId: runners[0].id,
      sourceId: 'source-notes',
      sourceAlias: 'Team Notes',
      roomName: 'First snapshot',
      status: 'cancelled',
      createdAt: '2026-10-28T10:00:00Z',
      updatedAt: '2026-10-28T10:00:01Z',
    };
    const second: SourceImport = {
      ...first,
      id: 'second-import',
      roomName: 'Second snapshot',
      status: 'capturing',
    };
    await page.route('**/api/source-imports/second-import', (route) =>
      route.fulfill({ json: { sourceImport: second } }),
    );
    await page.route('**/api/source-imports/first-import', (route) =>
      route.fulfill({ json: { sourceImport: first } }),
    );
    await page.route('**/api/source-imports', async (route) => {
      if (route.request().method() === 'GET')
        return route.fulfill({ json: { sourceImports: [] } });
      requests.push(route.request().postDataJSON());
      if (requests.length === 1) {
        arrived.release();
        await release.promise;
        if (late === 'rejected')
          return route.fulfill({
            status: 409,
            json: {
              code: 'source_unavailable',
              error: 'Source was unavailable.',
            },
          });
      } else if (requests.length === 3) {
        secondArrived.release();
        await confirmSecond.promise;
        return route.fulfill({ json: { sourceImport: second } });
      } else if (requests.length === 4)
        return route.fulfill({
          status: 409,
          json: {
            code: 'revision_conflict',
            error: 'Source revision changed.',
          },
        });
      return route.fulfill({ json: { sourceImport: first } });
    });
    await openApp(page, 'Files');
    let panel = await openImport(page);
    await panel
      .getByLabel('Source Runner', { exact: true })
      .selectOption(runners[0].id);
    await panel
      .getByLabel('Registered directory', { exact: true })
      .selectOption('source-notes');
    await panel.getByLabel('New Room name').fill(first.roomName);
    await panel
      .getByRole('button', { name: 'Import Snapshot', exact: true })
      .click();
    await arrived.promise;
    await panel.getByRole('button', { name: 'Back to Files' }).click();
    panel = await openImport(page);
    await panel.getByRole('button', { name: 'Check Import Receipt' }).click();
    await panel
      .getByRole('button', { name: 'Import Another Snapshot' })
      .click();
    expect(requests[1]).toEqual(requests[0]);
    await panel.getByLabel('New Room name').fill('Second snapshot');
    await panel
      .getByRole('button', { name: 'Import Snapshot', exact: true })
      .click();
    await secondArrived.promise;
    if (info.project.name === 'firefox')
      await page.setViewportSize({ width: 1024, height: 480 });
    const lateReply = page.waitForResponse(
      (response) =>
        response.url().endsWith('/api/source-imports') &&
        response.request().method() === 'POST',
    );
    release.release();
    await (await lateReply).finished();
    await panel.getByRole('button', { name: 'Back to Files' }).click();
    panel = await openImport(page);
    await expect(
      panel.getByRole('heading', { name: 'Second snapshot' }),
    ).toBeVisible();
    await library(page).screenshot({
      path: info.outputPath('retained-second-import.png'),
    });
    await panel.getByRole('button', { name: 'Check Import Receipt' }).click();
    await expect.poll(() => requests.length).toBe(4);
    expect(requests[3]).toEqual(requests[2]);
    expect(requests[2].requestId).not.toBe(requests[0].requestId);
    await expect(panel.getByRole('alert')).toContainText(
      'Source revision changed.',
    );
    await expect(
      panel.getByRole('button', { name: 'Check Import Receipt' }),
    ).toBeEnabled();
    confirmSecond.release();
    await expect(panel.getByRole('status')).toHaveText('Capturing snapshot');
    await expect(
      panel.getByRole('heading', { name: second.roomName }),
    ).toBeVisible();
    expect(requests).toHaveLength(4);
  });
}

test('an admitted import can be cancelled while its receipt check is still pending', async ({
  page,
}, info) => {
  await mockRunners(page);
  await signIn(page);
  if (info.project.name === 'firefox')
    await page.setViewportSize({ width: 1024, height: 480 });
  const requests: Route[] = [];
  const cancels: Route[] = [];
  const admitted: SourceImport = {
    id: 'accepted-before-replay',
    runnerId: runners[0].id,
    sourceId: 'source-notes',
    sourceAlias: 'Team Notes',
    roomName: 'Cancellable snapshot',
    status: 'queued',
    createdAt: '2026-10-28T10:00:00Z',
    updatedAt: '2026-10-28T10:00:00Z',
  };
  await page.route('**/api/source-imports', (route) => {
    if (route.request().method() === 'POST') requests.push(route);
    else return route.fulfill({ json: { sourceImports: [] } });
  });
  await page.route('**/api/source-imports/accepted-before-replay', (route) =>
    route.fulfill({ json: { sourceImport: admitted } }),
  );
  await page.route('**/api/source-imports/*/cancel', (route) => {
    cancels.push(route);
  });
  await openApp(page, 'Files');
  let panel = await openImport(page);
  await panel.getByLabel('Source Runner').selectOption(runners[0].id);
  await panel.getByLabel('Registered directory').selectOption('source-notes');
  await panel.getByLabel('New Room name').fill(admitted.roomName);
  await panel
    .getByRole('button', { name: 'Import Snapshot', exact: true })
    .click();
  await expect.poll(() => requests.length).toBe(1);
  await panel.getByRole('button', { name: 'Back to Files' }).click();
  panel = await openImport(page);
  await panel.getByRole('button', { name: 'Check Import Receipt' }).click();
  await expect.poll(() => requests.length).toBe(2);
  expect(requests[1].request().postDataJSON()).toEqual(
    requests[0].request().postDataJSON(),
  );
  await requests[0].fulfill({ json: { sourceImport: admitted } });
  await expect(panel.getByRole('status')).toHaveText('Waiting for Runner');
  const cancel = panel.getByRole('button', {
    name: 'Cancel Import',
    exact: true,
  });
  await expect(cancel).toBeEnabled();
  await library(page).screenshot({
    path: info.outputPath('cancel-during-receipt-check.png'),
  });
  await cancel.click();
  await expect.poll(() => cancels.length).toBe(1);
  expect(new URL(cancels[0].request().url()).pathname).toBe(
    '/api/source-imports/accepted-before-replay/cancel',
  );
  await requests[1].fulfill({
    status: 503,
    json: { code: 'unavailable', error: 'Confirmation unavailable.' },
  });
  await expect(panel.getByRole('button', { name: 'Stopping…' })).toBeDisabled();
  await cancels[0].fulfill({
    json: {
      sourceImport: {
        ...admitted,
        status: 'cancelled',
        updatedAt: '2026-10-28T10:01:00Z',
      },
    },
  });
  await expect(panel.getByRole('status')).toHaveText('Import cancelled');
  expect(cancels).toHaveLength(1);
});

for (const reopened of ['before', 'after'] as const) {
  test(`a Room name refusal restores an editable draft when reopened ${reopened} the reply`, async ({
    page,
  }, info) => {
    await mockRunners(page);
    await signIn(page);
    if (info.project.name === 'firefox')
      await page.setViewportSize({ width: 1024, height: 480 });
    const history: SourceImport = {
      id: 'older-snapshot',
      runnerId: runners[1].id,
      sourceId: 'archive',
      sourceAlias: 'Archive',
      roomName: 'Past Room',
      status: 'queued',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:01Z',
    };
    const denied = 'Import status permission was withdrawn.';
    await page.route('**/api/source-imports/older-snapshot', (route) =>
      reopened === 'after'
        ? route.fulfill({ status: 403, json: { error: denied } })
        : route.fulfill({ json: { sourceImport: history } }),
    );
    const cancellations: string[] = [];
    await page.route('**/api/source-imports/*/cancel', (route) => {
      cancellations.push(new URL(route.request().url()).pathname);
      return route.fulfill({
        json: {
          sourceImport: {
            ...history,
            status: 'cancelled',
            updatedAt: '2026-01-01T00:01:00Z',
          },
        },
      });
    });
    const requests: Route[] = [];
    await page.route('**/api/source-imports', (route) => {
      if (route.request().method() === 'POST') requests.push(route);
      else return route.fulfill({ json: { sourceImports: [history] } });
    });
    await openApp(page, 'Files');
    let panel = await openImport(page);
    await panel.getByLabel('Source Runner').selectOption(runners[0].id);
    await panel.getByLabel('Registered directory').selectOption('source-notes');
    await panel.getByLabel('New Room name').fill('Existing Room');
    await panel
      .getByRole('button', { name: 'Import Snapshot', exact: true })
      .click();
    await expect.poll(() => requests.length).toBe(1);
    await panel.getByRole('button', { name: 'Back to Files' }).click();
    if (reopened === 'before') panel = await openImport(page);
    const response = page.waitForResponse(
      (r) => r.url().endsWith('/api/source-imports') && r.status() === 409,
    );
    const refusal = 'A Room already uses this name.';
    await requests[0].fulfill({
      status: 409,
      json: { code: 'name_conflict', error: refusal },
    });
    await (await response).finished();
    if (reopened === 'after') panel = await openImport(page);
    await expect(panel.getByLabel('New Room name')).toHaveValue(
      'Existing Room',
    );
    await expect(panel.getByLabel('Source Runner')).toHaveValue(runners[0].id);
    await expect(panel.getByLabel('Registered directory')).toHaveValue(
      'source-notes',
    );
    await expect(panel.getByRole('alert')).toHaveText(refusal);
    await library(page).screenshot({
      path: info.outputPath('editable-name-refusal.png'),
    });
    await panel.getByLabel('New Room name').fill('Corrected name');
    await panel.getByText('Recent imports', { exact: true }).click();
    await panel.getByRole('button', { name: 'View Import' }).click();
    const historyTitle = panel.getByRole('heading', { name: history.roomName });
    const cancel = panel.getByRole('button', { name: 'Cancel Import' });
    await expect(panel.getByText(refusal, { exact: true })).toHaveCount(0);
    if (reopened === 'before') {
      await expect(historyTitle).toBeVisible();
      await expect(panel.getByRole('status')).toHaveText('Waiting for Runner');
      await cancel.click();
      await expect(panel.getByRole('status')).toHaveText('Import cancelled');
      expect(cancellations).toEqual([
        '/api/source-imports/older-snapshot/cancel',
      ]);
      await library(page).screenshot({
        path: info.outputPath('inspect-import-with-draft.png'),
      });
      await panel.getByRole('button', { name: 'Back to Import Draft' }).click();
    } else {
      await expect(panel.getByRole('alert')).toContainText(denied);
      await expect(historyTitle).toHaveCount(0);
      await expect(cancel).toHaveCount(0);
      expect(cancellations).toEqual([]);
      await panel.getByRole('button', { name: 'Back to Files' }).click();
      panel = await openImport(page);
    }
    await expect(panel.getByLabel('New Room name')).toHaveValue(
      'Corrected name',
    );
    await expect(panel.getByLabel('Source Runner')).toHaveValue(runners[0].id);
    await expect(panel.getByLabel('Registered directory')).toHaveValue(
      'source-notes',
    );
    await expect(panel.getByRole('alert')).toHaveText(refusal);
    await library(page).screenshot({
      path: info.outputPath('restored-draft-after-history.png'),
    });
    await page.route('**/api/runners/*/sources', (route) =>
      route.fulfill({
        json: {
          sources: [
            {
              id: 'source-notes',
              alias: 'Team Notes',
              revision: 'refreshed-after-refusal',
              available: true,
            },
          ],
        },
      }),
    );
    await page.reload();
    await openApp(page, 'Files');
    panel = await openImport(page);
    await expect(panel.getByLabel('New Room name')).toHaveValue(
      'Corrected name',
    );
    await expect(panel.getByRole('alert')).toHaveText(refusal);
    await panel
      .getByRole('button', { name: 'Import Snapshot', exact: true })
      .click();
    await expect.poll(() => requests.length).toBe(2);
    const original = requests[0].request().postDataJSON(),
      corrected = requests[1].request().postDataJSON();
    expect(corrected).toEqual({
      ...original,
      requestId: expect.any(String),
      roomName: 'Corrected name',
      expectedSourceRevision: 'refreshed-after-refusal',
    });
    expect(corrected.requestId).not.toBe(original.requestId);
    await requests[1].fulfill({
      status: 503,
      json: { code: 'unavailable', error: 'Receipt not confirmed.' },
    });
    await expect(
      panel.getByRole('button', { name: 'Check Import Receipt' }),
    ).toBeEnabled();
    await expect(panel.getByRole('alert')).not.toContainText(refusal);
  });
}

test('overlapping name refusals reopen the draft when the original import replies last', async ({
  page,
}) => {
  await mockRunners(page);
  await signIn(page);
  const pending: Route[] = [];
  await page.route('**/api/source-imports', (route) => {
    if (route.request().method() === 'POST') pending.push(route);
    else return route.fulfill({ json: { sourceImports: [] } });
  });
  await openApp(page, 'Files');
  let panel = await openImport(page);
  await panel
    .getByLabel('Source Runner', { exact: true })
    .selectOption(runners[0].id);
  await panel
    .getByLabel('Registered directory', { exact: true })
    .selectOption('source-notes');
  await panel.getByLabel('New Room name').fill('Existing Room');
  await panel
    .getByRole('button', { name: 'Import Snapshot', exact: true })
    .click();
  await expect.poll(() => pending.length).toBe(1);
  await panel.getByRole('button', { name: 'Back to Files' }).click();
  panel = await openImport(page);
  await panel.getByRole('button', { name: 'Check Import Receipt' }).click();
  await expect.poll(() => pending.length).toBe(2);
  const denied = {
    status: 409,
    json: { code: 'name_conflict', error: 'A Room already uses this name.' },
  };
  await pending[1].fulfill(denied);
  await expect(panel.getByRole('alert')).toContainText(denied.json.error);
  await expect(
    panel.getByRole('button', { name: 'Check Import Receipt' }),
  ).toBeEnabled();
  await pending[0].fulfill(denied);
  await expect(panel.getByLabel('New Room name')).toHaveValue('Existing Room');
  await panel.getByLabel('New Room name').fill('Corrected name');
  await expect(
    panel.getByRole('button', { name: 'Import Snapshot', exact: true }),
  ).toBeEnabled();
  expect(pending).toHaveLength(2);
});

for (const remount of [false, true]) {
  test(`rejected import revisions wait for a fresh source catalog in the ${remount ? 'reopened' : 'mounted'} replay panel`, async ({
    page,
  }) => {
    await mockRunners(page);
    await signIn(page);
    const source = {
      id: 'source-notes',
      alias: 'Team Notes',
      revision: 'initial-revision',
      available: true,
    };
    const reads: Route[] = [];
    let holdSources = false;
    await page.route('**/api/runners/*/sources', (route) => {
      if (holdSources) reads.push(route);
      else return route.fulfill({ json: { sources: [source] } });
    });
    const pending: Route[] = [];
    await page.route('**/api/source-imports', (route) => {
      if (route.request().method() === 'POST') pending.push(route);
      else return route.fulfill({ json: { sourceImports: [] } });
    });
    await openApp(page, 'Files');
    let panel = await openImport(page);
    await panel
      .getByLabel('Source Runner', { exact: true })
      .selectOption(runners[0].id);
    await panel
      .getByLabel('Registered directory', { exact: true })
      .selectOption(source.id);
    await panel.getByLabel('New Room name').fill('Import from changed source');
    const submit = panel.getByRole('button', {
      name: 'Import Snapshot',
      exact: true,
    });
    await submit.click();
    await expect.poll(() => pending.length).toBe(1);
    holdSources = true;
    await panel.getByRole('button', { name: 'Back to Files' }).click();
    panel = await openImport(page);
    await panel.getByRole('button', { name: 'Check Import Receipt' }).click();
    await expect.poll(() => pending.length).toBe(2);
    const refused = {
      status: 409,
      json: {
        code: 'revision_conflict',
        error: 'The approved source changed. Refresh before importing.',
      },
    };
    await pending[1].fulfill(refused);
    await expect(panel.getByRole('alert')).toContainText(refused.json.error);
    if (remount) {
      await panel.getByRole('button', { name: 'Back to Files' }).click();
      panel = await openImport(page);
    }
    await pending[0].fulfill(refused);
    await expect.poll(() => reads.length).toBeGreaterThan(0);
    await expect(panel.getByLabel('Registered directory')).toBeDisabled();
    await expect(submit).toBeDisabled();
    source.revision = 'fresh-revision';
    holdSources = false;
    for (const read of reads)
      await read.fulfill({ json: { sources: [source] } });
    await expect(submit).toBeEnabled();
    await submit.click();
    await expect.poll(() => pending.length).toBe(3);
    const inputs = pending.map((route) => route.request().postDataJSON());
    expect(inputs[1]).toEqual(inputs[0]);
    expect(inputs[2]).toMatchObject({
      ...inputs[0],
      requestId: expect.any(String),
      expectedSourceRevision: source.revision,
    });
    expect(inputs[2].requestId).not.toBe(inputs[0].requestId);
    await pending[2].fulfill({
      status: 503,
      json: { code: 'unavailable', error: 'Receipt unknown.' },
    });
  });
}

for (const outcome of ['accepted', 'rejected', 'name-refused'] as const) {
  test(`an import ${outcome} after an account switch updates only its submitter`, async ({
    page,
  }) => {
    await signIn(page);
    const invite = await mutate(page, '/team/invites', {});
    expect(invite.ok()).toBe(true);
    const { token } = await invite.json();
    const ownerCookies = await page.context().cookies();
    await page.context().clearCookies();
    const member = {
      username: `import-${randomUUID().slice(0, 8)}`,
      name: 'Import submitter',
      password: 'A private import test password',
    };
    const joined = await mutate(page, '/auth/accept-invite', {
      token,
      ...member,
    });
    expect(joined.ok()).toBe(true);
    const { user } = await joined.json();
    const memberCookies = await page.context().cookies();
    // Switch between real fixture sessions without revoking the suite's shared
    // owner cookie or spending the server's login limiter on repeated switches.
    await page.route('**/api/auth/logout', async (route) => {
      await page.context().clearCookies();
      return route.fulfill({ json: {} });
    });
    await page.route('**/api/auth/login', async (route) => {
      const { username } = route.request().postDataJSON();
      expect([owner.username, member.username]).toContain(username);
      await page
        .context()
        .addCookies(username === owner.username ? ownerCookies : memberCookies);
      const status = await page.request.get('/api/auth/status');
      expect(status.ok()).toBe(true);
      return route.fulfill({ json: await status.json() });
    });
    await mockRunners(page);
    await page.route('**/api/runners', (route) =>
      route.fulfill({
        json: { runners: [{ ...runners[0], ownerUserId: user.id }] },
      }),
    );
    const record: SourceImport = {
      id: 'account-import',
      runnerId: runners[0].id,
      sourceId: 'source-notes',
      sourceAlias: 'Team Notes',
      roomName: 'Submitter snapshot',
      status: 'capturing',
      createdAt: '2026-10-28T10:00:00Z',
      updatedAt: '2026-10-28T10:00:01Z',
    };
    await page.route('**/api/source-imports/account-import', (route) =>
      route.fulfill({ json: { sourceImport: record } }),
    );
    const arrived = deferred(),
      release = deferred();
    let submits = 0;
    await page.route('**/api/source-imports', async (route) => {
      if (route.request().method() === 'GET')
        return route.fulfill({ json: { sourceImports: [] } });
      submits++;
      arrived.release();
      await release.promise;
      if (outcome === 'accepted')
        return route.fulfill({ json: { sourceImport: record } });
      return route.fulfill({
        status: 409,
        json:
          outcome === 'name-refused'
            ? { code: 'name_conflict', error: 'A Room already uses this name.' }
            : { code: 'source_unavailable', error: 'Source was unavailable.' },
      });
    });
    await page.reload();
    await openApp(page, 'Files');
    let panel = await openImport(page);
    await panel
      .getByLabel('Source Runner', { exact: true })
      .selectOption(runners[0].id);
    await panel
      .getByLabel('Registered directory', { exact: true })
      .selectOption('source-notes');
    await panel.getByLabel('New Room name').fill(record.roomName);
    await panel
      .getByRole('button', { name: 'Import Snapshot', exact: true })
      .click();
    await arrived.promise;

    async function switchTo(account: { username: string; password: string }) {
      await switchAccount(page, account);
      await openApp(page, 'Files');
      return openImport(page);
    }

    panel = await switchTo(owner);
    await expect(panel.getByLabel('New Room name')).toHaveValue('');
    const privateReads: string[] = [];
    page.on('request', (request) => {
      if (
        request.url().endsWith('/sources') ||
        request.url().endsWith('/source-imports/account-import')
      )
        privateReads.push(new URL(request.url()).pathname);
    });
    release.release();
    const receiptKey = `camp:source-import:${user.id}`;
    await expect
      .poll(() =>
        page.evaluate((key) => {
          const record = JSON.parse(sessionStorage.getItem(key) || 'null');
          return record?.draft?.roomName ?? record?.importId ?? record;
        }, receiptKey),
      )
      .toBe(
        outcome === 'accepted'
          ? record.id
          : outcome === 'name-refused'
            ? record.roomName
            : null,
      );
    await panel.getByRole('button', { name: 'Back to Files' }).click();
    panel = await openImport(page);
    await expect(panel.getByLabel('New Room name')).toHaveValue('');
    await expect(
      panel.getByRole('button', { name: 'Cancel Import' }),
    ).toHaveCount(0);
    await expect(
      panel.getByText('A Room already uses this name.', { exact: true }),
    ).toHaveCount(0);
    expect(privateReads).toEqual([]);
    panel = await switchTo(member);
    if (outcome === 'accepted') {
      await expect(
        panel.getByRole('heading', { name: record.roomName }),
      ).toBeVisible();
      await expect(panel.getByRole('status')).toHaveText('Capturing snapshot');
      await expect(
        panel.getByRole('button', { name: 'Cancel Import' }),
      ).toBeEnabled();
    } else if (outcome === 'name-refused') {
      await expect(panel.getByLabel('New Room name')).toHaveValue(
        record.roomName,
      );
      await expect(panel.getByLabel('Registered directory')).toHaveValue(
        record.sourceId,
      );
      await expect(panel.getByRole('alert')).toHaveText(
        'A Room already uses this name.',
      );
    } else await expect(panel.getByLabel('New Room name')).toHaveValue('');
    expect(submits).toBe(1);
  });
}

test('Runner onboarding reports observed readiness and explicitly sends the first task through a shared Agent', async ({
  page,
}, info) => {
  await mockRunners(page);
  await signIn(page);
  const room = await createRoom(page, `first-runner-task-${info.project.name}`);
  const { user } = await (await page.request.get('/api/auth/status')).json();
  const runner: Runner = {
    ...runners[0],
    ownerUserId: user.id,
    online: true,
    modelConfigured: true,
    modelCheckedAt: '2026-10-28T10:00:00Z',
    capabilities: {
      ...runners[0].capabilities,
      readiness: {
        ready: true,
        checkedAt: '2026-10-28T10:00:00Z',
        checks: [
          { id: 'execution', label: 'Isolated execution', status: 'passed' },
        ],
      },
    },
  };
  await page.route('**/api/runners', (route) =>
    route.fulfill({ json: { runners: [runner] } }),
  );
  const requests: { path: string; body: Record<string, unknown> }[] = [];
  let createdAgent: Agent | undefined;
  await page.route('**/api/agents', async (route) => {
    if (route.request().method() === 'GET')
      return route.fulfill({
        json: { agents: createdAgent ? [createdAgent] : [] },
      });
    const body = route.request().postDataJSON();
    requests.push({ path: 'agent', body });
    createdAgent = {
      ...body,
      id: 'first-task-agent',
      ownerUserId: user.id,
      revision: 1,
      createdAt: '',
      updatedAt: '',
    };
    return route.abort();
  });
  await page.route(
    `**/api/rooms/${room.id}/members/first-task-agent`,
    (route) => {
      requests.push({ path: 'share', body: route.request().postDataJSON() });
      return route.fulfill({ json: { ok: true } });
    },
  );
  await page.route(`**/api/rooms/${room.id}/messages`, (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    requests.push({ path: 'send', body: route.request().postDataJSON() });
    if (requests.filter((item) => item.path === 'send').length === 1)
      return route.abort();
    return route.fulfill({ json: { runs: [] } });
  });
  await openApp(page, 'Runners');
  const app = page.locator('[data-window-id="runners:main"]');
  const detail = runnerDetail(page);
  await expect(detail.getByText('Ready', { exact: true })).toBeVisible();
  await expect(detail).toContainText('Configured on Server');
  await detail.getByRole('tab', { name: 'Diagnostics', exact: true }).click();
  await expect(detail).toContainText(
    'No verified native work recorded for this Runner.',
  );
  await expect(
    detail.getByRole('button', { name: 'View Successful Task', exact: true }),
  ).toHaveCount(0);
  await detail.getByRole('tab', { name: 'Overview', exact: true }).click();
  const readiness = app.getByRole('region', {
    name: 'Linux Studio readiness',
    exact: true,
  });
  expect(requests).toEqual([]);
  if (['chromium', 'touch'].includes(info.project.name))
    await app.screenshot({
      path: info.outputPath('runners-overview-native.png'),
    });
  await expect(
    readiness.getByRole('heading', { name: 'Agent work' }),
  ).toBeVisible();
  const verify = readiness.getByRole('button', {
    name: 'Verify Runner…',
    exact: true,
  });
  await verify.press('Enter');
  const sample = readiness.getByRole('form', {
    name: 'Runner verification',
    exact: true,
  });
  await expect(
    app.getByRole('button', { name: 'Connect Runner…', exact: true }),
  ).not.toHaveClass(/p9-default/);
  const sampleRoom = sample.getByLabel('Room', { exact: true });
  await expect(sampleRoom).toBeFocused();
  expect(requests).toEqual([]);
  await sample.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(verify).toBeFocused();
  await verify.click();
  await sampleRoom.selectOption(room.id);
  await expect(
    sample.getByRole('button', { name: 'Run Sample', exact: true }),
  ).toHaveClass(/p9-default/);
  await expect(readiness).toContainText('Assistant shared with this Room');
  await expect(readiness).toContainText('Uses the Server model');
  if (['chromium', 'touch'].includes(info.project.name))
    await app.screenshot({
      path: info.outputPath('runners-first-task.png'),
    });
  await readiness
    .getByRole('button', { name: 'Run Sample', exact: true })
    .click();
  await expect(readiness.getByRole('alert')).toBeVisible();
  expect(requests.map((item) => item.path)).toEqual(['agent']);
  await page.reload();
  await openApp(page, 'Runners');
  await readiness
    .getByRole('button', { name: 'Resume Verification…', exact: true })
    .click();
  await expect(readiness.getByLabel('Room', { exact: true })).toBeDisabled();
  await readiness
    .getByRole('button', { name: 'Retry Sample', exact: true })
    .click();
  await expect(readiness.getByRole('alert')).toBeVisible();
  await expect.poll(() => requests.length).toBe(3);
  runner.firstTaskSucceededAt = '2026-10-28T11:00:00Z';
  runner.firstTaskRunId = 'recorded-native-work';
  await page.reload();
  await openApp(page, 'Runners');
  await expect(readiness).toContainText('Verified by completed native work.');
  await readiness
    .getByRole('button', { name: 'Resume Verification…', exact: true })
    .click();
  await readiness
    .getByRole('button', { name: 'Retry Sample', exact: true })
    .click();
  await expect.poll(() => requests.length).toBe(5);
  expect(requests[4]).toEqual(requests[2]);

  expect(requests.map((item) => item.path)).toEqual([
    'agent',
    'share',
    'send',
    'share',
    'send',
  ]);
  expect(requests[0].body.preferredRunnerId).toBe(runner.id);
  expect(requests[2].body.recipientAgentIds).toEqual(['first-task-agent']);
  expect(requests[2].body.content).toContain('Read the file back using a tool');
});

test('Mac diagnostics show the reported native adapters without inventing LayerFS', async ({
  page,
}, info) => {
  await mockRunners(page);
  const mac: Runner = {
    ...runners[0],
    name: 'Studio Mac',
    online: true,
    capabilities: {
      executor: 'native',
      ready: true,
      slots: 1,
      platform: 'darwin/arm64',
      workspace: 'native-local',
      sandbox: 'seatbelt',
      checkpoint: 'local-capture',
      dshVersion: '0.3.0-rc.4',
    },
  };
  await page.route('**/api/runners', (route) =>
    route.fulfill({ json: { runners: [mac] } }),
  );
  await signIn(page);
  await openApp(page, 'Runners');
  const detail = runnerDetail(page);
  await detail.getByRole('tab', { name: 'Diagnostics', exact: true }).click();
  await expect(detail).toContainText('Mac native');
  await expect(detail).toContainText('Native local directory');
  await expect(detail).toContainText('Seatbelt');
  await expect(detail).toContainText('Sealed local capture');
  await expect(detail).not.toContainText('LayerFS');
  await expect(detail).toContainText(
    'No verified native work recorded for this Runner.',
  );
  if (['chromium', 'touch'].includes(info.project.name))
    await runnerApp(page).screenshot({
      path: info.outputPath('runners-mac-diagnostics.png'),
    });
});

test('Recovery storage advisories preserve execution readiness and stay read-only', async ({
  page,
}, info) => {
  await signIn(page);
  await mockRunners(page);
  const runner: Runner = {
    ...runners[0],
    name: 'Mac Studio',
    online: true,
    modelConfigured: true,
    firstTaskSucceededAt: '2026-11-01T06:00:00Z',
    capabilities: { ...runners[0].capabilities, platform: 'darwin/arm64' },
  };
  await page.route('**/api/runners', (route) =>
    route.fulfill({ json: { runners: [runner] } }),
  );
  let writes = 0;
  page.on('request', (request) => {
    if (request.url().includes('/api/runners/') && request.method() !== 'GET')
      writes++;
  });
  await openApp(page, 'Runners');
  await selectRunner(page, runner);
  await expect(runnerDetail(page)).toContainText(
    'Verified by completed native work.',
  );
  if (['chromium', 'touch'].includes(info.project.name))
    await runnerApp(page).screenshot({
      path: info.outputPath('recovery-storage-before.png'),
    });
  runner.capabilities.storage = {
    schema: 1,
    observedAt: new Date().toISOString(),
    level: 'warning',
    warnings: ['retained-budget-exceeded', 'disk-free-low'],
    logicalBytes: 12 * 2 ** 30,
    complete: true,
    freeBytes: 2 ** 30,
    retainedBudgetBytes: 10 * 2 ** 30,
    minFreeBytes: 2 * 2 ** 30,
  };
  await runnerApp(page)
    .getByRole('button', { name: 'Refresh', exact: true })
    .click();
  const storage = runnerDetail(page).getByRole('region', {
    name: 'Recovery storage',
    exact: true,
  });
  await expect(storage).toContainText('Over retained budget · Low disk space');
  await expect(storage).toContainText('12.0 GiB');
  await expect(storage).toContainText('New runs wait');
  await expect(storage).not.toContainText('camp runner');
  await expect(storage).not.toContainText('Retained budget');
  await expect(runnerDetail(page)).toContainText(
    'Verified by completed native work.',
  );
  await expect(runnerDetail(page)).not.toContainText(
    'Execution needs attention',
  );
  if (['chromium', 'touch'].includes(info.project.name))
    await runnerApp(page).screenshot({
      path: info.outputPath('recovery-storage-after.png'),
    });
  runner.online = false;
  runner.capabilities.storage = {
    ...runner.capabilities.storage,
    level: 'notice',
    warnings: ['observation-incomplete'],
    complete: false,
    freeBytes: null,
  };
  await runnerApp(page)
    .getByRole('button', { name: 'Refresh', exact: true })
    .click();
  await expect(storage).toContainText('At least 12.0 GiB');
  await expect(storage).toContainText('Free disk not observed');
  await expect(storage).toContainText('Earlier observation');
  runner.capabilities.storage = {
    ...runner.capabilities.storage,
    level: 'ok',
    warnings: [],
    complete: true,
    freeBytes: 20 * 2 ** 30,
  };
  await runnerApp(page)
    .getByRole('button', { name: 'Refresh', exact: true })
    .click();
  await expect(storage).toHaveCount(0);
  await runnerDetail(page)
    .getByRole('tab', { name: 'Diagnostics', exact: true })
    .click();
  await expect(storage).toContainText('12.0 GiB retained');
  await expect(storage).toContainText('Retained budget');
  await expect(storage).toContainText(
    './dist/camp runner status --data-dir PATH --json',
  );
  expect(writes).toBe(0);
  await page.unrouteAll({ behavior: 'wait' });
});

test('Linux diagnostics show the reported LayerFS version and execution adapters', async ({
  page,
}, info) => {
  await mockRunners(page);
  const linux: Runner = {
    ...runners[0],
    name: 'Studio Linux',
    online: true,
    capabilities: {
      executor: 'native',
      ready: false,
      reason: 'LayerFS runtime is missing.',
      platform: 'linux/amd64',
      workspace: 'layerfs',
      sandbox: 'linux-container',
      checkpoint: 'layerfs',
      layerfsVersion: '2.0.0',
    },
  };
  await page.route('**/api/runners', (r) =>
    r.fulfill({ json: { runners: [linux] } }),
  );
  await signIn(page);
  await openApp(page, 'Runners');
  const detail = runnerDetail(page);
  await expect(detail).toContainText('Check the Runner on its host machine');
  await detail.getByRole('tab', { name: 'Diagnostics', exact: true }).click();
  await expect(detail).toContainText('Linux native');
  await expect(detail).toContainText('Linux container');
  await expect(detail).toContainText('LayerFS');
  await expect(detail).toContainText('2.0.0');
  if (['chromium', 'touch'].includes(info.project.name))
    await runnerApp(page).screenshot({
      path: info.outputPath('runners-linux-diagnostics.png'),
    });
});

async function firstTaskScene(page: Page, name: string) {
  await mockRunners(page);
  await signIn(page);
  const room = await createRoom(page, name);
  const { user } = await (await page.request.get('/api/auth/status')).json();
  const machines = ['a', 'b'].map((id) => ({
    ...runners[0],
    id: `mac-${id}`,
    name: `Mac ${id.toUpperCase()}`,
    ownerUserId: user.id,
    online: true,
    modelConfigured: true,
    capabilities: {
      executor: 'native' as const,
      ready: true,
      workspace: 'native-local',
      sandbox: 'seatbelt',
    },
  }));
  await page.route('**/api/runners', (r) =>
    r.fulfill({ json: { runners: machines } }),
  );
  const agents: Agent[] = [];
  const sends: Record<string, unknown>[] = [];
  const shares: string[] = [];
  await page.route('**/api/agents', (r) => {
    if (r.request().method() === 'GET') return r.fulfill({ json: { agents } });
    const body = r.request().postDataJSON();
    const agent = {
      ...body,
      id: `sample-agent-${agents.length}`,
      ownerUserId: user.id,
      revision: 1,
      createdAt: '',
      updatedAt: '',
    };
    agents.push(agent);
    return r.fulfill({ json: { agent } });
  });
  await page.route(`**/api/rooms/${room.id}/members/*`, (r) => {
    shares.push(r.request().url());
    return r.fulfill({ json: { ok: true } });
  });
  await page.route(`**/api/rooms/${room.id}/messages`, (r) => {
    if (r.request().method() !== 'POST') return r.continue();
    sends.push(r.request().postDataJSON());
    return r.fulfill({
      json: { runs: [{ id: 'sample-run', roomId: room.id }] },
    });
  });
  await openApp(page, 'Runners');

  async function openSample() {
    const opener = runnerDetail(page).getByRole('button', {
      name: /^(Verify Runner|Resume Verification)…$/,
    });
    const form = runnerDetail(page).getByRole('form', {
      name: 'Runner verification',
      exact: true,
    });
    if (!(await form.isVisible())) await opener.click();
    if (await form.getByLabel('Room', { exact: true }).isEnabled())
      await form.getByLabel('Room', { exact: true }).selectOption(room.id);
    return form;
  }

  return { room, machines, agents, sends, shares, openSample };
}

function deferred() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

test('sample verification requires the selected Room to remain available', async ({
  page,
}, info) => {
  const notify = await fixtureNotifications(page);
  const scene = await firstTaskScene(
    page,
    `Verification Room ${info.project.name}`,
  );
  const form = await scene.openSample();
  const room = form.getByRole('combobox', { name: 'Room' });
  const run = form.getByRole('button', { name: 'Run Sample' });
  await expect(run).toBeEnabled();
  let status = 503;
  let omit = false;
  await page.route('**/api/rooms', (route) => {
    if (status !== 200)
      return route.fulfill({
        status,
        json: { error: `Room catalog ${status}` },
      });
    if (omit) return route.fulfill({ json: { rooms: [] } });
    return route.fallback();
  });
  await notify('room.updated', scene.room.id, scene.room.id);
  await expect(runnerDetail(page).getByRole('alert')).toContainText(
    'Room catalog 503',
  );
  await expect(room).toHaveValue(scene.room.id);
  const retry = runnerDetail(page).getByRole('button', { name: 'Retry Rooms' });
  status = 403;
  await retry.click();
  await expect(runnerDetail(page).getByRole('alert')).toContainText(
    'Room catalog 403',
  );
  await expect(
    room.locator('option', { hasText: scene.room.name }),
  ).toHaveCount(0);
  await expect(run).toBeDisabled();
  await form.dispatchEvent('submit');
  expect(scene.agents).toHaveLength(0);
  expect(scene.shares).toHaveLength(0);
  expect(scene.sends).toHaveLength(0);
  await runnerApp(page).screenshot({
    path: info.outputPath('denied-verification-rooms.png'),
  });
  status = 200;
  omit = true;
  await retry.click();
  await expect(
    form.getByRole('button', { name: 'Create a Room in Discussion…' }),
  ).toBeVisible();
  await expect(run).toBeDisabled();
  omit = false;
  await notify('room.updated', scene.room.id, scene.room.id);
  await expect(room).toHaveValue(scene.room.id);
  await expect(run).toBeEnabled();
});

test('Late sample preparation cannot share or navigate after switching Runners', async ({
  page,
}, info) => {
  const scene = await firstTaskScene(
    page,
    `sample-switch-${info.project.name}`,
  );
  const arrived = deferred(),
    release = deferred();
  await page.route('**/api/agents', async (route) => {
    if (route.request().method() === 'GET')
      return route.fulfill({ json: { agents: scene.agents } });
    const body = route.request().postDataJSON();
    const agent = {
      ...body,
      id: 'late-sample-agent',
      revision: 1,
      createdAt: '',
      updatedAt: '',
    };
    const { user } = await (await page.request.get('/api/auth/status')).json();
    scene.agents.push({ ...agent, ownerUserId: user.id });
    arrived.release();
    await release.promise;
    return route.fulfill({ json: { agent } });
  });
  const form = await scene.openSample();
  await form.getByRole('button', { name: 'Run Sample', exact: true }).click();
  await arrived.promise;
  await selectRunner(page, scene.machines[1]);
  release.release();
  await expect
    .poll(() =>
      page.evaluate(() =>
        Object.keys(sessionStorage)
          .filter((key) => key.endsWith(':mac-a'))
          .map((key) => JSON.parse(sessionStorage.getItem(key)!).value.agentId),
      ),
    )
    .toContain('late-sample-agent');
  await expect(runnerApp(page).locator('.p9-window-title')).toHaveText(
    'Mac B — Runners',
  );
  expect(scene.shares).toEqual([]);
  expect(scene.sends).toEqual([]);
  await selectRunner(page, scene.machines[0]);
  const resumed = await scene.openSample();
  await resumed
    .getByRole('button', { name: 'Retry Sample', exact: true })
    .click();
  await expect.poll(() => scene.sends.length).toBe(1);
  expect(scene.agents).toHaveLength(1);
  expect(scene.shares).toHaveLength(1);
});

test('Closing a sample preserves an admitted late reply without reopening Discussion or sending again', async ({
  page,
}, info) => {
  const scene = await firstTaskScene(page, `sample-close-${info.project.name}`);
  const arrived = deferred(),
    release = deferred();
  await page.route(`**/api/rooms/${scene.room.id}/messages`, async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    scene.sends.push(route.request().postDataJSON());
    arrived.release();
    await release.promise;
    return route.fulfill({
      json: { runs: [{ id: 'retained-run', roomId: scene.room.id }] },
    });
  });
  const form = await scene.openSample();
  await form.getByRole('button', { name: 'Run Sample', exact: true }).click();
  await arrived.promise;
  await form.getByRole('button', { name: 'Back', exact: true }).click();
  release.release();
  await expect
    .poll(() =>
      page.evaluate(() =>
        Object.keys(sessionStorage)
          .filter((key) => key.endsWith(':mac-a'))
          .map((key) => JSON.parse(sessionStorage.getItem(key)!).value.phase),
      ),
    )
    .toContain('admitted');
  await expect(runnerApp(page)).toHaveClass(/is-active/);
  await expect(form).toHaveCount(0);
  await scene.openSample();
  await expect(
    runnerDetail(page).getByRole('button', { name: 'Open Task', exact: true }),
  ).toBeVisible();
  expect(scene.sends).toHaveLength(1);
});

test('A proven rejected sample can start fresh while an uncertain send keeps its original body and ID', async ({
  page,
}, info) => {
  const scene = await firstTaskScene(
    page,
    `sample-recovery-${info.project.name}`,
  );
  let stage = 'rejected';
  await page.route(`**/api/rooms/${scene.room.id}/messages`, (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    scene.sends.push(route.request().postDataJSON());
    if (stage === 'uncertain') return route.abort();
    return route.fulfill({
      status: 403,
      json: { code: 'forbidden', error: 'This Room is no longer writable.' },
    });
  });
  let form = await scene.openSample();
  await form.getByRole('button', { name: 'Run Sample', exact: true }).click();
  await expect(runnerDetail(page).getByRole('alert')).toContainText(
    'no longer writable',
  );
  await form
    .getByRole('button', { name: 'Start Another Sample', exact: true })
    .click();
  await form.getByLabel('Room', { exact: true }).selectOption(scene.room.id);
  stage = 'uncertain';
  await form.getByRole('button', { name: 'Run Sample', exact: true }).click();
  await expect(runnerDetail(page).getByRole('alert')).toBeVisible();
  expect(scene.sends[1].requestId).not.toBe(scene.sends[0].requestId);
  await expect(
    form.getByRole('button', { name: 'Start Another Sample', exact: true }),
  ).toHaveCount(0);
  stage = 'rejected';
  await page.reload();
  await openApp(page, 'Runners');
  form = await scene.openSample();
  await form.getByRole('button', { name: 'Retry Sample', exact: true }).click();
  await expect(runnerDetail(page).getByRole('alert')).toContainText(
    'no longer writable',
  );
  await expect(
    form.getByRole('button', { name: 'Start Another Sample', exact: true }),
  ).toHaveCount(0);
  expect(scene.sends[2]).toEqual(scene.sends[1]);
  const archives = await page.evaluate(() =>
    Object.keys(sessionStorage).filter((key) =>
      key.includes('runner-first-task-history'),
    ),
  );
  expect(archives).toHaveLength(1);
});

test('A known admitted sample requires an observed terminal Run before a new sample', async ({
  page,
}, info) => {
  const scene = await firstTaskScene(
    page,
    `sample-terminal-${info.project.name}`,
  );
  const form = await scene.openSample();
  await form.getByRole('button', { name: 'Run Sample', exact: true }).click();
  await expect.poll(() => scene.sends.length).toBe(1);
  await openApp(page, 'Runners');
  await scene.openSample();
  scene.machines[0].modelConfigured = false;
  scene.machines[0].capabilities.ready = false;
  await runnerApp(page)
    .getByRole('button', { name: 'Refresh', exact: true })
    .click();
  await expect(runnerDetail(page)).toContainText('Needs attention');
  await expect(
    runnerDetail(page).getByRole('button', { name: 'Open Task', exact: true }),
  ).toBeEnabled();
  let status = 'running';
  await page.route('**/api/runs/sample-run?view=summary', (r) =>
    r.fulfill({
      json: { run: { id: 'sample-run', roomId: scene.room.id, status } },
    }),
  );
  await runnerDetail(page)
    .getByRole('button', { name: 'Check Task Status', exact: true })
    .click();
  await expect(runnerDetail(page).getByRole('alert')).toContainText(
    'still active',
  );
  await expect(
    runnerDetail(page).getByRole('button', {
      name: 'Start Another Sample',
      exact: true,
    }),
  ).toHaveCount(0);
  status = 'confirming';
  await runnerDetail(page)
    .getByRole('button', { name: 'Check Task Status', exact: true })
    .click();
  await expect(runnerDetail(page).getByRole('alert')).toContainText(
    'has not reported a result',
  );
  await expect(
    runnerDetail(page).getByRole('button', {
      name: 'Start Another Sample',
      exact: true,
    }),
  ).toHaveCount(0);
  status = 'failed';
  await runnerDetail(page)
    .getByRole('button', { name: 'Check Task Status', exact: true })
    .click();
  await expect(
    runnerDetail(page).getByRole('button', {
      name: 'Start Another Sample',
      exact: true,
    }),
  ).toBeVisible();
  expect(scene.sends).toHaveLength(1);
});

test('A late diagnostic task lookup cannot replace a newer Runner selection', async ({
  page,
}, info) => {
  const scene = await firstTaskScene(
    page,
    `diagnostic-selection-${info.project.name}`,
  );
  Object.assign(scene.machines[0], {
    firstTaskRunId: 'verified-run',
    firstTaskSucceededAt: '2026-10-28T11:00:00Z',
  });
  await runnerApp(page)
    .getByRole('button', { name: 'Refresh', exact: true })
    .click();
  await runnerDetail(page)
    .getByRole('tab', { name: 'Diagnostics', exact: true })
    .click();
  const arrived = deferred(),
    release = deferred();
  await page.route('**/api/runs/verified-run?view=summary', async (route) => {
    arrived.release();
    await release.promise;
    return route.fulfill({
      json: { run: { id: 'verified-run', roomId: scene.room.id } },
    });
  });
  await runnerDetail(page)
    .getByRole('button', { name: 'View Successful Task', exact: true })
    .click();
  await arrived.promise;
  await selectRunner(page, scene.machines[1]);
  const completed = page.waitForResponse(
    '**/api/runs/verified-run?view=summary',
  );
  release.release();
  await completed;
  await expect(runnerApp(page)).toHaveClass(/is-active/);
  await expect(runnerApp(page).locator('.p9-window-title')).toHaveText(
    'Mac B — Runners',
  );
});

test('Unavailable browser receipt storage blocks sample creation before any write', async ({
  page,
}, info) => {
  const scene = await firstTaskScene(
    page,
    `sample-storage-${info.project.name}`,
  );
  const form = await scene.openSample();
  await page.evaluate(() => {
    Object.defineProperty(Storage.prototype, 'setItem', {
      value() {
        throw new DOMException('Storage is unavailable.', 'QuotaExceededError');
      },
    });
  });
  await form.getByRole('button', { name: 'Run Sample', exact: true }).click();
  await expect(runnerDetail(page).getByRole('alert')).toContainText(
    'could not retain this request',
  );
  expect(scene.agents).toEqual([]);
  expect(scene.shares).toEqual([]);
  expect(scene.sends).toEqual([]);
});

test('An old preparation reply cannot regress a reopened admitted sample receipt', async ({
  page,
}, info) => {
  const scene = await firstTaskScene(
    page,
    `sample-reopen-${info.project.name}`,
  );
  const arrived = deferred(),
    release = deferred();
  await page.route('**/api/agents', async (route) => {
    if (route.request().method() === 'GET')
      return route.fulfill({ json: { agents: scene.agents } });
    const body = route.request().postDataJSON();
    const agent = {
      ...body,
      id: 'reopened-agent',
      ownerUserId: scene.machines[0].ownerUserId,
      revision: 1,
      createdAt: '',
      updatedAt: '',
    };
    scene.agents.push(agent);
    arrived.release();
    await release.promise;
    return route.fulfill({ json: { agent } });
  });
  let form = await scene.openSample();
  await form.getByRole('button', { name: 'Run Sample', exact: true }).click();
  await arrived.promise;
  await selectRunner(page, scene.machines[1]);
  await selectRunner(page, scene.machines[0]);
  form = await scene.openSample();
  await form.getByRole('button', { name: 'Retry Sample', exact: true }).click();
  await expect.poll(() => scene.sends.length).toBe(1);
  const reply = page.waitForResponse(
    (response) =>
      response.url().endsWith('/api/agents') &&
      response.request().method() === 'POST',
  );
  release.release();
  await reply;
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  const receipt = await page.evaluate(() =>
    Object.keys(sessionStorage)
      .filter((key) => key.endsWith(':mac-a'))
      .map((key) => JSON.parse(sessionStorage.getItem(key)!).value),
  );
  expect(receipt).toHaveLength(1);
  expect(receipt[0]).toMatchObject({
    phase: 'admitted',
    runId: 'sample-run',
    input: scene.sends[0],
  });
  expect(scene.agents).toHaveLength(1);
  expect(scene.sends).toHaveLength(1);
});

test('An old admitted reply cannot replace an explicitly started newer sample', async ({
  page,
}, info) => {
  const scene = await firstTaskScene(page, `sample-newer-${info.project.name}`);
  const arrived = deferred(),
    release = deferred();
  await page.route(`**/api/rooms/${scene.room.id}/messages`, async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    scene.sends.push(route.request().postDataJSON());
    if (scene.sends.length === 1) {
      arrived.release();
      await release.promise;
    }
    return route.fulfill({
      json: { runs: [{ id: 'replayed-run', roomId: scene.room.id }] },
    });
  });
  let form = await scene.openSample();
  await form.getByRole('button', { name: 'Run Sample', exact: true }).click();
  await arrived.promise;
  await selectRunner(page, scene.machines[1]);
  await selectRunner(page, scene.machines[0]);
  form = await scene.openSample();
  await form.getByRole('button', { name: 'Retry Sample', exact: true }).click();
  await expect.poll(() => scene.sends.length).toBe(2);
  expect(scene.sends[1]).toEqual(scene.sends[0]);
  await openApp(page, 'Runners');
  await scene.openSample();
  await page.route('**/api/runs/replayed-run?view=summary', (r) =>
    r.fulfill({
      json: {
        run: { id: 'replayed-run', roomId: scene.room.id, status: 'failed' },
      },
    }),
  );
  await runnerDetail(page)
    .getByRole('button', { name: 'Check Task Status', exact: true })
    .click();
  await runnerDetail(page)
    .getByRole('button', { name: 'Start Another Sample', exact: true })
    .click();
  const reply = page.waitForResponse(
    (response) =>
      response.url().endsWith(`/api/rooms/${scene.room.id}/messages`) &&
      response.request().method() === 'POST',
  );
  release.release();
  await reply;
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  const receipt = await page.evaluate(() =>
    Object.keys(sessionStorage)
      .filter((key) => key.endsWith(':mac-a'))
      .map((key) => JSON.parse(sessionStorage.getItem(key)!).value),
  );
  expect(receipt).toHaveLength(1);
  expect(receipt[0].id).not.toBe(scene.sends[0].requestId);
  expect(receipt[0].phase).toBe('preparing');
  const earlier = await page.evaluate(() =>
    Object.keys(sessionStorage)
      .filter((key) => key.includes('runner-first-task-late-result'))
      .map((key) => JSON.parse(sessionStorage.getItem(key)!).value),
  );
  expect(
    earlier.some(
      (value) => value.phase === 'admitted' && value.runId === 'replayed-run',
    ),
  ).toBe(true);
});

test('a revoked import status hides another import’s details and keeps its receipt for retry', async ({
  page,
}, info) => {
  await mockRunners(page);
  await signIn(page);
  await createRoom(page, `denied-import-${info.project.name}`);
  const notify = await fixtureNotifications(page);
  const value: SourceImport = {
    id: 'revoked-status',
    runnerId: runners[0].id,
    sourceId: 'source-notes',
    sourceAlias: 'Notes original',
    roomName: 'Accepted import from history',
    status: 'capturing',
    createdAt: '2026-10-28T10:00:00Z',
    updatedAt: '2026-10-28T10:00:00Z',
  };
  await page.route('**/api/source-imports', (route) =>
    route.fulfill({ json: { sourceImports: [value] } }),
  );
  let statusError = 0;
  const cancellations: string[] = [];
  await page.route(`**/api/source-imports/${value.id}/cancel`, (route) => {
    cancellations.push(
      `${route.request().method()} ${new URL(route.request().url()).pathname}`,
    );
    return route.fulfill({
      status: 503,
      json: { error: 'Cancellation is unconfirmed.' },
    });
  });
  let statusReads = 0;
  await page.route(`**/api/source-imports/${value.id}`, (route) => {
    statusReads++;
    return statusError
      ? route.fulfill({
          status: statusError,
          json: {
            error:
              statusError === 403
                ? 'Import status permission was withdrawn.'
                : 'Import status is temporarily unavailable.',
          },
        })
      : route.fulfill({ json: { sourceImport: value } });
  });
  await page.reload();
  await openApp(page, 'Files');
  const panel = await openImport(page);
  await panel.getByText('Recent imports', { exact: true }).click();
  await panel.getByRole('button', { name: 'View Import', exact: true }).click();
  const title = panel.getByRole('heading', {
    name: value.roomName,
    exact: true,
  });
  await expect(title).toBeVisible();
  await expect.poll(() => statusReads).toBeGreaterThan(0);
  statusError = 503;
  await page.reload();
  await openApp(page, 'Files');
  await openImport(page);
  await expect(panel.getByRole('alert')).toContainText(
    'Import status is temporarily unavailable.',
  );
  await expect(title).toHaveCount(0);
  await panel
    .getByRole('button', { name: 'Cancel Import', exact: true })
    .click();
  await expect(panel.getByRole('alert')).toContainText(
    'Cancellation is unconfirmed.',
  );
  expect(cancellations).toEqual([
    `POST /api/source-imports/${value.id}/cancel`,
  ]);
  statusError = 403;
  await notify('source_import.updated', '', value.id);
  await expect(panel.getByRole('alert')).toContainText(
    'Import status permission was withdrawn.',
  );
  await panel.screenshot({ path: info.outputPath('denied-import.png') });
  await expect(title).toHaveCount(0);
  await expect(
    panel.getByRole('button', { name: 'Cancel Import', exact: true }),
  ).toHaveCount(0);
  statusError = 0;
  value.status = 'confirming' as SourceImport['status'];
  await panel
    .getByRole('button', { name: 'Retry Import Status', exact: true })
    .click();
  await expect(title).toBeVisible();
  await expect(panel.getByRole('status')).toContainText('confirming');
  await expect(
    panel.getByRole('button', { name: 'Cancel Import' }),
  ).toHaveCount(0);
  const another = panel.getByRole('button', {
    name: 'Import Another Snapshot',
  });
  await expect(another).toHaveCount(0);
  value.status = 'interrupted';
  await notify('source_import.updated', '', value.id);
  await expect(panel.getByRole('status')).toContainText('Import interrupted');
  await expect(another).toBeEnabled();
  expect(cancellations).toHaveLength(1);
});

test('withdrawing the enrollment list cannot redisplay an already consumed connection code', async ({
  page,
}, info) => {
  await mockRunners(page);
  await signIn(page);
  const notify = await fixtureNotifications(page);
  await page.reload();
  const enrollment = {
    id: 'fixture-code',
    name: 'Fixture machine',
    expiresAt: '2030-01-01T00:00:00Z',
  };
  let consumed = false;
  let denied = false;
  let issued = 0;
  await page.route('**/api/runner-enrollments', (route) => {
    if (route.request().method() === 'POST') {
      issued++;
      return route.fulfill({
        json: { enrollment, token: 'test-only-enrollment' },
      });
    }
    if (denied)
      return route.fulfill({
        status: 403,
        json: { error: 'Enrollment access was withdrawn.' },
      });
    return route.fulfill({
      json: {
        enrollments: consumed
          ? [{ ...enrollment, runnerId: runners[0].id }]
          : [],
      },
    });
  });
  await openApp(page, 'Runners');
  const panel = await connectRunner(page);
  await panel.getByLabel('Runner name', { exact: true }).fill(enrollment.name);
  await panel
    .getByRole('button', { name: 'Create Connection Code', exact: true })
    .click();
  const code = panel.getByLabel('Connection code', { exact: true });
  await expect(code).toBeVisible();
  consumed = true;
  await notify('runner_enrollment.updated', '', enrollment.id);
  const registered = panel.getByRole('button', {
    name: 'Open Runner',
    exact: true,
  });
  await expect(registered).toBeVisible();
  await expect(code).toHaveCount(0);
  denied = true;
  await notify('runner_enrollment.updated', '', enrollment.id);
  await expect(panel.getByRole('alert')).toContainText(
    'Enrollment access was withdrawn.',
  );
  await panel.screenshot({
    path: info.outputPath('denied-enrollment.png'),
    mask: [code],
  });
  await expect(code).toHaveCount(0);
  await expect(registered).toHaveCount(0);
  denied = false;
  consumed = false; // The bounded list no longer includes the finalized record.
  await panel.getByRole('button', { name: 'Retry Codes', exact: true }).click();
  await expect(registered).toBeVisible();
  expect(issued).toBe(1);
});
