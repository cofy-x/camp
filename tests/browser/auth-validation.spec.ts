import { expect, test, type Route } from '@playwright/test';
import { remoteBrowserEnvironment } from './remote-browser-helpers';
import {
  openAccountSettings,
  openApp,
  settings,
  workspace,
} from './team-helpers';
import { watchPageErrors } from './page-errors';

const flows = [
  { mode: 'setup', heading: 'Welcome to Camp', action: 'Create Team' },
  { mode: 'login', heading: 'Welcome back', action: 'Sign In' },
  { mode: 'accept-invite', heading: 'Join your team', action: 'Join Team' },
] as const;

for (const { mode, heading, action } of flows) {
  test(`username constraints prevent malformed ${mode} requests`, async ({
    page,
    browserName,
    isMobile,
  }) => {
    const errors = watchPageErrors(page, browserName);
    const patternErrors: string[] = [];
    page.on('console', (message) => {
      if (/pattern|regular expression|regexp/i.test(message.text()))
        patternErrors.push(message.text());
    });
    await page.route('**/api/auth/status', (route) =>
      route.fulfill({
        json: {
          setupRequired: mode === 'setup',
          user: null,
          team: { id: 'default', name: 'Camp', updatedAt: '' },
        },
      }),
    );
    const requests: { path: string; body: unknown }[] = [];
    await page.route(/\/api\/auth\/(setup|login|accept-invite)$/, (route) => {
      requests.push({
        path: new URL(route.request().url()).pathname,
        body: route.request().postDataJSON(),
      });
      return route.fulfill({
        status: 400,
        json: {
          code: 'validation_test',
          error: 'Authentication request recorded for validation test.',
        },
      });
    });
    await page.goto(
      mode === 'accept-invite' ? '/#invite=browser-test-invite' : '/',
    );
    await expect(
      page.getByRole('heading', { name: heading, exact: true }),
    ).toBeVisible();
    if (mode === 'setup') {
      await page.getByLabel('Team name', { exact: true }).fill('Browser Team');
      await page.getByLabel(/^Setup token/).fill('browser-test-setup-token');
    }
    if (mode !== 'login')
      await page
        .getByLabel('Your name', { exact: true })
        .fill('Browser Member');
    const password = 'Browser validation test password';
    await page.getByLabel(/^Password/).fill(password);

    const username = page.getByLabel('Username', { exact: true });
    const submit = page.getByRole('button', { name: action, exact: true });
    await expect(username).toHaveAttribute('minlength', '3');
    await expect(username).toHaveAttribute('maxlength', '32');
    for (const value of [
      'abc',
      'valid-user',
      'valid_user',
      'a1_-',
      'a'.repeat(32),
    ]) {
      await username.fill(value);
      expect(
        await username.evaluate((input: HTMLInputElement) =>
          input.checkValidity(),
        ),
        value,
      ).toBe(true);
    }
    // Native editing also enforces the maximum when another character is typed.
    await username.pressSequentially('b');
    await expect(username).toHaveValue('a'.repeat(32));

    for (const value of [
      'invalid!name',
      '1starts-with-number',
      '-starts-with-hyphen',
      '_starts-with-underscore',
      'Uppercase',
      'with space',
      'with/slash',
      '用户abc',
      'ab',
      '',
    ]) {
      await username.fill(value);
      expect(
        await username.evaluate((input: HTMLInputElement) => ({
          valid: input.checkValidity(),
          patternMismatch: input.validity.patternMismatch,
          valueMissing: input.validity.valueMissing,
        })),
        value,
      ).toEqual({
        valid: false,
        patternMismatch: value !== '',
        valueMissing: value === '',
      });
      if (isMobile) await submit.tap();
      else await submit.click();
      await expect(username).toBeFocused();
      await expect(username).toHaveValue(value);
      await expect(page.getByLabel(/^Password/)).toHaveValue(password);
      expect(requests, value).toEqual([]);
    }
    // A programmatic value must still obey the pattern beyond maxlength.
    await username.evaluate((input: HTMLInputElement) => {
      input.value = 'a'.repeat(33);
    });
    expect(
      await username.evaluate((input: HTMLInputElement) => ({
        valid: input.checkValidity(),
        patternMismatch: input.validity.patternMismatch,
      })),
    ).toEqual({ valid: false, patternMismatch: true });
    await username.press('Enter');
    expect(requests).toEqual([]);

    await expect(username).toHaveAccessibleDescription(
      '3–32 lowercase letters, numbers, hyphens or underscores. Start with a letter.',
    );
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
    await username.fill('valid-user');
    await username.press('Enter');
    await expect(page.getByRole('alert')).toHaveText(
      'Authentication request recorded for validation test.',
    );
    expect(requests).toEqual([
      {
        path: `/api/auth/${mode}`,
        body: {
          username: 'valid-user',
          password,
          ...(mode === 'setup' ? { teamName: 'Browser Team' } : {}),
          ...(mode !== 'login'
            ? {
                name: 'Browser Member',
                token:
                  mode === 'setup'
                    ? 'browser-test-setup-token'
                    : 'browser-test-invite',
              }
            : {}),
        },
      },
    ]);
    expect(patternErrors).toEqual([]);
    expect(errors.errors).toEqual([]);
  });
}

for (const [viewport, size] of [
  ['normal', { width: 1440, height: 900 }],
  ['short', { width: 1024, height: 480 }],
  ['narrow', { width: 390, height: 844 }],
] as const) {
  test(`a repeated sign-out waits for its sole logout before the next sign-in at ${viewport} size`, async ({
    page,
    browserName,
  }, info) => {
    await page.setViewportSize(size);
    const remote = await remoteBrowserEnvironment(info, browserName);
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    try {
      let captureUnread!: (route: Route) => void;
      const unread = new Promise<Route>((resolve) => {
        captureUnread = resolve;
      });
      await page.route('**/api/me/inbox/unread', captureUnread, { times: 1 });
      const account = await remote.setup(page);
      const heldRead = await unread;
      const replies: number[] = [];
      await page.route('**/api/auth/logout', async (route) => {
        const response = await route.fetch();
        replies.push(response.status());
        await held;
        await route.fulfill({ response });
      });
      let logins = 0;
      page.on('request', (request) => {
        if (request.url().endsWith('/api/auth/login')) logins++;
      });
      await openAccountSettings(page);
      await settings(page)
        .getByRole('button', { name: 'Sign Out', exact: true })
        .dblclick();
      await expect.poll(() => replies.length).toBeGreaterThan(0);
      const expired = await heldRead.fetch();
      expect(expired.status()).toBe(401);
      await heldRead.fulfill({ response: expired });
      await expect(
        page.getByRole('heading', { name: 'Signing out…' }),
      ).toBeVisible();
      await info.attach('sign-out-pending', {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
      expect(replies).toEqual([200]);
      const action = page.getByRole('button', { name: 'Sign In', exact: true });
      await expect(action).toHaveCount(0);
      await expect(page.getByLabel('Username', { exact: true })).toHaveCount(0);
      expect(logins).toBe(0);
      release();
      await page.getByLabel('Username', { exact: true }).fill(account.username);
      await page.getByLabel(/^Password/).fill(account.password);
      await action.click();
      await expect(page.getByRole('menubar')).toBeVisible();
      expect(logins).toBe(1);
      const status = await page.request.get(remote.origin + '/api/auth/status');
      expect((await status.json()).user?.username).toBe(account.username);
    } finally {
      release();
      await remote.close();
    }
  });
}

test('draft and network failures leave sign-out available for an explicit retry', async ({
  page,
  browserName,
}, info) => {
  const remote = await remoteBrowserEnvironment(info, browserName);
  try {
    await remote.setup(page);
    let attempts = 0;
    await page.route('**/api/auth/logout', async (route) => {
      attempts++;
      if (attempts === 1) return route.abort();
      return route.continue();
    });
    let rejectDraft = true;
    await page.route('**/api/me/drafts/conversation', (route) => {
      if (rejectDraft && route.request().method() === 'PUT')
        return route.fulfill({
          status: 503,
          json: { code: 'unavailable', error: 'Draft save unavailable.' },
        });
      return route.continue();
    });
    await openApp(page, 'Discussion');
    const message = workspace(page).getByLabel('Message general', {
      exact: true,
    });
    await message.fill('Keep this conversation draft.');
    await expect(
      workspace(page)
        .getByRole('alert')
        .filter({ hasText: 'Draft save unavailable.' }),
    ).toBeVisible();
    await openAccountSettings(page);
    const signOut = settings(page).getByRole('button', {
      name: 'Sign Out',
      exact: true,
    });
    await signOut.click();
    await expect(settings(page).getByRole('alert')).toContainText(
      'A private draft could not be saved.',
    );
    expect(attempts).toBe(0);
    await expect(signOut).toBeEnabled();
    rejectDraft = false;
    await openApp(page, 'Discussion');
    await expect(message).toHaveValue('Keep this conversation draft.');
    await workspace(page)
      .getByRole('button', { name: 'Compare Private Drafts', exact: true })
      .click();
    await workspace(page)
      .getByRole('button', { name: 'Save My Draft', exact: true })
      .click();
    await expect(
      workspace(page).getByRole('button', {
        name: 'Compare Private Drafts',
        exact: true,
      }),
    ).toHaveCount(0);
    await openAccountSettings(page);
    await signOut.click();
    await expect(settings(page).getByRole('alert')).toContainText(
      'Cannot reach the desktop server.',
    );
    await expect(signOut).toBeEnabled();
    await signOut.click();
    await expect(
      page.getByRole('button', { name: 'Sign In', exact: true }),
    ).toBeVisible();
    expect(attempts).toBe(2);
  } finally {
    await remote.close();
  }
});
