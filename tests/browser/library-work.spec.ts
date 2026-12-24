import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { library, mutate, openApp, signIn, work } from './team-helpers';

test('Work attaches a published document only on confirmation and reopens that edition after completion', async ({
  page,
}, info) => {
  await signIn(page);
  const id = randomUUID().slice(0, 8);
  const path = `launch-${id}.md`;
  const goal = `Share launch notes ${id}`;
  const home = work(page);
  const form = home.getByRole('form', { name: 'New work' });
  await form.getByLabel('What needs to happen?').fill(goal);
  await form.getByRole('button', { name: 'Keep track' }).click();

  const detail = home.getByRole('region', { name: 'Work item detail' });
  const attached = detail.getByRole('region', { name: 'Attached files' });
  await attached.getByRole('button', { name: 'New Document…' }).click();
  const dialog = page.getByRole('dialog', { name: 'New Document' });
  await dialog.getByLabel('File path').fill(path);
  await dialog.getByRole('button', { name: 'Create Draft' }).click();
  const files = library(page);
  await files.getByLabel('Document content').fill('# First shared edition');
  await expect(
    files.getByRole('button', { name: 'Attach to Work…' }),
  ).toHaveCount(0);

  const requests: unknown[] = [];
  page.on('request', (request) => {
    if (request.url().endsWith('/actions/attach_file'))
      requests.push(request.postDataJSON());
  });
  const publish = page.waitForResponse(
    (response) =>
      response.request().method() === 'PUT' &&
      response.url().endsWith('/files'),
  );
  await files.getByRole('button', { name: 'Publish Changes' }).click();
  const response = await publish;
  const {
    publication: { resourceId, commit },
  } = await response.json();
  await files.getByRole('button', { name: 'Attach to Work…' }).click();
  await expect(attached.getByLabel('Shared file')).toHaveValue(path);
  expect(requests).toHaveLength(0);
  await attached.getByRole('button', { name: 'Attach', exact: true }).click();
  const link = attached.getByRole('button', { name: path, exact: true });
  await expect(link).toBeVisible();
  expect(requests).toEqual([
    expect.objectContaining({ file: { resourceId, commit, path } }),
  ]);

  await detail.getByRole('button', { name: 'Mark done…' }).click();
  await detail.getByRole('button', { name: 'Mark done', exact: true }).click();
  await expect(detail.getByText('Completed', { exact: true })).toBeVisible();
  const newer = await mutate(
    page,
    `/resources/${resourceId}/files`,
    {
      requestId: randomUUID(),
      expectedCommit: commit,
      path,
      content: '# Later edition',
    },
    'PUT',
  );
  expect(newer.ok()).toBe(true);
  await link.click();
  const preview = files.getByRole('region', {
    name: `Preview ${path}`,
    exact: true,
  });
  await expect(preview).toContainText('First shared edition');
  await expect(preview).not.toContainText('Later edition');
  await expect(
    files.getByRole('link', { name: `Download ${path}` }),
  ).toHaveAttribute('href', new RegExp(`commit=${commit}`));
  await files.screenshot({ path: info.outputPath('work-file-version.png') });
  await files.getByRole('button', { name: 'Back to Work' }).click();
  await expect(detail).toContainText(goal);
  await expect(home).toHaveClass(/is-active/);
  await expect(link).toBeVisible();
});

test('choosing an existing Room file recovers a lost attachment receipt without a second write', async ({
  page,
}, info) => {
  await signIn(page);
  const id = randomUUID().slice(0, 8);
  const form = work(page).getByRole('form', { name: 'New work' });
  const created = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' &&
      response.url().endsWith('/work-items'),
  );
  await form
    .getByLabel('What needs to happen?')
    .fill(`Share the handoff ${id}`);
  await form.getByRole('button', { name: 'Keep track' }).click();
  const { item } = await (await created).json();
  const { rooms } = await (await page.request.get('/api/rooms')).json();
  const { resourceId } = rooms.find(
    (room: { id: string }) => room.id === item.roomId,
  );
  const url = `/resources/${resourceId}/files`;
  const { commit } = await (await page.request.get(`/api${url}`)).json();
  const path = `docs/handoff-${id}.md`;
  const saved = await mutate(
    page,
    url,
    {
      requestId: randomUUID(),
      expectedCommit: commit,
      path,
      content: '# Release handoff',
    },
    'PUT',
  );
  expect(saved.ok()).toBe(true);

  let attempts = 0;
  await page.route(
    `**/api/work-items/${item.id}/actions/attach_file`,
    async (route) => {
      attempts++;
      const response = await route.fetch();
      expect(response.ok()).toBe(true);
      await route.abort();
    },
  );
  const files = work(page).getByRole('region', { name: 'Attached files' });
  await files.getByRole('button', { name: 'Attach File…' }).click();
  const select = files.getByLabel('Shared file');
  const attach = files.getByRole('button', { name: 'Attach', exact: true });
  await expect(attach).toBeDisabled();
  await select.selectOption(path);
  await expect(attach).toBeEnabled();
  await files.screenshot({ path: info.outputPath('confirm-shared-file.png') });
  await attach.click();
  const check = files.getByRole('button', { name: 'Check status' });
  await check.click();
  await expect(check).toHaveCount(0);
  await expect(
    files.getByRole('button', { name: path, exact: true }),
  ).toBeVisible();
  await files.getByRole('button', { name: 'Attach File…' }).click();
  await expect(
    select.getByRole('option', { name: `${path} (attached)` }),
  ).toBeDisabled();
  await files.getByRole('button', { name: 'Cancel', exact: true }).click();
  expect(attempts).toBe(1);
});

test('closing Files after cancelling a document clears the command that opened it', async ({
  page,
}) => {
  await signIn(page);
  const home = work(page);
  await home
    .getByLabel('What needs to happen?')
    .fill('Draft only when requested');
  await home.getByRole('button', { name: 'Keep track' }).click();
  await home.getByRole('button', { name: 'New Document…' }).click();
  const dialog = page.getByRole('dialog', { name: 'New Document' });
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await library(page)
    .getByRole('button', { name: /^Close .*— Files$/ })
    .click();
  await expect(home).toBeHidden();
  await openApp(page, 'Files');
  await expect(
    library(page).getByRole('button', { name: 'New Document', exact: true }),
  ).toBeEnabled();
  await expect(
    library(page).getByRole('button', { name: 'Back to Work' }),
  ).toHaveCount(0);
  await expect(dialog).toHaveCount(0);
});
