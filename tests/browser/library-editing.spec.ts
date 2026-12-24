import { expect, test } from '@playwright/test';
import {
  createRoom,
  library,
  mutate,
  newDocument,
  signIn,
  workspace,
} from './team-helpers';

test('long Markdown drafts preview privately and return to the same file after publication', async ({
  page,
}, info) => {
  await signIn(page);
  const room = await createRoom(page, `Editing-${info.project.name}`);
  await workspace(page)
    .getByRole('button', { name: 'Files', exact: true })
    .click();
  const win = library(page);
  const publish = win.getByRole('button', {
    name: 'Publish Changes',
    exact: true,
  });
  const back = win.getByRole('button', {
    name: 'Back to Preview',
    exact: true,
  });
  await newDocument(page, 'brief.md', '# Initial brief');
  await publish.click();
  await back.click();
  await expect(
    win.getByRole('heading', { name: 'Initial brief', exact: true }),
  ).toBeVisible();

  const path = 'docs/launch-handoff.md';
  const text = Array.from(
    { length: 40 },
    (_, i) => `## Week ${i + 1}\n\nPrepare the handoff for the next team.\n`,
  ).join('\n');
  await newDocument(page, path, text);
  await page.setViewportSize({ width: 390, height: 430 });
  const editor = win.getByRole('textbox', { name: 'Document content' });
  const position = await editor.evaluate((field: HTMLTextAreaElement) => {
    const offset = field.value.indexOf('Week 21');
    field.setSelectionRange(offset, offset + 7);
    field.scrollTop = field.scrollHeight / 2;
    return { top: field.scrollTop, start: offset, end: offset + 7 };
  });
  await expect(publish).toBeInViewport();
  await win.getByRole('button', { name: 'Preview Draft', exact: true }).click();
  const preview = win.getByRole('region', {
    name: 'Draft preview',
    exact: true,
  });
  await expect(
    preview.getByRole('heading', { name: 'Week 21', exact: true }),
  ).toBeVisible();
  expect(await preview.evaluate((pane) => pane.scrollTop)).toBeGreaterThan(0);
  const files = await (
    await page.request.get(`/api/resources/${room.resourceId}/files`)
  ).json();
  expect(files.files).toEqual(['brief.md']);
  await win.getByRole('button', { name: 'Edit Draft', exact: true }).click();
  await expect(editor).toBeFocused();
  expect(
    await editor.evaluate((field: HTMLTextAreaElement) => ({
      top: field.scrollTop,
      start: field.selectionStart,
      end: field.selectionEnd,
    })),
  ).toEqual(position);
  await publish.click();
  await back.click();
  const published = win.getByRole('region', {
    name: `Preview ${path}`,
    exact: true,
  });
  await expect(published).toContainText('Week 21');
  await expect(win.locator(':focus')).toHaveCount(1);
  await page.keyboard.press('Tab');
  await expect(win.locator(':focus')).toHaveCount(1);
  await win.getByRole('button', { name: 'History', exact: true }).click();
  await win
    .getByRole('article')
    .filter({ hasText: path })
    .getByRole('button', { name: 'View Version', exact: true })
    .click();
  await expect(published).toContainText('Week 21');
});

test('same-path private drafts identify their working resource', async ({
  page,
}, info) => {
  await signIn(page);
  const a = await createRoom(page, `Notes-A-${info.project.name}`);
  const b = await createRoom(page, `Notes-B-${info.project.name}`);
  const path = 'memo.md';
  for (const { resourceId, name } of [a, b]) {
    const { commit } = await (
      await page.request.get(`/api/resources/${resourceId}/files`)
    ).json();
    expect(
      (
        await mutate(
          page,
          '/me/drafts/document',
          {
            key: `${resourceId}:${path}`,
            value: {
              resourceId,
              path,
              content: `Private to ${name}`,
              baseCommit: commit,
            },
            revision: 0,
          },
          'PUT',
        )
      ).ok(),
    ).toBeTruthy();
  }
  await workspace(page)
    .getByRole('button', { name: 'Files', exact: true })
    .click();
  const win = library(page);
  await expect(win.getByText('No files yet', { exact: true })).toBeVisible();
  const sources = win.getByRole('complementary', { name: 'Files resources' });
  await expect(sources).toBeHidden();
  const shortcut = win.getByRole('button', { name: /private drafts$/ });
  await shortcut.click();
  const drafts = win.getByRole('button').filter({ hasText: path });
  const firstDraft = sources.locator('[data-drafts] button').first();
  await expect(firstDraft).toBeFocused();
  await firstDraft.press('Escape');
  await expect(shortcut).toBeFocused();
  await shortcut.click();
  await expect(drafts.filter({ hasText: b.name })).toHaveCount(1);
  await drafts.filter({ hasText: a.name }).click();
  await expect(win.getByLabel('Document content', { exact: true })).toHaveValue(
    `Private to ${a.name}`,
  );
});
