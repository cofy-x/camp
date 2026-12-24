import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import {
  createRoom,
  library,
  openLibraryAction,
  mutate,
  newDocument,
  openApp,
  openInboxActivity,
  owner,
  post,
  settings,
  signIn,
  work,
  workspace,
} from './team-helpers';
import { watchPageErrors } from './page-errors';

const errors = new WeakMap<Page, ReturnType<typeof watchPageErrors>>();
test.beforeEach(async ({ page, browserName }) => {
  errors.set(page, watchPageErrors(page, browserName));
  await signIn(page);
});
test.afterEach(async ({ page }) =>
  expect(errors.get(page)?.errors).toEqual([]),
);

test('first-run discussion, private drafts, threads and explicit agent requests', async ({
  page,
}, testInfo) => {
  await openApp(page, 'Show Desktop');
  if (!testInfo.project.use.isMobile) {
    for (const name of ['Work', 'Inbox', 'Files', 'Discussion', 'Settings'])
      await expect(
        page.locator('.p9-desktop-icon').getByText(name, { exact: true }),
      ).toHaveCount(1);
    await expect(page.locator('.p9-desktop-icon')).toHaveCount(5);
  }
  await page.getByRole('button', { name: 'Open Work', exact: true }).click();
  const navigation = work(page).getByRole('navigation', { name: 'Camp' });
  await expect(
    navigation.getByRole('button', { name: 'Work' }),
  ).toHaveAttribute('aria-current', 'page');
  await navigation.getByRole('button', { name: 'Discussion' }).click();
  if (['chromium', 'touch'].includes(testInfo.project.name))
    await page.screenshot({
      path: testInfo.outputPath('workspace-first-run.png'),
    });
  await expect(
    workspace(page).getByRole('button', {
      name: 'Set Up Agent Work…',
      exact: true,
    }),
  ).toHaveCount(0);
  await workspace(page)
    .getByRole('button', { name: 'Set up…', exact: true })
    .click();
  await expect(settings(page).locator('.p9-window-title')).toHaveText(
    'Getting Ready — Settings',
  );
  await settings(page)
    .getByRole('button', { name: 'Back to Discussion', exact: true })
    .click();
  const name = `discussion-${testInfo.project.name}`;
  const room = await createRoom(page, name);
  await post(page, name, 'Let us prepare a useful onboarding guide.');
  await expect(
    workspace(page).getByText(owner.name, { exact: true }),
  ).toBeVisible();
  const messages = await (
    await page.request.get(`/api/rooms/${room.id}/messages`)
  ).json();
  expect(messages.messages).toHaveLength(1);
  expect(messages.messages[0].runId).toBe('');
  expect(messages.messages[0].authorName).toBe(owner.name);

  const input = page.getByLabel(`Message ${name}`, { exact: true });
  await input.fill('Remember our three preparation steps.');
  await expect
    .poll(
      async () =>
        (
          await (
            await page.request.get(
              `/api/me/drafts/conversation?key=${room.id}:room`,
            )
          ).json()
        ).draft.value?.draft,
    )
    .toBe('Remember our three preparation steps.');
  await errors.get(page)!.reload();
  await openApp(page, 'Discussion');
  await expect(input).toHaveValue('Remember our three preparation steps.');
  await input.fill('准备一份入门指南。');
  await input.dispatchEvent('compositionstart');
  await input.dispatchEvent('keydown', {
    key: 'Enter',
    ctrlKey: true,
    isComposing: true,
    bubbles: true,
  });
  await input.dispatchEvent('compositionend', { data: '准备一份入门指南。' });
  await expect(input).toHaveValue('准备一份入门指南。');
  expect(
    (await (await page.request.get(`/api/rooms/${room.id}/messages`)).json())
      .messages,
  ).toHaveLength(1);
  await input.press('ControlOrMeta+a');
  await input.press('Backspace');
  await expect(input).toHaveValue('');
  await workspace(page)
    .getByRole('button', { name: 'Reply in thread', exact: true })
    .click();
  await post(page, 'thread', 'I will take the first draft.');
  await workspace(page)
    .getByRole('button', { name: 'Back to Room', exact: true })
    .click();
  await expect(input).toBeVisible();
  await input.fill('@assistant Please draft a guide.');
  await input.press('Escape');
  await expect(
    workspace(page).getByRole('button', { name: 'Send to Agent', exact: true }),
  ).toBeDisabled();
  const runs = await (
    await page.request.get(`/api/rooms/${room.id}/runs`)
  ).json();
  expect(runs.runs).toEqual([]);
});

for (const inputMode of ['fill', 'keyboard'] as const) {
  test(`Files private editing, publication, source handoff and revision conflict (${inputMode})`, async ({
    page,
  }, testInfo) => {
    const name = `writing-${testInfo.project.name}-${inputMode}-${testInfo.repeatEachIndex}`;
    const room = await createRoom(page, name);
    await workspace(page)
      .getByRole('button', { name: 'Files', exact: true })
      .click();
    await newDocument(
      page,
      'guide.md',
      '# Onboarding\nPrepare an account and agree on an owner.',
    );
    await expect
      .poll(
        async () =>
          (
            await (
              await page.request.get(
                `/api/me/drafts/document?key=${room.resourceId}:guide.md`,
              )
            ).json()
          ).draft.value?.content,
      )
      .toContain('Prepare an account');
    const before = await (
      await page.request.get(`/api/resources/${room.resourceId}/files`)
    ).json();
    expect(before.files).toEqual([]);
    await library(page)
      .getByRole('button', { name: 'Publish Changes', exact: true })
      .click();
    await expect(
      library(page).getByText('Published to shared files.', { exact: true }),
    ).toBeVisible();
    await library(page)
      .getByRole('button', { name: 'Back to Preview', exact: true })
      .click();
    await library(page)
      .getByRole('button', { name: 'History', exact: true })
      .click();
    await expect(
      library(page).locator('.camp-library-version-meta'),
    ).toContainText('Browser Owner');
    await library(page)
      .getByRole('button', { name: 'More version actions', exact: true })
      .click();
    await page
      .getByRole('menuitem', { name: 'Version Details…', exact: true })
      .click();
    const versionDetails = page.getByRole('dialog', {
      name: 'Version Details',
      exact: true,
    });
    await expect(
      versionDetails.getByText('Checks not run', { exact: true }),
    ).toBeVisible();
    await versionDetails
      .getByRole('button', { name: 'Done', exact: true })
      .click();
    await library(page)
      .getByRole('button', { name: 'Back to Files', exact: true })
      .click();
    await openLibraryAction(page, 'Add to Message', room.name);
    await expect(workspace(page)).toHaveClass(/is-active/);
    await expect(
      workspace(page)
        .getByRole('form', { name: 'Room composer' })
        .getByText('guide.md', { exact: true }),
    ).toBeVisible();
    expect(
      (await (await page.request.get(`/api/rooms/${room.id}/messages`)).json())
        .messages,
    ).toEqual([]);
    await post(page, name, 'Please review the attached guide with me.');
    await workspace(page)
      .getByRole('button', { name: 'Files', exact: true })
      .click();
    await library(page)
      .getByRole('button', { name: 'Edit Text', exact: true })
      .click();
    const editor = library(page).getByLabel('Document content', {
      exact: true,
    });
    await expect(editor).toHaveValue(
      '# Onboarding\nPrepare an account and agree on an owner.',
    );
    await editor.focus();
    await expect(editor).toBeFocused();
    if (inputMode === 'keyboard') {
      await editor.press('ControlOrMeta+A');
      await editor.pressSequentially('My local revision stays safe.');
    } else {
      await editor.fill('My local revision stays safe.');
    }
    // Confirm that native input landed before changing the shared baseline.
    // Conflict handling below still runs without waiting for private autosave.
    await expect(editor).toHaveValue('My local revision stays safe.');
    const files = await (
      await page.request.get(`/api/resources/${room.resourceId}/files`)
    ).json();
    const save = await mutate(
      page,
      `/resources/${room.resourceId}/files`,
      {
        requestId: randomUUID(),
        expectedCommit: files.commit,
        path: 'guide.md',
        content: 'Another teammate changed the shared file.',
      },
      'PUT',
    );
    expect(save.ok()).toBeTruthy();
    const publication = page.waitForRequest(
      (request) =>
        request.method() === 'PUT' &&
        new URL(request.url()).pathname ===
          `/api/resources/${room.resourceId}/files`,
    );
    await library(page)
      .getByRole('button', { name: 'Publish Changes', exact: true })
      .click();
    expect((await publication).postDataJSON()).toMatchObject({
      path: 'guide.md',
      content: 'My local revision stays safe.',
      expectedCommit: files.commit,
    });
    await expect(library(page).getByRole('alert')).toBeVisible();
    await expect(
      library(page).getByLabel('Document content', { exact: true }),
    ).toHaveValue('My local revision stays safe.');
    await library(page)
      .getByRole('button', { name: 'Compare Shared Version', exact: true })
      .click();
    await expect(
      library(page).getByText('Another teammate changed the shared file.', {
        exact: true,
      }),
    ).toBeVisible();
    await library(page)
      .getByRole('button', { name: 'Use This Baseline', exact: true })
      .click();
    await library(page)
      .getByRole('button', { name: 'Publish Changes', exact: true })
      .click();
    await expect(
      library(page).getByText('Published to shared files.', { exact: true }),
    ).toBeVisible();
  });
}

test('invited teammate, human mentions outside Discussion and account revocation', async ({
  page,
  browser,
  baseURL,
  isMobile,
}, testInfo) => {
  const createdAgent = await mutate(page, '/agents', {
    name: `Team Writer ${testInfo.project.name}`,
    handle: `team-writer-${testInfo.project.name}`,
    instructions: 'Write clear team documents when explicitly asked.',
    access: 'write',
  });
  expect(createdAgent.ok()).toBeTruthy();
  const agent = (await createdAgent.json()).agent as {
    id: string;
    name: string;
  };
  await openApp(page, 'Settings');
  if (isMobile)
    await settings(page)
      .getByLabel('Control panel', { exact: true })
      .selectOption('team');
  else
    await settings(page)
      .getByRole('button', { name: 'Team', exact: true })
      .click();
  await settings(page)
    .getByRole('button', { name: 'Create Invitation', exact: true })
    .click();
  const invite = settings(page).getByLabel('Invitation link', { exact: true });
  await expect(invite).toHaveValue(/#invite=/);
  const context = await browser.newContext({
    baseURL,
    viewport: page.viewportSize() ?? undefined,
    ...(isMobile
      ? { hasTouch: true, isMobile: true, deviceScaleFactor: 2 }
      : {}),
  });
  const member = await context.newPage();
  try {
    await member.goto(await invite.inputValue());
    const username = `member-${testInfo.project.name}`;
    await member.getByLabel('Your name', { exact: true }).fill('New Teammate');
    await member.getByLabel('Username', { exact: true }).fill(username);
    await member.getByLabel(/^Password/).fill('Another private test password');
    await member
      .getByRole('button', { name: 'Join Team', exact: true })
      .click();
    await openApp(member, 'Work');
    await expect(work(member)).toBeVisible();
    const room = await createRoom(member, `team-${testInfo.project.name}`);
    await post(
      member,
      room.name,
      'The team can create rooms and discuss work.',
    );
    const personalAgent = await mutate(member, '/agents', {
      name: 'My Writer',
      handle: `my-writer-${testInfo.project.name}`,
      instructions: 'Write when asked.',
      access: 'write',
    });
    expect(personalAgent.ok()).toBeTruthy();
    expect((await personalAgent.json()).agent.ownerUserId).toBe(
      (await (await member.request.get('/api/auth/status')).json()).user.id,
    );
    await openApp(member, 'Agents');
    const agents = member.locator('[data-window-id="agents:main"]');
    if (isMobile)
      await agents.getByLabel('Agent', { exact: true }).selectOption(agent.id);
    else
      await agents
        .getByRole('navigation', { name: 'Agents', exact: true })
        .getByRole('button')
        .filter({ hasText: agent.name })
        .click();
    const membership = agents.locator('li').filter({ hasText: room.name });
    await expect(
      membership.getByRole('button', { name: 'Join Room', exact: true }),
    ).toHaveCount(0);
    const shared = await mutate(
      page,
      `/rooms/${room.id}/members/${agent.id}`,
      {},
      'PUT',
    );
    expect(shared.ok()).toBeTruthy();
    await expect(membership).toContainText('Member');
    const members = await (
      await member.request.get(`/api/rooms/${room.id}/members`)
    ).json();
    expect(members.members.map((item: { id: string }) => item.id)).toContain(
      agent.id,
    );
    await expect(
      membership.getByRole('button', { name: 'Leave Room', exact: true }),
    ).toHaveCount(0);
    await agents.getByRole('button', { name: /^Close .+ — Agents$/ }).click();
    await openApp(member, 'Discussion');
    await workspace(member)
      .getByRole('button', { name: /^Close .*Discussion$/ })
      .click();
    await expect(workspace(member)).toHaveCount(0);
    const notice = await mutate(page, `/rooms/${room.id}/messages`, {
      requestId: randomUUID(),
      content: `@${username} Please review our onboarding guide.`,
    });
    expect(notice.ok()).toBeTruthy();
    await openInboxActivity(member);
    await member.getByRole('button', { name: /You were mentioned/ }).click();
    await expect(workspace(member)).toBeVisible();
    await expect(
      workspace(member).getByText(
        `@${username} Please review our onboarding guide.`,
        { exact: true },
      ),
    ).toBeVisible();
    if (isMobile)
      await settings(page)
        .getByLabel('Control panel', { exact: true })
        .selectOption('team');
    else
      await settings(page)
        .getByRole('button', { name: 'Team', exact: true })
        .click();
    const account = settings(page)
      .locator('li')
      .filter({ hasText: `@${username}` });
    await expect(account).toHaveCount(1);
    await account.getByRole('button', { name: 'Disable', exact: true }).click();
    const confirmation = page.getByRole('dialog', { name: 'Disable Account' });
    await expect(confirmation).toContainText(
      'their queued and active work will be canceled',
    );
    await confirmation
      .getByRole('button', { name: 'Cancel', exact: true })
      .click();
    expect((await member.request.get('/api/library')).status()).toBe(200);
    await account.getByRole('button', { name: 'Disable', exact: true }).click();
    await confirmation
      .getByRole('button', { name: 'Disable Account', exact: true })
      .click();
    await expect(
      member.getByRole('button', { name: 'Sign In', exact: true }),
    ).toBeVisible();
    expect((await member.request.get('/api/library')).status()).toBe(401);
  } finally {
    await context.close();
  }
});

test('file upload preserves originals and desktop controls fit the viewport', async ({
  page,
  isMobile,
}, testInfo) => {
  const room = await createRoom(page, `sources-${testInfo.project.name}`);
  const filename = `source-${testInfo.project.name}.txt`;
  await workspace(page)
    .getByLabel('Choose files to attach', { exact: true })
    .setInputFiles({
      name: filename,
      mimeType: 'text/plain',
      buffer: Buffer.from('Original customer notes.\n'),
    });
  const composer = workspace(page).getByRole('form', { name: 'Room composer' });
  await expect(composer.getByText(filename, { exact: true })).toBeVisible();
  await post(page, room.name, 'These are the original customer notes.');
  await workspace(page)
    .getByRole('button', { name: 'Files', exact: true })
    .click();
  const original = library(page)
    .getByRole('complementary', { name: 'Files resources' })
    .getByRole('button')
    .filter({ hasText: filename });
  await library(page)
    .getByRole('button', { name: 'Sources', exact: true })
    .click();
  await original.click();
  await library(page)
    .getByRole('button', { name: 'More Files actions', exact: true })
    .click();
  await expect(
    page.getByRole('menuitem', { name: 'Create Working Copy…', exact: true }),
  ).toBeVisible();
  await page.getByRole('menu').press('Escape');
  await expect(
    library(page).getByRole('button', { name: 'New Document', exact: true }),
  ).toBeDisabled();
  await expect(
    library(page).getByText('Original customer notes.', { exact: false }),
  ).toBeVisible();
  await expect(library(page).locator('.p9-window-title')).toHaveText(
    `${filename} — Files`,
  );
  await page.screenshot({ path: testInfo.outputPath('library-original.png') });
  await library(page)
    .getByRole('button', { name: `Close ${filename} — Files`, exact: true })
    .click();
  const win = workspace(page);
  const viewport = page.viewportSize()!;
  const rect = (await win.boundingBox())!;
  expect(rect.x).toBeGreaterThanOrEqual(0);
  expect(rect.x + rect.width).toBeLessThanOrEqual(viewport.width);
  expect(rect.y + rect.height).toBeLessThanOrEqual(viewport.height);
  if (isMobile) {
    await win
      .getByRole('combobox', { name: 'Room', exact: true })
      .selectOption(room.id);
  } else {
    const title = (await win.locator('.p9-window-titlebar').boundingBox())!;
    await page.mouse.move(
      title.x + title.width / 2,
      title.y + title.height / 2,
    );
    await page.mouse.down();
    await page.mouse.move(
      title.x + title.width / 2 + 20,
      title.y + title.height / 2 + 15,
      { steps: 5 },
    );
    await page.mouse.up();
    const moved = (await win.boundingBox())!;
    expect(moved.x).toBe(rect.x + 20);
    expect(moved.y).toBe(rect.y + 15);
  }
  const collapse = win.getByRole('button', { name: /^Collapse .*Discussion$/ });
  if (isMobile) await collapse.tap();
  else await collapse.click();
  await expect(win).toHaveClass(/is-shaded/);
  const expand = win.getByRole('button', { name: /^Expand .*Discussion$/ });
  if (isMobile) await expand.tap();
  else await expand.click();
  await expect(
    page.getByLabel(`Message ${room.name}`, { exact: true }),
  ).toBeVisible();
});

test('publication keeps newer typing private and immediate close flushes the editor', async ({
  page,
}, testInfo) => {
  const room = await createRoom(page, `autosave-${testInfo.project.name}`);
  await workspace(page)
    .getByRole('button', { name: 'Files', exact: true })
    .click();
  await newDocument(page, 'memo.md', 'The submitted document.');
  let release = () => {};
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  let committed = false;
  await page.route(
    `**/api/resources/${room.resourceId}/files`,
    async (route) => {
      if (route.request().method() !== 'PUT') return route.continue();
      const response = await route.fetch();
      expect(response.ok()).toBeTruthy();
      committed = true;
      await hold;
      await route.fulfill({ response });
    },
  );
  try {
    await library(page)
      .getByRole('button', { name: 'Publish Changes', exact: true })
      .click();
    await expect.poll(() => committed).toBe(true);
    await library(page)
      .getByLabel('Document content', { exact: true })
      .fill('Newer text remains my private draft.');
    release();
    await expect(
      library(page).getByText(
        'Earlier text published · newer private changes remain',
        { exact: true },
      ),
    ).toBeVisible();
    await expect(
      library(page).getByRole('button', {
        name: 'Publish Changes',
        exact: true,
      }),
    ).toBeEnabled();
    await page.unrouteAll({ behavior: 'wait' });
    await library(page)
      .getByLabel('Document content', { exact: true })
      .fill('Last keystrokes before closing.');
    await expect(library(page).locator('.p9-window-title')).toHaveText(
      `${room.name} — Files`,
    );
    await library(page)
      .getByRole('button', {
        name: `Close ${room.name} — Files`,
        exact: true,
      })
      .click();
    await expect(library(page)).toHaveCount(0);
    await expect
      .poll(
        async () =>
          (
            await (
              await page.request.get(
                `/api/me/drafts/document?key=${room.resourceId}:memo.md`,
              )
            ).json()
          ).draft.value?.content,
      )
      .toBe('Last keystrokes before closing.');
    await workspace(page)
      .getByRole('button', { name: 'Files', exact: true })
      .click();
    await library(page)
      .getByRole('button', { name: 'Edit Text', exact: true })
      .click();
    await expect(
      library(page).getByLabel('Document content', { exact: true }),
    ).toHaveValue('Last keystrokes before closing.');
    const files = await (
      await page.request.get(`/api/resources/${room.resourceId}/files`)
    ).json();
    const shared = await page.request.get(
      `/api/resources/${room.resourceId}/file?path=memo.md&commit=${files.commit}`,
    );
    expect(await shared.text()).toBe('The submitted document.');
  } finally {
    release();
  }
});

test('history inspects exact versions, downloads differences, and confirms restoration', async ({
  page,
}, testInfo) => {
  const room = await createRoom(page, `history-${testInfo.project.name}`);
  await workspace(page)
    .getByRole('button', { name: 'Files', exact: true })
    .click();
  await newDocument(page, 'proposal.md', 'First published draft.');
  await library(page)
    .getByRole('button', { name: 'Publish Changes', exact: true })
    .click();
  await expect(
    library(page).getByText('Published to shared files.', { exact: true }),
  ).toBeVisible();
  await expect(
    library(page).getByRole('button', { name: 'Publish Changes', exact: true }),
  ).toBeDisabled();
  await library(page)
    .getByLabel('Document content', { exact: true })
    .fill('Revised published draft.');
  await expect(
    library(page).getByRole('button', { name: 'Publish Changes', exact: true }),
  ).toBeEnabled();
  await library(page)
    .getByRole('button', { name: 'Publish Changes', exact: true })
    .click();
  await expect(
    library(page).getByText('Published to shared files.', { exact: true }),
  ).toBeVisible();
  await expect(
    library(page).getByRole('button', { name: 'Publish Changes', exact: true }),
  ).toBeDisabled();
  const latest = await (
    await page.request.get(`/api/resources/${room.resourceId}/files`)
  ).json();
  await library(page)
    .getByRole('button', { name: 'Back to Preview', exact: true })
    .click();
  await library(page)
    .getByRole('button', { name: 'Sources', exact: true })
    .click();
  await library(page)
    .getByRole('complementary', { name: 'Files resources' })
    .getByRole('button')
    .filter({ hasText: `${room.name} files` })
    .click();
  await expect(
    library(page).getByText('Revised published draft.', { exact: true }),
  ).toBeVisible();
  await library(page)
    .getByRole('button', { name: 'History', exact: true })
    .click();
  const versions = library(page).locator('.camp-library-history article');
  await expect(versions).toHaveCount(2);
  await expect(
    library(page).getByRole('button', { name: 'Back to Files', exact: true }),
  ).toHaveCount(1);
  await expect(
    versions.first().getByText('Checks not run', { exact: true }),
  ).toHaveCount(0);
  await expect(
    versions.first().locator('.camp-library-version-meta'),
  ).toContainText(owner.name);
  const headerBounds = await library(page)
    .getByRole('heading', { name: 'Shared version history', exact: true })
    .boundingBox();
  const firstBounds = await versions.first().boundingBox();
  expect(headerBounds).not.toBeNull();
  expect(firstBounds).not.toBeNull();
  expect(
    firstBounds!.y - (headerBounds!.y + headerBounds!.height),
  ).toBeGreaterThanOrEqual(11);
  await expect(
    versions.first().getByText('Current version', { exact: true }),
  ).toBeVisible();
  const currentMore = versions.first().getByRole('button', {
    name: 'More version actions',
    exact: true,
  });
  await currentMore.focus();
  await currentMore.press('ArrowDown');
  await expect(page.getByRole('menu')).toBeVisible();
  await expect(
    page.getByRole('menuitem', { name: 'Restore Version…', exact: true }),
  ).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(currentMore).toBeFocused();
  await currentMore.click();
  await page
    .getByRole('menuitem', { name: 'Version Details…', exact: true })
    .click();
  const details = page.getByRole('dialog', {
    name: 'Version Details',
    exact: true,
  });
  await expect(details).toContainText(`${room.name} files`);
  await expect(details).toContainText(latest.commit);
  await expect(
    details.getByText('Checks not run', { exact: true }),
  ).toBeVisible();
  await details.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(currentMore).toBeFocused();
  await expect(
    library(page).getByRole('link', { name: 'Download Patch', exact: true }),
  ).toHaveCount(0);
  await versions
    .nth(1)
    .getByRole('button', { name: 'View Version', exact: true })
    .click();
  await expect(
    library(page).getByText('Historical version · read only', { exact: true }),
  ).toBeVisible();
  await expect(
    library(page).getByText('First published draft.', { exact: true }),
  ).toBeVisible();
  await expect(
    library(page).getByRole('button', { name: 'Edit Text', exact: true }),
  ).toBeDisabled();
  await expect(
    library(page).getByRole('button', { name: 'New Document', exact: true }),
  ).toBeDisabled();
  const originalDownload = page.waitForEvent('download');
  await library(page)
    .getByRole('link', { name: 'Download proposal.md', exact: true })
    .click();
  const original = await originalDownload;
  expect(await readFile((await original.path())!, 'utf8')).toBe(
    'First published draft.',
  );
  expect(
    (
      await (
        await page.request.get(`/api/resources/${room.resourceId}/files`)
      ).json()
    ).commit,
  ).toBe(latest.commit);
  await library(page)
    .getByRole('button', { name: 'History', exact: true })
    .click();
  await versions
    .first()
    .getByRole('button', { name: 'More version actions', exact: true })
    .click();
  await page
    .getByRole('menuitem', { name: 'Compare with Previous', exact: true })
    .click();
  const changes = library(page).getByLabel('Version differences', {
    exact: true,
  });
  await expect(changes).toContainText('-First published draft.');
  await expect(changes).toContainText('+Revised published draft.');
  const patchDownload = page.waitForEvent('download');
  await library(page)
    .getByRole('link', { name: 'Download Patch', exact: true })
    .click();
  const patch = await patchDownload;
  const text = await readFile((await patch.path())!, 'utf8');
  const response = await page.request.get(
    (await library(page)
      .getByRole('link', { name: 'Download Patch', exact: true })
      .getAttribute('href'))!,
  );
  expect(response.ok()).toBeTruthy();
  expect(text).toBe(await response.text());
  expect(text).toContain('-First published draft.');
  expect(text).toContain('+Revised published draft.');
  await library(page)
    .getByRole('button', { name: 'Back to History', exact: true })
    .click();
  await library(page)
    .getByRole('button', { name: 'Back to Files', exact: true })
    .click();
  await library(page)
    .getByRole('button', { name: 'Return to Latest', exact: true })
    .click();
  await expect(
    library(page).getByText('Revised published draft.', { exact: true }),
  ).toBeVisible();
  await expect(
    library(page).getByRole('button', { name: 'Edit Text', exact: true }),
  ).toBeEnabled();
  const history = await (
    await page.request.get(`/api/resources/${room.resourceId}/history`)
  ).json();
  expect(history.publications).toHaveLength(2);
  expect(history.publications[0].commit).toBe(latest.commit);
  const restoreBodies: {
    expectedCommit: string;
    commit: string;
    requestId: string;
  }[] = [];
  page.on('request', (request) => {
    if (
      request.method() === 'POST' &&
      request.url().endsWith(`/api/resources/${room.resourceId}/restore`)
    )
      restoreBodies.push(request.postDataJSON());
  });
  await library(page)
    .getByRole('button', { name: 'History', exact: true })
    .click();
  const olderMore = versions
    .nth(1)
    .getByRole('button', { name: 'More version actions', exact: true });
  await olderMore.click();
  await page
    .getByRole('menuitem', { name: 'Restore Version…', exact: true })
    .click();
  const confirmation = page.getByRole('dialog', {
    name: 'Restore Shared Files',
    exact: true,
  });
  await expect(confirmation).toContainText(
    `all shared files in “${room.name} files”`,
  );
  await expect(confirmation).toContainText('creates a new shared version');
  await expect(confirmation).toContainText('current version stays in history');
  await confirmation
    .getByRole('button', { name: 'Cancel', exact: true })
    .click();
  expect(restoreBodies).toHaveLength(0);
  expect(
    (
      await (
        await page.request.get(`/api/resources/${room.resourceId}/files`)
      ).json()
    ).commit,
  ).toBe(latest.commit);
  await olderMore.click();
  await page
    .getByRole('menuitem', { name: 'Restore Version…', exact: true })
    .click();
  await confirmation
    .getByRole('button', { name: 'Restore Version', exact: true })
    .click();
  await expect(versions).toHaveCount(3);
  expect(restoreBodies).toHaveLength(1);
  expect(restoreBodies[0]).toMatchObject({
    expectedCommit: latest.commit,
    commit: history.publications[1].commit,
  });
  expect(restoreBodies[0].requestId).toBeTruthy();
  const restored = await (
    await page.request.get(`/api/resources/${room.resourceId}/files`)
  ).json();
  expect(restored.commit).not.toBe(latest.commit);
  expect(restored.commit).not.toBe(history.publications[1].commit);
  const restoredFile = await page.request.get(
    `/api/resources/${room.resourceId}/file?path=proposal.md&commit=${restored.commit}`,
  );
  expect(await restoredFile.text()).toBe('First published draft.');
  await expect(
    versions.first().getByText('Restored version', { exact: true }),
  ).toBeVisible();
  await expect(
    versions.first().getByText('Current version', { exact: true }),
  ).toBeVisible();
  await library(page)
    .getByRole('button', { name: 'Back to Files', exact: true })
    .click();
  await expect(
    library(page).getByText('First published draft.', { exact: true }),
  ).toBeVisible();
  await library(page)
    .getByRole('button', { name: 'History', exact: true })
    .click();
  await versions
    .nth(1)
    .getByRole('button', { name: 'More version actions', exact: true })
    .click();
  await page
    .getByRole('menuitem', { name: 'Restore Version…', exact: true })
    .click();
  await expect(confirmation).toBeVisible();
  const backgroundEdit = await mutate(
    page,
    `/resources/${room.resourceId}/files`,
    {
      requestId: randomUUID(),
      expectedCommit: restored.commit,
      path: 'background.md',
      content: 'A newer shared file must survive the stale restore.',
    },
    'PUT',
  );
  expect(backgroundEdit.ok()).toBe(true);
  const newer = await backgroundEdit.json();
  await expect(versions).toHaveCount(4);
  const rejectedRestore = page.waitForResponse(
    (response) =>
      response.url().endsWith(`/api/resources/${room.resourceId}/restore`) &&
      response.request().method() === 'POST',
  );
  await confirmation
    .getByRole('button', { name: 'Restore Version', exact: true })
    .click();
  expect((await rejectedRestore).status()).toBe(409);
  expect(restoreBodies).toHaveLength(2);
  expect(restoreBodies[1]).toMatchObject({
    expectedCommit: restored.commit,
    commit: history.publications[0].commit,
  });
  await expect(library(page).getByRole('alert')).toBeVisible();
  const afterConflict = await (
    await page.request.get(`/api/resources/${room.resourceId}/files`)
  ).json();
  expect(afterConflict.commit).toBe(newer.resource.currentCommit);
  const retainedNewFile = await page.request.get(
    `/api/resources/${room.resourceId}/file?path=background.md&commit=${afterConflict.commit}`,
  );
  expect(await retainedNewFile.text()).toBe(
    'A newer shared file must survive the stale restore.',
  );
});

test('Platinum control panels stay usable in a narrow window with keyboard navigation', async ({
  page,
  isMobile,
}, testInfo) => {
  await openApp(page, 'Settings');
  const win = settings(page);
  const chooser = win.getByLabel('Control panel', { exact: true });
  if (!isMobile) {
    await expect(chooser).toBeHidden();
    const edge = (await win.locator('[data-resize="e"]').boundingBox())!;
    const before = (await win.boundingBox())!;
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
  await chooser.focus();
  await chooser.press('End');
  await chooser.press('Enter');
  await expect(chooser).toHaveValue('account');
  await chooser.press('Home');
  await chooser.press('Enter');
  await expect(chooser).toHaveValue('readiness');
  await chooser.press('ArrowDown');
  await chooser.press('ArrowDown');
  await chooser.press('Enter');
  await expect(chooser).toHaveValue('models');
  await expect(
    win.getByRole('group', { name: 'Model connection', exact: true }),
  ).toBeVisible();
  await expect(win.getByLabel('API key', { exact: true })).toHaveValue('');
  for (const section of [
    'environments',
    'storage',
    'team',
    'appearance',
    'account',
  ]) {
    await chooser.selectOption(section);
    const overflow = await win
      .locator('.camp-settings')
      .evaluate((element) => element.scrollWidth > element.clientWidth);
    expect(overflow, `${section} should fit the window width`).toBe(false);
  }
  await page.screenshot({
    path: testInfo.outputPath('platinum-control-panel.png'),
  });
});
