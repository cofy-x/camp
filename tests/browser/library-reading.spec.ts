import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  createRoom,
  library,
  openApp,
  openLibraryAction,
  mutate,
  post,
  signIn,
  workspace,
} from './team-helpers';

test.beforeEach(async ({ page }) => {
  await signIn(page);
});

async function openLibrary(page: Page) {
  await workspace(page)
    .getByRole('button', { name: 'Files', exact: true })
    .click();
  await expect(library(page)).toBeVisible();
}

async function expectNoHorizontalOverflow(win: Locator) {
  const overflow = await win.locator('.camp-library').evaluate((element) => {
    const main = element.querySelector('.camp-library-main')!;
    return {
      app: element.scrollWidth - element.clientWidth,
      main: main.scrollWidth - main.clientWidth,
    };
  });
  expect(overflow.app).toBeLessThanOrEqual(1);
  expect(overflow.main).toBeLessThanOrEqual(1);
}

async function expectOneReadingScroller(win: Locator) {
  await expect
    .poll(async () =>
      win.locator('.workspace-preview-content').evaluate((element) => {
        const scrolls: string[] = [];
        let current: HTMLElement | null = element as HTMLElement;
        while (current && !current.classList.contains('camp-library')) {
          if (
            ['auto', 'scroll'].includes(getComputedStyle(current).overflowY) &&
            current.scrollHeight > current.clientHeight + 1
          )
            scrolls.push(current.className);
          current = current.parentElement;
        }
        return scrolls.length;
      }),
    )
    .toBe(1);
}

async function checkPreviewReturnPosition(page: Page) {
  const win = library(page);
  const fileTab = win.locator('.camp-file-tab:not([hidden])');
  const readingPane = (await fileTab.evaluate(
    (element) => getComputedStyle(element).overflowY === 'visible',
  ))
    ? win.locator('.camp-file-selection')
    : fileTab;
  const readingPosition = await readingPane.evaluate((element) => {
    element.scrollTop = 180;
    return element.scrollTop;
  });
  expect(readingPosition).toBeGreaterThan(0);
  await openLibraryAction(page, 'Review history…');
  await expect(
    win.getByRole('region', { name: 'Document reviews' }),
  ).toContainText('No reviews yet.');
  await openLibraryAction(page, 'Review history…');
  await win
    .getByRole('button', { name: 'Back to Preview', exact: true })
    .click();
  await expect(
    win.getByRole('button', { name: 'More Files actions', exact: true }),
  ).toBeFocused();
  expect(await readingPane.evaluate((element) => element.scrollTop)).toBe(
    readingPosition,
  );
}

test('an empty resource can configure its environment without starting agent work', async ({
  page,
  isMobile,
}, testInfo) => {
  const room = await createRoom(page, `environment-${testInfo.project.name}`);
  await openLibrary(page);
  const win = library(page);
  await expect(win.locator('.p9-window-title')).toHaveText(
    `${room.name} — Files`,
  );
  const empty = win.locator('.camp-library-empty');
  const emptyText = empty.getByText('No files yet', { exact: true });
  await expect(emptyText).toBeVisible();
  const create = win.getByRole('button', { name: 'New Document', exact: true });
  await expect(create).toBeVisible();
  await expect(create).toBeEnabled();
  await expect(empty.getByRole('button')).toHaveCount(0);
  const [emptyBounds, iconBounds, textBounds, paneBounds] = await Promise.all([
    empty.boundingBox(),
    empty.locator('.p9-pixel-icon').boundingBox(),
    emptyText.boundingBox(),
    win.locator('.camp-file-selection').boundingBox(),
  ]);
  for (const bounds of [emptyBounds, iconBounds, textBounds, paneBounds])
    expect(bounds).not.toBeNull();
  const center = (bounds: NonNullable<typeof emptyBounds>) =>
    bounds.x + bounds.width / 2;
  expect(
    Math.abs(center(iconBounds!) - center(textBounds!)),
  ).toBeLessThanOrEqual(1);
  expect(
    Math.abs(center(iconBounds!) - center(paneBounds!)),
  ).toBeLessThanOrEqual(1);
  await create.click();
  const newDocument = page.getByRole('dialog');
  await expect(
    newDocument.getByLabel('File path', { exact: true }),
  ).toBeVisible();
  await newDocument
    .getByLabel('File path', { exact: true })
    .fill('not-created.md');
  await newDocument
    .getByRole('button', { name: 'Cancel', exact: true })
    .click();
  await expect(newDocument).toHaveCount(0);
  await expect(emptyText).toBeVisible();
  await expect(
    win
      .getByRole('navigation', { name: 'Resource files', exact: true })
      .getByRole('button'),
  ).toHaveCount(0);
  const actions = win.getByRole('button', {
    name: 'More Files actions',
    exact: true,
  });
  await expect(
    win.locator('.camp-library-toolbar > .app-actions').getByRole('button'),
  ).toHaveCount(3);
  await actions.focus();
  await actions.press('ArrowDown');
  await expect(page.getByRole('menu')).toBeFocused();
  await page.getByRole('menu').press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(actions).toBeFocused();
  if (isMobile) await actions.tap();
  else await actions.click();
  await expectNoHorizontalOverflow(win);
  await page.screenshot({ path: testInfo.outputPath('library-actions.png') });
  await page
    .getByRole('menuitem', { name: 'Environment…', exact: true })
    .click();
  const environment = win.getByRole('region', {
    name: 'Environment',
    exact: true,
  });
  const backToFiles = environment.getByRole('button', {
    name: 'Back to Files',
    exact: true,
  });
  const title = win.locator('.p9-window-title');
  const runtime = environment.getByRole('combobox', {
    name: 'Runtime',
    exact: true,
  });
  const packageManager = environment.getByRole('combobox', {
    name: 'Package manager',
    exact: true,
  });
  const scope = environment.getByText('Applies to new work only.', {
    exact: true,
  });
  const save = environment.getByRole('button', { name: 'Save', exact: true });
  await expect(backToFiles).toBeFocused();
  await expect(title).toHaveText(`${room.name} — Environment`);
  await expect(actions).toBeHidden();
  await expect(scope).toHaveCount(0);
  await expect(save).toBeDisabled();
  await expect(packageManager).toHaveCount(0);
  await expect(runtime).toHaveValue('none');
  await expect
    .poll(() =>
      runtime.evaluate((select) => {
        const label = select.closest('label')?.firstElementChild;
        if (!label) throw new Error('Missing Runtime label');
        const text = label.getBoundingClientRect();
        const field = select.getBoundingClientRect();
        return Math.abs(
          text.top + text.height / 2 - field.top - field.height / 2,
        );
      }),
    )
    .toBeLessThanOrEqual(2);
  await runtime.selectOption('node');
  await expect(save).toHaveAccessibleDescription('Applies to new work only.');
  await packageManager.selectOption('pnpm@12.11.2');
  await save.click();
  await expect(
    environment.getByText('Environment saved.', { exact: true }),
  ).toBeVisible();
  await environment
    .getByRole('combobox', { name: 'Package manager', exact: true })
    .selectOption('node');
  await expect(
    environment.getByText('Environment saved.', { exact: true }),
  ).toHaveCount(0);
  await expectNoHorizontalOverflow(win);
  await page.screenshot({
    path: testInfo.outputPath('library-environment.png'),
  });

  const changed = await mutate(
    page,
    `/resources/${room.resourceId}`,
    {
      expectedRevision: (
        await (
          await page.request.get(`/api/resources/${room.resourceId}`)
        ).json()
      ).resource.revision,
      environment: { kind: 'command', checks: [] },
    },
    'PATCH',
  );
  expect(changed.ok()).toBeTruthy();
  await expect(
    environment.getByRole('button', {
      name: 'Reload Saved Settings',
      exact: true,
    }),
  ).toBeVisible();
  await expect(runtime).toHaveValue('node');
  await expect(
    environment.getByRole('combobox', { name: 'Package manager', exact: true }),
  ).toHaveValue('node');
  await expect(
    environment.getByRole('button', { name: 'Save', exact: true }),
  ).toBeDisabled();
  await page.screenshot({
    path: testInfo.outputPath('library-environment-conflict.png'),
  });
  await environment
    .getByRole('button', { name: 'Reload Saved Settings', exact: true })
    .click();
  await expect(runtime).toHaveValue('command');

  await runtime.selectOption('none');
  await environment.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(
    environment.getByText('Environment saved.', { exact: true }),
  ).toBeVisible();
  await backToFiles.click();
  await expect(title).toHaveText(`${room.name} — Files`);
  await expect(win.getByText('No files yet', { exact: true })).toBeVisible();
  await expect(actions).toBeFocused();
  expect(
    (await (await page.request.get(`/api/rooms/${room.id}/runs`)).json()).runs,
  ).toEqual([]);
  const resources = (await (await page.request.get('/api/library')).json())
    .resources;
  expect(
    resources.find(
      (resource: { id: string }) => resource.id === room.resourceId,
    ).environment,
  ).toEqual({});
});

test('file handoff retains the selected version through a background publication and stays unsent', async ({
  page,
}, info) => {
  const room = await createRoom(page, `exact-handoff-${info.project.name}`);
  const path = 'plan.md';
  const listing = await (
    await page.request.get(`/api/resources/${room.resourceId}/files`)
  ).json();
  const first = await mutate(
    page,
    `/resources/${room.resourceId}/files`,
    {
      requestId: randomUUID(),
      expectedCommit: listing.commit,
      path,
      content: '# Original plan\n\nKeep this exact version.',
    },
    'PUT',
  );
  expect(first.ok()).toBeTruthy();
  const { publication } = await first.json();
  let reviewReads = 0;
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/reviews') reviewReads++;
  });
  await openLibrary(page);
  const win = library(page);
  await expect(
    win.getByRole('region', { name: `Preview ${path}` }),
  ).toContainText('Original plan');
  const more = win.getByRole('button', {
    name: 'More Files actions',
    exact: true,
  });
  await more.click();
  await page
    .getByRole('menuitem', { name: 'Add to Message…', exact: true })
    .click();
  await page
    .getByRole('dialog', { name: 'Add to Message', exact: true })
    .getByRole('button', { name: 'Cancel', exact: true })
    .click();
  await expect(more).toBeFocused();
  await more.focus();
  await more.press('ArrowDown');
  await page
    .getByRole('menuitem', { name: 'Add to Message…', exact: true })
    .press('Enter');
  const handoff = page.getByRole('dialog', {
    name: 'Add to Message',
    exact: true,
  });
  const newer = await mutate(
    page,
    `/resources/${room.resourceId}/files`,
    {
      requestId: randomUUID(),
      expectedCommit: publication.commit,
      path,
      content: '# Newer plan\n\nA later revision.',
    },
    'PUT',
  );
  expect(newer.ok()).toBeTruthy();
  await expect(
    win.getByRole('region', { name: `Preview ${path}` }),
  ).toContainText('Newer plan');
  const chooser = handoff.getByRole('combobox', { name: 'Room', exact: true });
  if (info.project.name === 'touch') {
    await chooser.tap();
    await page
      .getByRole('listbox', { name: 'Room', exact: true })
      .getByRole('option', { name: room.name, exact: true })
      .tap();
    await handoff
      .getByRole('button', { name: 'Add to Message', exact: true })
      .tap();
  } else {
    await chooser.focus();
    await chooser.press('End');
    await chooser.press('Enter');
    await expect(chooser).toHaveValue(room.id);
    await handoff
      .getByRole('button', { name: 'Add to Message', exact: true })
      .click();
  }
  await expect(workspace(page)).toHaveClass(/is-active/);
  await expect(
    workspace(page)
      .getByRole('form', { name: 'Room composer' })
      .getByText(path, { exact: true }),
  ).toBeVisible();
  const messages = async () =>
    (await (await page.request.get(`/api/rooms/${room.id}/messages`)).json())
      .messages;
  expect(await messages()).toEqual([]);
  expect(reviewReads).toBe(0);
  await post(page, room.name, 'Keep the selected original plan.');
  const sent = (await messages()).at(-1);
  expect(sent.references[0]).toMatchObject({
    resourceId: room.resourceId,
    path,
    commit: publication.commit,
  });
  expect(
    (await (await page.request.get(`/api/rooms/${room.id}/runs`)).json()).runs,
  ).toEqual([]);
});

test('Files renders readable Markdown and keeps file actions safe in small windows', async ({
  page,
  isMobile,
}, testInfo) => {
  const room = await createRoom(page, `reading-${randomUUID().slice(0, 8)}`);
  const path = 'handoff/customer-onboarding-guide.md';
  const otherPath = 'zz-checklist.txt';
  const content = [
    '# Customer handoff',
    '',
    '| Role | Responsibility |',
    '| --- | --- |',
    '| Onboarding Lead | Own the plan and remove blockers. |',
    '| Customer Champion | Confirm the handoff with the team. |',
    '',
    '- [x] Account prepared',
    '- [ ] Review requested',
    '',
    ...Array.from(
      { length: 24 },
      (_, index) =>
        `## Handoff step ${index + 1}\n\nRecord the owner, source material and next action. Keep the original evidence available to the reviewer.`,
    ),
    '',
    'Document end marker.',
  ].join('\n');
  const listing = await (
    await page.request.get(`/api/resources/${room.resourceId}/files`)
  ).json();
  const other = await mutate(
    page,
    `/resources/${room.resourceId}/files`,
    {
      requestId: randomUUID(),
      expectedCommit: listing.commit,
      path: otherPath,
      content: 'Follow-up checklist.',
    },
    'PUT',
  );
  expect(other.ok()).toBeTruthy();
  const { publication: otherPublication } = await other.json();
  const published = await mutate(
    page,
    `/resources/${room.resourceId}/files`,
    {
      requestId: randomUUID(),
      expectedCommit: otherPublication.commit,
      path,
      content,
    },
    'PUT',
  );
  expect(published.ok()).toBeTruthy();
  const saved = (await published.json()) as {
    publication: { commit: string };
  };
  await openLibrary(page);
  const win = library(page);
  const filePicker = win.getByRole('combobox', { name: 'File', exact: true });
  const filename = win.getByRole('heading', { name: path, exact: true });
  if (isMobile) {
    await expect(filePicker).toHaveValue(path);
    await expect(filename).toBeHidden();
  } else {
    await expect(filePicker).toBeHidden();
    await expect(filename).toBeVisible();
  }
  const preview = win.getByRole('region', { name: `Preview ${path}` });
  await expect(preview.getByRole('table')).toBeVisible();
  expect(
    await preview
      .locator('.workspace-markdown')
      .evaluate((element) =>
        Number.parseFloat(getComputedStyle(element).fontSize),
      ),
  ).toBeGreaterThanOrEqual(14);
  await expect(
    preview.getByRole('columnheader', { name: 'Responsibility' }),
  ).toBeVisible();
  await expect(
    preview.getByRole('cell', { name: 'Own the plan and remove blockers.' }),
  ).toBeVisible();
  const checks = preview.getByRole('checkbox');
  await expect(checks).toHaveCount(2);
  await expect(checks.nth(0)).toBeChecked();
  await expect(checks.nth(1)).not.toBeChecked();
  await expect(checks.nth(0)).toBeDisabled();
  const downloadLink = preview.getByRole('link', {
    name: 'Download customer-onboarding-guide.md',
    exact: true,
  });
  await expect(downloadLink).toHaveText('Download');
  await expect(downloadLink).toHaveAttribute(
    'download',
    'customer-onboarding-guide.md',
  );
  const downloadURL = new URL(
    (await downloadLink.getAttribute('href'))!,
    page.url(),
  );
  expect(downloadURL.pathname).toBe(`/api/resources/${room.resourceId}/file`);
  expect(downloadURL.searchParams.get('path')).toBe(path);
  expect(downloadURL.searchParams.get('commit')).toBe(saved.publication.commit);
  const [actionsBounds, downloadBounds] = await Promise.all([
    preview.locator('.workspace-preview-actions').boundingBox(),
    downloadLink.boundingBox(),
  ]);
  expect(actionsBounds).not.toBeNull();
  expect(downloadBounds).not.toBeNull();
  if (!isMobile) {
    const title = (await filename.boundingBox())!;
    const titleCenter = title.y + title.height / 2;
    const downloadCenter = downloadBounds!.y + downloadBounds!.height / 2;
    expect(Math.abs(titleCenter - downloadCenter)).toBeLessThanOrEqual(1);
  }
  expect(
    Math.abs(
      actionsBounds!.x +
        actionsBounds!.width -
        downloadBounds!.x -
        downloadBounds!.width,
    ),
  ).toBeLessThanOrEqual(1);
  await expectNoHorizontalOverflow(win);
  await expectOneReadingScroller(win);
  await win.screenshot({ path: testInfo.outputPath('library-reading.png') });

  await preview
    .getByRole('button', { name: 'Show source', exact: true })
    .click();
  await expect(preview.locator('pre')).toHaveText(content);
  await expect(preview.getByRole('table')).toHaveCount(0);
  await expect(
    win.getByRole('tab', { name: 'Reviews & Delivery', exact: true }),
  ).toHaveCount(0);
  await expect(
    win.getByRole('button', { name: 'Request Review…', exact: true }),
  ).toHaveCount(0);
  await expect(
    win.getByRole('combobox', { name: 'Use in room', exact: true }),
  ).toHaveCount(0);
  await checkPreviewReturnPosition(page);
  await expect(preview.locator('pre')).toHaveText(content);
  await preview
    .getByRole('button', { name: 'Show preview', exact: true })
    .click();
  await expect(preview.getByRole('table')).toBeVisible();

  await openLibraryAction(page, 'Request Review…');
  const request = win.getByRole('form', { name: 'Request document review' });
  await expect(request).toContainText(path);
  await request.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(request).toHaveCount(0);
  expect(
    (await (await page.request.get(`/api/reviews?roomId=${room.id}`)).json())
      .reviews,
  ).toEqual([]);

  // No private document draft exists: reusing a filename must read its saved bytes.
  await win.getByRole('button', { name: 'New Document', exact: true }).click();
  await page
    .getByRole('dialog')
    .getByLabel('File path', { exact: true })
    .fill(path);
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Create Draft', exact: true })
    .click();
  await expect(win.getByLabel('Document content', { exact: true })).toHaveValue(
    content,
  );
  await win
    .getByRole('button', { name: 'Back to Preview', exact: true })
    .click();
  await expect(preview.getByRole('table')).toBeVisible();

  if (isMobile) {
    await page.setViewportSize({ width: 390, height: 480 });
  } else {
    const edge = (await win.locator('[data-resize="se"]').boundingBox())!;
    const before = (await win.boundingBox())!;
    // Drag from inside the triangular handle, away from its clipped edge.
    const x = edge.x + (3 * edge.width) / 4;
    const y = edge.y + (3 * edge.height) / 4;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - (before.width - 560), y - (before.height - 360), {
      steps: 5,
    });
    await page.mouse.up();
  }
  await expectNoHorizontalOverflow(win);
  await expectOneReadingScroller(win);
  const end = preview.getByText('Document end marker.', { exact: true });
  await end.scrollIntoViewIfNeeded();
  await expect(end).toBeInViewport();
  await checkPreviewReturnPosition(page);
  const edit = win.getByRole('button', { name: 'Edit Text', exact: true });
  await edit.scrollIntoViewIfNeeded();
  await expect(edit).toBeInViewport();
  await expect(filePicker).toBeInViewport();
  await expect(filename).toBeHidden();
  const [pickerBounds, editBounds] = await Promise.all([
    filePicker.boundingBox(),
    edit.boundingBox(),
  ]);
  const midpoint = ({ y, height }: NonNullable<typeof pickerBounds>) =>
    y + height / 2;
  expect(
    Math.abs(midpoint(pickerBounds!) - midpoint(editBounds!)),
  ).toBeLessThanOrEqual(1);
  await page.screenshot({
    path: testInfo.outputPath('library-short-window.png'),
  });
  if (isMobile) {
    await filePicker.tap();
    await page
      .getByRole('listbox', { name: 'File', exact: true })
      .getByRole('option', { name: otherPath, exact: true })
      .tap();
  } else {
    await filePicker.press('End');
    await filePicker.press('Enter');
  }
  await expect(filePicker).toHaveValue(otherPath);
  await expect(filePicker).toBeFocused();
  await expect(
    win.getByRole('region', { name: `Preview ${otherPath}`, exact: true }),
  ).toContainText('Follow-up checklist.');
  await expect(edit).toBeEnabled();
  await edit.click();
  await expect(win.getByLabel('Document content', { exact: true })).toHaveValue(
    'Follow-up checklist.',
  );
  expect(
    (await (await page.request.get(`/api/rooms/${room.id}/runs`)).json()).runs,
  ).toEqual([]);
});

async function upload(
  page: Page,
  roomId: string,
  filename: string,
  content: string,
) {
  const response = await page.request.post(`/api/rooms/${roomId}/uploads`, {
    headers: { Origin: new URL(page.url()).origin },
    multipart: {
      requestId: randomUUID(),
      file: {
        name: filename,
        mimeType: 'text/markdown',
        buffer: Buffer.from(content),
      },
    },
  });
  expect(response.ok()).toBeTruthy();
  return (await response.json()).reference as {
    resourceId: string;
    commit: string;
  };
}

test('Show originals opens this Room’s upload and copies the selected version', async ({
  page,
}, testInfo) => {
  const other = await createRoom(page, `Research-${testInfo.project.name}`);
  const room = await createRoom(page, `Launch-${testInfo.project.name}`);
  const filename = 'Launch notes.md';

  const source = await upload(
    page,
    room.id,
    filename,
    '# Launch plan\n\nCollect feedback from the pilot group.\n\n- Review the onboarding guide\n- Confirm the release date',
  );
  await upload(page, other.id, filename, 'Unrelated research notes');
  const { commit } = await (
    await page.request.get(`/api/resources/${room.resourceId}/files`)
  ).json();
  await openLibrary(page);
  const win = library(page);
  await expect(
    win.getByText('No working files in this Room', { exact: true }),
  ).toBeVisible();
  const show = win.getByRole('button', {
    name: 'Show originals…',
    exact: true,
  });
  await expect(show).toBeVisible();
  await expectNoHorizontalOverflow(win);
  await win.screenshot({ path: testInfo.outputPath('library-empty.png') });
  await show.click();
  await expect(
    win.getByRole('heading', { name: 'Launch plan', exact: true }),
  ).toBeVisible();
  await expect(
    win.getByRole('navigation', { name: 'Resource files' }),
  ).toHaveCount(0);
  await expect(
    win.getByRole('heading', { name: filename, exact: true }),
  ).toHaveCount(0);
  await expect(
    win.getByRole('button', { name: 'Edit Text', exact: true }),
  ).toHaveCount(0);
  const copy = win.getByRole('button', {
    name: 'Create Working Copy…',
    exact: true,
  });
  await expect(copy).toBeEnabled();
  await expectNoHorizontalOverflow(win);
  await win.screenshot({ path: testInfo.outputPath('library-original.png') });
  await copy.click();
  const dialog = page.getByRole('dialog');
  await expect(
    dialog.getByRole('combobox', { name: 'Room', exact: true }),
  ).toHaveValue(room.id);
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(copy).toBeFocused();
  await copy.click();
  const request = page.waitForRequest((req) =>
    req.url().endsWith(`/api/resources/${room.resourceId}/copy-file`),
  );
  await dialog
    .getByRole('button', { name: 'Create Copy', exact: true })
    .click();
  expect((await request).postDataJSON()).toMatchObject({
    expectedCommit: commit,
    sourceResourceId: source.resourceId,
    sourceCommit: source.commit,
    sourcePath: filename,
    path: filename,
  });
  await expect(
    win.getByRole('button', { name: 'Edit Text', exact: true }),
  ).toBeEnabled();
  await expect(
    win.getByRole('heading', { name: filename, exact: true }),
  ).toBeVisible();
  await expect(
    win.getByRole('navigation', { name: 'Resource files' }),
  ).toHaveCount(0);
  await expect(copy).toHaveCount(0);
});

test('a narrow read-only catalog switches Room originals without a copy target', async ({
  page,
}, testInfo) => {
  const room = await createRoom(page, `Originals-${testInfo.project.name}`);
  const first = await upload(page, room.id, 'brief.md', 'Initial brief');
  const second = await upload(page, room.id, 'notes.md', 'Revision notes');
  // A filtered catalog can include the upload Room but omit writable resources.
  await page.route('**/api/library', async (route) => {
    const response = await route.fetch();
    const listing = await response.json();
    await route.fulfill({
      response,
      json: {
        rooms: [room],
        resources: listing.resources.filter(
          (item: { id: string }) =>
            item.id === first.resourceId || item.id === second.resourceId,
        ),
      },
    });
  });
  await page.setViewportSize({ width: 390, height: 430 });
  await openApp(page, 'Files');
  const win = library(page);
  const picker = win.getByRole('combobox', { name: 'Original', exact: true });
  await picker.selectOption(first.resourceId);
  await expect(win.getByText('Initial brief', { exact: true })).toBeVisible();
  await picker.selectOption(second.resourceId);
  await expect(win.getByText('Revision notes', { exact: true })).toBeVisible();
  await expect(
    win.getByRole('button', { name: 'Create Working Copy…', exact: true }),
  ).toHaveCount(0);
  await expectNoHorizontalOverflow(win);
  await win
    .getByRole('button', { name: 'More Files actions', exact: true })
    .click();
  await expect(
    page.getByRole('menuitem', { name: 'Create Working Copy…', exact: true }),
  ).toHaveAttribute('aria-disabled', 'true');
});

test('binary working copies keep exact bytes and do not offer text editing', async ({
  page,
  request,
}, testInfo) => {
  const room = await createRoom(page, `binary-${testInfo.project.name}`);
  const filename = `diagram-${testInfo.project.name}.png`;
  const bytes = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0xff, 0x80,
  ]);
  await workspace(page)
    .getByLabel('Choose files to attach', { exact: true })
    .setInputFiles({ name: filename, mimeType: 'image/png', buffer: bytes });
  await expect(
    workspace(page)
      .getByRole('form', { name: 'Room composer' })
      .getByText(filename, { exact: true }),
  ).toBeVisible();
  await openLibrary(page);
  const win = library(page);
  await win.getByRole('button', { name: 'Sources', exact: true }).click();
  await win
    .getByRole('complementary', { name: 'Files resources' })
    .getByRole('button')
    .filter({ hasText: filename })
    .click();
  await expect(win.locator('.p9-window-title')).toHaveText(
    `${filename} — Files`,
  );
  await expect(
    win.getByRole('button', { name: 'New Document', exact: true }),
  ).toBeDisabled();
  await win
    .getByRole('button', { name: 'More Files actions', exact: true })
    .click();
  await expect(
    page.getByRole('menuitem', { name: 'Environment…', exact: true }),
  ).toHaveCount(0);
  await page.getByRole('menu').press('Escape');
  const originalURL = await win
    .getByRole('link', { name: `Download ${filename}`, exact: true })
    .getAttribute('href');
  expect(originalURL).toBeTruthy();
  await openLibraryAction(page, 'Create Working Copy', room.name);
  const dialog = page.getByRole('dialog');
  await dialog
    .getByLabel('File path', { exact: true })
    .fill('assets/reference.png');
  await dialog
    .getByRole('button', { name: 'Create Copy', exact: true })
    .click();
  await expect(
    win.getByRole('region', {
      name: 'Preview assets/reference.png',
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    win.getByText('This file has no text preview.', { exact: false }),
  ).toBeVisible();
  await expect(
    win.getByRole('button', { name: 'Edit Text', exact: true }),
  ).toBeDisabled();
  const downloadLink = win.getByRole('link', {
    name: 'Download reference.png',
    exact: true,
  });
  const downloadURL = await downloadLink.getAttribute('href');
  const download = page.waitForEvent('download');
  await downloadLink.click();
  expect(await readFile((await (await download).path())!)).toEqual(bytes);
  expect(await (await page.request.get(originalURL!)).body()).toEqual(bytes);
  expect((await request.get(downloadURL!)).status()).toBe(401);
  expect(
    (await (await page.request.get(`/api/rooms/${room.id}/runs`)).json()).runs,
  ).toEqual([]);
  await expectNoHorizontalOverflow(win);
  await page.screenshot({ path: testInfo.outputPath('library-binary.png') });
});
