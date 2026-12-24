import { randomUUID } from 'node:crypto';
import {
  expect,
  test,
  type Browser,
  type Locator,
  type Page,
} from '@playwright/test';
import type { AttentionPage } from '../../apps/dashboard/src/features/attention/api';
import type { Review } from '../../apps/dashboard/src/features/reviews/api';
import type { WorkItem } from '../../apps/dashboard/src/features/workitems/api';
import type { Runner } from '../../apps/dashboard/src/features/runners/api';
import type { Room } from '../../apps/dashboard/src/features/workspace/api';
import type { InboxItem } from '../../apps/dashboard/src/team/api';
import { watchPageErrors } from './page-errors';
import { remoteBrowserEnvironment } from './remote-browser-helpers';
import {
  campDesktop,
  createRoom,
  inboxToggle,
  mutate,
  openApp,
  openInboxActivity,
  signIn,
  work,
  inbox,
  workspace,
} from './team-helpers';

const workDetail = (page: Page) =>
  work(page).getByRole('region', { name: 'Work item detail', exact: true });
const reviewDetail = (page: Page) =>
  workspace(page).getByRole('region', { name: 'Document review', exact: true });

const queue = (page: Page) =>
  inbox(page).getByRole('list', { name: 'Needs me', exact: true });

async function pending(page: Page, roomId = ''): Promise<AttentionPage> {
  const response = await page.request.get(
    `/api/attention?${new URLSearchParams({ roomId, kind: 'all', limit: '20' })}`,
  );
  expect(response.ok()).toBe(true);
  return response.json();
}

async function notices(page: Page): Promise<InboxItem[]> {
  return (await (await page.request.get('/api/me/inbox')).json()).items;
}

async function openPending(page: Page) {
  await openApp(page, 'Inbox');
  await inbox(page).getByRole('tab', { name: 'Needs me', exact: true }).click();
  return queue(page);
}

async function filterInbox(page: Page, roomId = '') {
  await openPending(page);
  const filter = inbox(page).getByRole('combobox', {
    name: 'Room',
    exact: true,
  });
  if (roomId || (await filter.isVisible())) await filter.selectOption(roomId);
  return queue(page);
}

type Remote = Awaited<ReturnType<typeof remoteBrowserEnvironment>>;
const remoteTest = test.extend<{ remote: Remote }>({
  remote: async ({ browserName }, use, info) => {
    const remote = await remoteBrowserEnvironment(info, browserName);
    try {
      await use(remote);
    } finally {
      await remote.close();
    }
  },
  baseURL: async ({ remote }, use) => {
    await use(remote.origin);
  },
});

remoteTest(
  'Needs me opens the rule for an unavailable Work follow-up @work-loop',
  async ({ page, browserName, remote }) => {
    const errors = watchPageErrors(page, browserName);
    await remote.setup(page);
    const room = await createRoom(page, 'Customer notes');
    const enrollment = await mutate(page, '/runner-enrollments', {
      name: 'Follow-up Runner',
    });
    expect(enrollment.ok()).toBe(true);
    const { token } = await enrollment.json();
    await remote.join('follow-up-runner', token);
    let runnerId = '';
    await expect
      .poll(async () => {
        const { runners } = (await (
          await page.request.get('/api/runners')
        ).json()) as { runners: Runner[] };
        runnerId =
          runners.find((runner) => runner.online && runner.capabilities.ready)
            ?.id ?? '';
        return runnerId;
      })
      .not.toBe('');
    const { rooms } = (await (await page.request.get('/api/rooms')).json()) as {
      rooms: Room[];
    };
    const assigned = await mutate(
      page,
      `/rooms/${room.id}/runner`,
      {
        runnerId,
        revision: rooms.find((candidate) => candidate.id === room.id)!
          .runnerRevision,
      },
      'PUT',
    );
    expect(assigned.ok()).toBe(true);
    const sourceResponse = await mutate(
      page,
      `/rooms/${room.id}/github-sources`,
      {
        requestId: randomUUID(),
        repository: 'camp-example/notes',
        secret: 'private-synthetic-follow-up-webhook-secret',
      },
    );
    expect(sourceResponse.ok(), await sourceResponse.text()).toBe(true);
    const { source } = await sourceResponse.json();
    const { members } = await (
      await page.request.get(`/api/rooms/${room.id}/members`)
    ).json();
    expect(members).toHaveLength(1);
    const granted = await mutate(
      page,
      `/runners/${runnerId}/agents/${members[0].id}`,
      {},
      'PUT',
    );
    expect(granted.ok(), await granted.text()).toBe(true);
    const rulePath = `/rooms/${room.id}/automation-policies/${source.id}`;
    const ruleInput = {
      enabled: true,
      mode: 'auto',
      rules: 'Summarize customer feedback when the follow-up is due.',
      allowedActorIds: ['42'],
      participantAgentIds: [members[0].id],
      firstAgentId: members[0].id,
      maxTurns: 1,
      maxModelRequests: 4,
      dailyEvaluations: 2,
      dailyTasks: 2,
    };
    const rule = await mutate(
      page,
      rulePath,
      { ...ruleInput, requestId: randomUUID(), revision: 0 },
      'PUT',
    );
    expect(rule.ok(), await rule.text()).toBe(true);
    const { policy } = await rule.json();
    const created = await mutate(page, `/rooms/${room.id}/work-items`, {
      requestId: randomUUID(),
      goal: 'Summarize weekly customer feedback',
      policyId: policy.id,
      policyRevision: policy.revision,
    });
    expect(created.ok(), await created.text()).toBe(true);
    const { item } = (await created.json()) as { item: WorkItem };
    const disabled = await mutate(
      page,
      rulePath,
      {
        ...ruleInput,
        requestId: randomUUID(),
        revision: policy.revision,
        enabled: false,
      },
      'PUT',
    );
    expect(disabled.ok()).toBe(true);
    const scheduled = await mutate(
      page,
      `/work-items/${item.id}/actions/wait`,
      {
        requestId: randomUUID(),
        revision: item.revision,
        waitCondition: 'The weekly feedback is ready.',
        resumeAt: new Date(Date.now() + 2000).toISOString(),
      },
    );
    expect(scheduled.ok(), await scheduled.text()).toBe(true);
    const read = async () =>
      (
        (await (
          await page.request.get(`/api/work-items/${item.id}`)
        ).json()) as { item: WorkItem }
      ).item;
    await expect
      .poll(async () => (await read()).workRecovery?.kind)
      .toBe('review_rule');
    const paused = await read();
    expect(paused.workRecovery!.sourceId).toBe(source.id);
    expect(paused.usage.tasks).toBe(0);
    const row = (await openPending(page))
      .getByRole('button')
      .filter({ hasText: item.goal });
    await expect(row).toContainText(paused.workRecovery!.message);
    await row.press('Enter');
    await expect(
      workDetail(page)
        .getByRole('status')
        .filter({ hasText: paused.workRecovery!.message }),
    ).toBeVisible();
    await expect(workDetail(page).getByLabel('Your answer')).toHaveCount(0);
    const reviewRule = workDetail(page).getByRole('button', {
      name: 'Review rule…',
      exact: true,
    });
    await reviewRule.press('Enter');
    const settings = workspace(page).getByRole('region', {
      name: 'Room management',
      exact: true,
    });
    await expect(
      settings.getByRole('combobox', { name: 'Event source' }),
    ).toHaveValue(source.id);
    await expect(
      settings.getByRole('button', { name: 'Back to Discussion', exact: true }),
    ).toBeFocused();
    expect((await read()).usage).toEqual(paused.usage);
    expect((await read()).revision).toBe(paused.revision);
    expect((await pending(page, room.id)).items).toHaveLength(1);
    expect(errors.errors).toEqual([]);
  },
);

async function question(
  page: Page,
  roomId: string,
  goal: string,
  questionText = `Which date should we use for ${goal}?`,
) {
  const created = await mutate(page, `/rooms/${roomId}/work-items`, {
    requestId: randomUUID(),
    goal,
  });
  expect(created.ok()).toBe(true);
  const { item } = (await created.json()) as { item: WorkItem };
  const asked = await mutate(
    page,
    `/work-items/${item.id}/actions/request_judgment`,
    {
      requestId: randomUUID(),
      revision: item.revision,
      comment: 'The customer needs one explicit decision.',
      question: questionText,
    },
  );
  expect(asked.ok()).toBe(true);
  const saved = ((await asked.json()) as { item: WorkItem }).item;
  expect(saved.currentDecision).toEqual({
    kind: 'judgment',
    text: questionText,
    options: [],
  });
  return { ...saved, question: questionText };
}

async function saveFile(page: Page, resourceId: string, content: string) {
  const before = await (
    await page.request.get(`/api/resources/${resourceId}/files`)
  ).json();
  const saved = await mutate(
    page,
    `/resources/${resourceId}/files`,
    {
      requestId: randomUUID(),
      expectedCommit: before.commit,
      path: 'attention-review.md',
      content,
    },
    'PUT',
  );
  expect(saved.ok()).toBe(true);
  return (
    await (await page.request.get(`/api/resources/${resourceId}/files`)).json()
  ).commit as string;
}

async function requestReview(
  page: Page,
  room: { id: string; resourceId: string },
  commit: string,
  reviewerUserId: string,
  title: string,
) {
  const response = await mutate(page, `/rooms/${room.id}/reviews`, {
    requestId: randomUUID(),
    resourceId: room.resourceId,
    path: 'attention-review.md',
    commit,
    reviewerUserId,
    title,
  });
  expect(response.ok()).toBe(true);
  return ((await response.json()) as { review: Review }).review;
}

async function readReview(page: Page, id: string) {
  return (
    (await (await page.request.get(`/api/reviews/${id}`)).json()) as {
      review: Review;
    }
  ).review;
}

async function actReview(
  page: Page,
  review: Review,
  action: 'cancel' | 'request_changes' | 'resubmit',
  commit?: string,
) {
  const response = await mutate(page, `/reviews/${review.id}/actions`, {
    requestId: randomUUID(),
    revision: review.revision,
    action,
    comment: 'Keep the owner and the next action explicit.',
    ...(commit ? { commit } : {}),
  });
  expect(response.ok()).toBe(true);
  return ((await response.json()) as { review: Review }).review;
}

async function teammate(browser: Browser, owner: Page, baseURL?: string) {
  const invitation = await mutate(owner, '/team/invites', {});
  expect(invitation.ok()).toBe(true);
  const { token } = await invitation.json();
  const touch = await owner.evaluate(() => navigator.maxTouchPoints > 0);
  const context = await browser.newContext({
    baseURL,
    viewport: owner.viewportSize() ?? undefined,
    ...(touch ? { hasTouch: true, isMobile: true, deviceScaleFactor: 2 } : {}),
  });
  const page = await context.newPage();
  await page.goto('/');
  const response = await mutate(page, '/auth/accept-invite', {
    token,
    username: `attention-${randomUUID().slice(0, 8)}`,
    name: 'Attention teammate',
    password: 'A private attention browser test password',
  });
  expect(response.ok()).toBe(true);
  const { user } = (await response.json()) as { user: { id: string } };
  await page.reload();
  await openApp(page, 'Work');
  await expect(work(page)).toBeVisible();
  return { context, page, user };
}

async function readableFeedback(row: Locator) {
  const colors = await row.evaluate((button) => {
    const style = getComputedStyle(button);
    return {
      background: style.backgroundColor,
      text: style.color,
      metadata: getComputedStyle(button.querySelector('small')!).color,
      action: getComputedStyle(
        button.querySelector('.attention-action, .camp-inbox-unread')!,
      ).color,
    };
  });
  const luminance = (color: string) =>
    color
      .match(/[\d.]+/g)!
      .slice(0, 3)
      .map(Number)
      .map((value) => {
        const channel = value / 255;
        return channel <= 0.04045
          ? channel / 12.92
          : ((channel + 0.055) / 1.055) ** 2.4;
      })
      .reduce(
        (sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index],
        0,
      );
  for (const text of [colors.text, colors.metadata, colors.action]) {
    const values = [luminance(text), luminance(colors.background)];
    expect(
      (Math.max(...values) + 0.05) / (Math.min(...values) + 0.05),
    ).toBeGreaterThanOrEqual(4.5);
  }
  return colors;
}

remoteTest(
  'Inbox keeps question actions and unread details in view across room names and scripts',
  async ({ page, remote }, info) => {
    await remote.setup(page, { teamName: '北岸编辑部', name: '林夏' });

    async function room(name: string) {
      const response = await mutate(page, '/rooms', { name });
      expect(response.ok()).toBe(true);
      return ((await response.json()) as { room: Room }).room;
    }

    const guide = await room('杭州特辑');
    const letters = await room('周末来信');
    await question(
      page,
      guide.id,
      '选定杭州特辑封面',
      '封面用断桥晨雾还是西泠落日？',
    );
    await question(
      page,
      letters.id,
      '安排本周推送',
      '读者来信周五傍晚发，还是周六上午发？',
    );
    await openPending(page);
    const panel = inbox(page).getByRole('tabpanel');
    const checkRows = async (label: string) => {
      const rows = panel.getByRole('list').getByRole('button');
      await expect(rows).toHaveCount(2);
      for (const row of await rows.all()) {
        await expect(row.getByText(label, { exact: true })).toBeInViewport({
          ratio: 1,
        });
        expect(
          await row.evaluate((el) => el.scrollWidth <= el.clientWidth),
        ).toBe(true);
      }
    };
    await checkRows('Answer…');
    await expect(
      panel.getByRole('combobox', { name: 'Room' }),
    ).toBeInViewport();
    await page.mouse.move(0, 0);
    await page.screenshot({ path: info.outputPath('inbox.png') });
    await inbox(page)
      .getByRole('tab', { name: /^Activity/ })
      .click();
    await checkRows('Unread');
    await expect(panel.getByText(guide.name, { exact: true })).toBeInViewport();
    await expect(
      panel.getByText(letters.name, { exact: true }),
    ).toBeInViewport();
    await page.mouse.move(0, 0);
    await page.screenshot({ path: info.outputPath('activity.png') });
  },
);

test('Inbox keeps readable feedback and reachable tabs while each view starts at its first item', async ({
  page: ownerPage,
  browser,
  baseURL,
}) => {
  await signIn(ownerPage);
  await ownerPage.setViewportSize({ width: 390, height: 540 });
  const room = await createRoom(
    ownerPage,
    `Inbox scrolling ${randomUUID().slice(0, 8)}`,
  );
  const member = await teammate(browser, ownerPage, baseURL);
  const page = member.page;
  try {
    for (let index = 0; index < 7; index++)
      await question(
        page,
        room.id,
        `Choose the customer update priorities and next steps ${index}`,
      );
    await page.setViewportSize({ width: 820, height: 440 });
    const originalNotices = await notices(page);
    await openPending(page);
    const needs = queue(page).getByRole('button');
    const nextPage = inbox(page).getByRole('button', {
      name: 'Next',
      exact: true,
    });
    await expect(needs).toHaveCount(7);
    await expect(nextPage).toHaveCount(0);
    await expect(needs.first()).toBeInViewport();
    await needs.last().scrollIntoViewIfNeeded();
    await expect(needs.first()).not.toBeInViewport();
    const needsTab = inbox(page).getByRole('tab', {
      name: 'Needs me',
      exact: true,
    });
    const activityTab = inbox(page).getByRole('tab', { name: /^Activity/ });
    await needs.first().scrollIntoViewIfNeeded();
    await needs.first().hover();
    const needsHover = await readableFeedback(needs.first());
    await needsTab.hover();
    const refresh = inbox(page).getByRole('button', {
      name: 'Refresh',
      exact: true,
    });
    await refresh.focus();
    await refresh.press('Tab');
    // Firefox includes native scroll containers in sequential navigation.
    const scroll = inbox(page).locator('.camp-inbox-scroll');
    if (await scroll.evaluate((node) => node === document.activeElement))
      await page.keyboard.press('Tab');
    await expect(needs.first()).toBeFocused();
    expect(await readableFeedback(needs.first())).toEqual(needsHover);
    await expect(needs.first()).toHaveCSS('outline-style', 'solid');
    await expect(needs.first()).toHaveCSS('outline-color', needsHover.text);
    await needs.last().scrollIntoViewIfNeeded();
    await expect(activityTab).toBeInViewport();
    await needsTab.press('ArrowRight');
    await expect(activityTab).toBeFocused();
    const activity = inbox(page)
      .getByRole('list', { name: 'Activity', exact: true })
      .getByRole('button');
    await expect(activity).toHaveCount(7);
    await expect(activity.first()).toBeInViewport();
    await activity.first().hover();
    expect(await readableFeedback(activity.first())).toEqual(needsHover);
    await activityTab.hover();
    await activityTab.focus();
    await activityTab.press('Tab');
    await expect(inbox(page).getByRole('tabpanel')).toBeFocused();
    await page.keyboard.press('Tab');
    if (await scroll.evaluate((node) => node === document.activeElement))
      await page.keyboard.press('Tab');
    await expect(activity.first()).toBeFocused();
    expect(await readableFeedback(activity.first())).toEqual(needsHover);
    await expect(activity.first()).toHaveCSS('outline-color', needsHover.text);
    await activity.last().scrollIntoViewIfNeeded();
    await expect(activity.first()).not.toBeInViewport();
    await expect(needsTab).toBeInViewport();
    await needsTab.click();
    await expect(needs.first()).toBeInViewport();
    await activityTab.click();
    await expect(activity.first()).toBeInViewport();
    expect(await notices(page)).toEqual(originalNotices);
    expect((await pending(page)).total).toBe(7);

    for (let index = 7; index < 21; index++)
      await question(page, room.id, `Customer update ${index}`);
    await needsTab.click();
    await expect(needs).toHaveCount(20);
    await needs.last().scrollIntoViewIfNeeded();
    await expect(nextPage).toBeInViewport();
    await nextPage.click();
    await expect(queue(page).getByRole('button')).toHaveCount(1);
  } finally {
    await member.context.close();
  }
});

test('reading Activity never resolves current questions or reviews, while actual decisions remove them', async ({
  page: ownerPage,
  browser,
  browserName,
  baseURL,
}, info) => {
  await signIn(ownerPage);
  const first = await createRoom(
    ownerPage,
    `Attention decision ${randomUUID().slice(0, 8)}`,
  );
  const second = await createRoom(
    ownerPage,
    `Attention reviews ${randomUUID().slice(0, 8)}`,
  );
  const commit = await saveFile(
    ownerPage,
    second.resourceId,
    '# Saved launch proposal',
  );
  const member = await teammate(browser, ownerPage, baseURL);
  const page = member.page;
  const errors = watchPageErrors(page, browserName);
  try {
    const title = 'Confirm the customer launch.';
    const instructions = 'Use the signed launch proposal for evidence.';
    const matter = await question(page, first.id, `${title} ${instructions}`);
    const { user } = await (await page.request.get('/api/auth/status')).json();
    const approved = await requestReview(
      ownerPage,
      second,
      commit,
      user.id,
      'Review the launch proposal',
    );
    const cancelled = await requestReview(
      ownerPage,
      second,
      commit,
      user.id,
      'Review the retired proposal',
    );
    const initial = await notices(page);
    const questionNotice = initial.find(
      (item) => item.workItemId === matter.id,
    )!;
    const reviewNotice = initial.find(
      (item) =>
        item.reviewId === approved.id && item.kind === 'review_requested',
    )!;
    const cancelledNotice = initial.find(
      (item) =>
        item.reviewId === cancelled.id && item.kind === 'review_requested',
    )!;
    expect(questionNotice.readAt).toBe('');
    expect(reviewNotice.readAt).toBe('');

    await openPending(page);
    await expect(
      inbox(page).getByRole('tab', { name: 'Needs me', exact: true }),
    ).toHaveAttribute('aria-selected', 'true');
    const pendingQuestion = queue(page)
      .getByRole('button')
      .filter({ hasText: title });
    await expect(
      pendingQuestion.getByText(title, { exact: true }),
    ).toBeVisible();
    await expect(pendingQuestion.locator('strong')).toHaveText(matter.question);
    await expect(pendingQuestion.getByText('Answer…')).toBeVisible();
    await expect(pendingQuestion.locator('small')).toContainText(first.name);
    await expect(
      queue(page)
        .getByRole('button')
        .filter({ hasText: approved.title })
        .getByText('Review…'),
    ).toBeVisible();
    await page.screenshot({ path: info.outputPath('needs-me-cross-room.png') });
    await openApp(page, 'Work');
    await filterInbox(page);
    await expect(
      queue(page).getByRole('button').filter({ hasText: title }),
    ).toBeVisible();
    await expect(
      queue(page).getByRole('button').filter({ hasText: approved.title }),
    ).toBeVisible();

    await openApp(page, 'Show Desktop');
    await campDesktop(page)
      .getByRole('button', { name: /^\d+ unread$/ })
      .click();
    const activity = inbox(page);
    await expect(
      activity.getByRole('tab', { name: /^Activity/ }),
    ).toHaveAttribute('aria-selected', 'true');
    const notice = activity.getByRole('button').filter({ hasText: title });
    await expect(notice.getByText(title, { exact: true })).toBeVisible();
    await expect(notice.getByText('Unread', { exact: true })).toBeVisible();
    await page.screenshot({ path: info.outputPath('inbox-unread.png') });
    await notice.click();
    await expect(work(page)).toHaveClass(/is-active/);
    await expect(workDetail(page)).toContainText(matter.question);
    await expect
      .poll(async () =>
        Boolean(
          (await notices(page)).find((item) => item.id === questionNotice.id)
            ?.readAt,
        ),
      )
      .toBe(true);
    await openInboxActivity(page);
    await expect(notice).toBeVisible();
    await expect(notice.getByText('Unread', { exact: true })).toHaveCount(0);
    await openPending(page);
    await expect(pendingQuestion).toBeVisible();
    await openApp(page, 'Work');
    await workDetail(page)
      .getByLabel('Your answer', { exact: true })
      .fill('Use the customer-confirmed Tuesday.');
    await workDetail(page)
      .getByRole('button', { name: 'Send answer', exact: true })
      .click();
    await expect
      .poll(async () =>
        (await pending(page, first.id)).items.some(
          (item) => item.target.workItemId === matter.id,
        ),
      )
      .toBe(false);

    await openPending(page);
    await expect(pendingQuestion).toHaveCount(0);
    await queue(page)
      .getByRole('button')
      .filter({ hasText: approved.title })
      .click();
    await expect(workspace(page)).toHaveClass(/is-active/);
    await expect(reviewDetail(page)).toContainText(approved.title);
    expect(
      (await notices(page)).find((item) => item.id === reviewNotice.id)?.readAt,
    ).toBe('');
    await reviewDetail(page)
      .getByRole('button', { name: 'Approve', exact: true })
      .click();
    await expect
      .poll(async () =>
        (await pending(page, second.id)).items.some(
          (item) => item.target.reviewId === approved.id,
        ),
      )
      .toBe(false);
    await actReview(ownerPage, cancelled, 'cancel');
    await expect
      .poll(async () => (await pending(page, second.id)).total)
      .toBe(0);
    await openPending(page);
    await expect(
      queue(page).getByRole('button').filter({ hasText: approved.title }),
    ).toHaveCount(0);
    await expect(
      queue(page).getByRole('button').filter({ hasText: cancelled.title }),
    ).toHaveCount(0);
    const retained = await notices(page);
    expect(retained.find((item) => item.id === reviewNotice.id)?.readAt).toBe(
      '',
    );
    expect(
      retained.find((item) => item.id === cancelledNotice.id)?.readAt,
    ).toBe('');
    expect(errors.errors).toEqual([]);
  } finally {
    await member.context.close();
  }
});

test('review responsibility follows the current actor and an outdated review leaves only real requester recovery', async ({
  page,
  browser,
  browserName,
  baseURL,
}) => {
  const errors = watchPageErrors(page, browserName);
  await signIn(page);
  const room = await createRoom(
    page,
    `Attention authority ${randomUUID().slice(0, 8)}`,
  );
  const commit = await saveFile(
    page,
    room.resourceId,
    '# Original review version',
  );
  const member = await teammate(browser, page, baseURL);
  try {
    let review = await requestReview(
      page,
      room,
      commit,
      member.user.id,
      'Approve the current customer plan',
    );
    expect((await pending(page, room.id)).total).toBe(0);
    expect((await pending(member.page, room.id)).items).toEqual([
      expect.objectContaining({
        kind: 'review',
        target: expect.objectContaining({ reviewId: review.id }),
      }),
    ]);
    const unauthorized = await mutate(page, `/reviews/${review.id}/actions`, {
      requestId: randomUUID(),
      revision: review.revision,
      action: 'approve',
    });
    expect(unauthorized.status()).toBe(403);
    await filterInbox(page, room.id);
    await expect(
      queue(page).getByRole('button').filter({ hasText: review.title }),
    ).toHaveCount(0);

    const nextCommit = await saveFile(
      page,
      room.resourceId,
      '# Updated review version',
    );
    await expect
      .poll(async () => (await pending(page, room.id)).counts.exception)
      .toBe(1);
    expect((await pending(member.page, room.id)).total).toBe(0);
    await expect(
      queue(page).getByRole('button').filter({ hasText: review.title }),
    ).toBeVisible();
    review = await readReview(page, review.id);
    expect(review.outdated).toBe(true);
    review = await actReview(page, review, 'resubmit', nextCommit);
    await expect.poll(async () => (await pending(page, room.id)).total).toBe(0);
    await expect(
      queue(page).getByRole('button').filter({ hasText: review.title }),
    ).toHaveCount(0);
    expect((await pending(member.page, room.id)).counts.review).toBe(1);

    review = await actReview(member.page, review, 'request_changes');
    await expect
      .poll(async () => (await pending(page, room.id)).counts.judgment)
      .toBe(1);
    expect((await pending(member.page, room.id)).total).toBe(0);
    await actReview(page, review, 'resubmit', nextCommit);
    await expect.poll(async () => (await pending(page, room.id)).total).toBe(0);
    expect(errors.errors).toEqual([]);
  } finally {
    await member.context.close();
  }
});

test('Needs me clears prior Room rows while loading and ignores a late response after switching back', async ({
  page,
  browserName,
}) => {
  const errors = watchPageErrors(page, browserName);
  await signIn(page);
  const first = await createRoom(
    page,
    `Attention first ${randomUUID().slice(0, 8)}`,
  );
  const second = await createRoom(
    page,
    `Attention second ${randomUUID().slice(0, 8)}`,
  );
  const original = await question(
    page,
    first.id,
    'Choose the original Room date',
  );
  const other = await question(page, second.id, 'Choose the other Room date');
  await filterInbox(page, first.id);
  await expect(
    queue(page).getByRole('button').filter({ hasText: original.goal }),
  ).toBeVisible();
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let waiting = false;
  let returned = false;
  await page.route('**/api/attention?*', async (route) => {
    if (new URL(route.request().url()).searchParams.get('roomId') !== second.id)
      return route.fallback();
    const response = await route.fetch();
    waiting = true;
    await held;
    await route.fulfill({ response });
    returned = true;
  });
  try {
    const room = inbox(page).getByRole('combobox', {
      name: 'Room',
      exact: true,
    });
    await room.selectOption(second.id);
    await expect.poll(() => waiting).toBe(true);
    await expect(
      queue(page).getByRole('button').filter({ hasText: original.goal }),
    ).toHaveCount(0);
    await expect(inbox(page).getByRole('status')).toContainText(/Loading/);
    await room.selectOption(first.id);
    await expect(
      queue(page).getByRole('button').filter({ hasText: original.goal }),
    ).toBeVisible();
    release();
    await expect.poll(() => returned).toBe(true);
    await expect(room).toHaveValue(first.id);
    await expect(
      queue(page).getByRole('button').filter({ hasText: original.goal }),
    ).toBeVisible();
    await expect(
      queue(page).getByRole('button').filter({ hasText: other.goal }),
    ).toHaveCount(0);
    expect(errors.errors).toEqual([]);
  } finally {
    release();
    await page.unrouteAll({ behavior: 'wait' });
  }
});

test('attention navigation preserves an unfinished answer and blocks leaving when its private draft cannot save', async ({
  page: ownerPage,
  browser,
  browserName,
  baseURL,
}) => {
  await signIn(ownerPage);
  const room = await createRoom(
    ownerPage,
    `Attention draft ${randomUUID().slice(0, 8)}`,
  );
  const commit = await saveFile(
    ownerPage,
    room.resourceId,
    '# A separately saved review',
  );
  const member = await teammate(browser, ownerPage, baseURL);
  const page = member.page;
  const errors = watchPageErrors(page, browserName);
  try {
    const matter = await question(
      page,
      room.id,
      'Keep the unfinished customer answer',
    );
    const { user } = await (await page.request.get('/api/auth/status')).json();
    const review = await requestReview(
      ownerPage,
      room,
      commit,
      user.id,
      'Review without losing the answer',
    );
    await openPending(page);
    await queue(page)
      .getByRole('button')
      .filter({ hasText: matter.goal })
      .click();
    await expect(workDetail(page)).toContainText(matter.goal);
    let fail = true;
    await page.route('**/api/me/drafts/conversation', (route) => {
      const request = route.request();
      if (
        fail &&
        request.method() === 'PUT' &&
        request.postDataJSON().key === `work-item-decision:${matter.id}`
      ) {
        return route.fulfill({
          status: 503,
          json: { error: 'The pending answer could not be saved.' },
        });
      }
      return route.fallback();
    });
    const answer = workDetail(page).getByLabel('Your answer', { exact: true });
    const draft = 'Keep this answer private until I choose to send it.';
    await answer.fill(draft);
    await expect(
      workDetail(page)
        .getByRole('alert')
        .filter({ hasText: 'The pending answer could not be saved.' }),
    ).toBeVisible();
    await openPending(page);
    await queue(page)
      .getByRole('button')
      .filter({ hasText: review.title })
      .click();
    await expect(inbox(page)).toHaveClass(/is-active/);
    await expect(reviewDetail(page)).toHaveCount(0);
    await expect(
      page.getByRole('alert').filter({ hasText: 'Resolve its error' }),
    ).toContainText('Resolve its error before switching');
    await openApp(page, 'Work');
    fail = false;
    await workDetail(page)
      .getByRole('button', { name: 'Compare Private Drafts', exact: true })
      .click();
    await workDetail(page)
      .getByRole('button', { name: 'Save My Draft', exact: true })
      .click();
    await expect(workDetail(page).getByRole('alert')).toHaveCount(0);
    await openPending(page);
    await queue(page)
      .getByRole('button')
      .filter({ hasText: review.title })
      .click();
    await expect(workspace(page)).toHaveClass(/is-active/);
    await expect(reviewDetail(page)).toContainText(review.title);
    await openPending(page);
    await queue(page)
      .getByRole('button')
      .filter({ hasText: matter.goal })
      .click();
    await expect(work(page)).toHaveClass(/is-active/);
    await expect(answer).toHaveValue(draft);
    expect((await pending(page, room.id)).total).toBe(2);
    expect(errors.errors).toEqual([]);
  } finally {
    await member.context.close();
  }
});

test('failed attention refresh shows an unknown count, keeps accepted rows, and removes them after access is refused', async ({
  page: ownerPage,
  browser,
  browserName,
  baseURL,
}) => {
  await signIn(ownerPage);
  const room = await createRoom(
    ownerPage,
    `Attention read recovery ${randomUUID().slice(0, 8)}`,
  );
  const member = await teammate(browser, ownerPage, baseURL);
  const page = member.page;
  const errors = watchPageErrors(page, browserName);
  let releaseRecovery = () => {};
  try {
    const matter = await question(
      page,
      room.id,
      'Keep the current review date visible',
    );
    await filterInbox(page);
    await expect(
      queue(page).getByRole('button').filter({ hasText: matter.goal }),
    ).toBeVisible();
    await expect(inboxToggle(page)).toContainText('1');
    let failure = 503;
    let successfulRead = Promise.resolve();
    await page.route('**/api/attention?*', async (route) => {
      if (new URL(route.request().url()).searchParams.get('roomId'))
        return route.fallback();
      const status = failure;
      if (!status) {
        await successfulRead;
        return route.fallback();
      }
      return route.fulfill({
        status,
        json: {
          error:
            status === 503
              ? 'Attention is temporarily unavailable.'
              : 'Attention access was refused.',
        },
      });
    });
    const retryAttention = async () => {
      // Hold successful background reads until the test has clicked Retry.
      successfulRead = new Promise<void>((resolve) => {
        releaseRecovery = resolve;
      });
      failure = 0;
      try {
        await inbox(page)
          .getByRole('button', { name: 'Retry attention', exact: true })
          .click();
      } finally {
        releaseRecovery();
      }
    };
    await inbox(page)
      .getByRole('button', { name: 'Refresh', exact: true })
      .click();
    await expect(inboxToggle(page)).toContainText('?');
    await expect(inboxToggle(page)).toHaveAccessibleDescription(
      /attention count unavailable/,
    );
    await expect(
      queue(page).getByRole('button').filter({ hasText: matter.goal }),
    ).toBeVisible();
    await openPending(page);
    await expect(inbox(page).getByRole('alert')).toContainText(
      'Attention is temporarily unavailable.',
    );
    await expect(
      queue(page).getByRole('button').filter({ hasText: matter.goal }),
    ).toBeVisible();
    await retryAttention();
    await expect(inbox(page).getByRole('alert')).toHaveCount(0);
    await expect(inboxToggle(page)).toContainText('1');
    failure = 403;
    await inbox(page)
      .getByRole('button', { name: 'Refresh', exact: true })
      .click();
    await expect(inbox(page).getByRole('alert')).toContainText(
      'Attention access was refused.',
    );
    await expect(
      queue(page).getByRole('button').filter({ hasText: matter.goal }),
    ).toHaveCount(0);
    await openPending(page);
    await expect(
      queue(page).getByRole('button').filter({ hasText: matter.goal }),
    ).toHaveCount(0);
    await expect(inboxToggle(page)).toContainText('?');
    await retryAttention();
    await expect(
      queue(page).getByRole('button').filter({ hasText: matter.goal }),
    ).toBeVisible();
    await expect(inboxToggle(page)).toContainText('1');
    expect((await pending(page, room.id)).total).toBe(1);
    expect(errors.errors).toEqual([]);
  } finally {
    releaseRecovery();
    await page.unrouteAll({ behavior: 'wait' });
    await member.context.close();
  }
});

test('confirmed answers lead to the next decision without starting another task', async ({
  page: owner,
  browser,
  baseURL,
  hasTouch,
}) => {
  await signIn(owner);
  const room = await createRoom(
    owner,
    'Consecutive decisions ' + randomUUID().slice(0, 8),
  );
  const member = await teammate(browser, owner, baseURL);
  const { page } = member;
  try {
    const second = await question(page, room.id, 'Second review');
    const first = await question(page, room.id, 'First review');
    await openPending(page);
    const start = inbox(page).getByRole('button', { name: 'Open next' });
    await expect(start).toHaveAccessibleDescription(first.question);
    await start.click();
    const detail = workDetail(page);
    const answer = detail.getByLabel('Your answer', { exact: true });
    await expect(answer).toBeEditable();
    if (!hasTouch) await expect(answer).toBeFocused();
    await answer.fill('Use Friday.');
    await detail.getByRole('button', { name: 'Send answer' }).click();
    const receipt = detail.getByRole('region', { name: 'Answer received' });
    await expect(receipt).toContainText('Use Friday.');
    await receipt.getByRole('button', { name: 'Next decision' }).click();
    await expect(
      detail.getByRole('heading', { name: second.question }),
    ).toBeVisible();
    await expect(receipt).toHaveCount(0);
    await expect(answer).toHaveValue('');
    await detail.getByRole('button', { name: 'Back to Inbox' }).click();
    await expect(
      queue(page).getByRole('button').filter({ hasText: second.goal }),
    ).toBeVisible();
    expect((await pending(page, room.id)).total).toBe(1);
  } finally {
    await member.context.close();
  }
});
