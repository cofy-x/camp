import { randomUUID } from 'node:crypto';
import { expect, test as base, type Page } from '@playwright/test';
import type { Runner } from '../../apps/dashboard/src/features/runners/api';
import type { Room } from '../../apps/dashboard/src/features/workspace/api';
import type { WorkItem } from '../../apps/dashboard/src/features/workitems/api';
import { remoteBrowserEnvironment } from './remote-browser-helpers';
import {
  campDesktop,
  inbox,
  inboxToggle,
  library,
  mutate,
  openApp,
  work,
} from './team-helpers';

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

async function write(page: Page, path: string, data: unknown, method = 'POST') {
  const response = await mutate(page, path, data, method);
  expect(response.ok(), `${method} ${path}`).toBe(true);
  return response.json();
}

async function matter(
  page: Page,
  room: Room,
  goal: string,
  agentId?: string,
): Promise<WorkItem> {
  const { item } = await write(page, `/rooms/${room.id}/work-items`, {
    requestId: randomUUID(),
    goal,
    ...(agentId && {
      start: true,
      participantAgentIds: [agentId],
      firstAgentId: agentId,
    }),
  });
  return item;
}

async function ask(page: Page, room: Room, goal: string, question: string) {
  const item = await matter(page, room, goal);
  await write(page, `/work-items/${item.id}/actions/request_judgment`, {
    requestId: randomUUID(),
    revision: item.revision,
    question,
  });
}

async function publish(page: Page, room: Room, title: string, body: string) {
  const path = `${title}.md`;
  const url = `/resources/${room.resourceId}/files`;
  const { commit } = await (await page.request.get(`/api${url}`)).json();
  const { publication } = await write(
    page,
    url,
    {
      requestId: randomUUID(),
      expectedCommit: commit,
      path,
      content: `# ${title}\n\n${body}`,
    },
    'PUT',
  );
  const item = await matter(page, room, `整理${title}`);
  const { item: linked } = await write(
    page,
    `/work-items/${item.id}/actions/attach_file`,
    {
      requestId: randomUUID(),
      revision: item.revision,
      file: { resourceId: room.resourceId, commit: publication.commit, path },
    },
  );
  await write(page, `/work-items/${item.id}/actions/complete`, {
    requestId: randomUUID(),
    revision: linked.revision,
  });
  return { path, commit: publication.commit, goal: item.goal };
}

test('the desktop connects live execution, decisions and exact published files to their sources', async ({
  page,
  remote,
  isMobile,
  browserName,
}, info) => {
  await remote.setup(page, { teamName: '北岸编辑部', name: '林夏' });
  const runnerName = '编辑部工作站';
  const { token } = await write(page, '/runner-enrollments', {
    name: runnerName,
  });
  await remote.join(runnerName, token);
  const readRunner = async () => {
    const { runners }: { runners: Runner[] } = await (
      await page.request.get('/api/runners')
    ).json();
    return runners.find((runner) => runner.name === runnerName);
  };
  await expect
    .poll(readRunner)
    .toMatchObject({ online: true, capabilities: { ready: true } });
  const runner = (await readRunner())!;
  const { room: guide } = await write(page, '/rooms', { name: '杭州特辑' });
  const { room: letters } = await write(page, '/rooms', { name: '周末来信' });
  const walk = await publish(
    page,
    guide,
    '北山街步行路线',
    '从断桥出发，沿北山街步行到岳庙。',
  );
  const notes = await publish(
    page,
    guide,
    '龙井茶农访谈提纲',
    '今年的采茶季，第一篮茶叶是什么时候采下的？',
  );
  const cover = '封面用断桥晨雾还是西泠落日？';
  const date = '读者来信周五傍晚发，还是周六上午发？';
  await ask(page, guide, '选定杭州特辑封面', cover);
  await ask(page, letters, '安排本周推送', date);
  const { agent } = await write(page, `/rooms/${guide.id}/agents`, {
    name: '校对助手',
    handle: 'proofreader',
    access: 'read',
    enabled: true,
    preferredRunnerId: runner.id,
  });
  const title = '核对西湖沿线场馆的开放时间';
  // Hold the real fixture execution at its cancellation barrier while the
  // desktop and the destination windows read the same Work and Room records.
  const active = await matter(
    page,
    guide,
    title + '\n\n[fixture:wait]',
    agent.id,
  );
  try {
    await expect
      .poll(async () => {
        const { item } = await (
          await page.request.get(`/api/work-items/${active.id}?view=current`)
        ).json();
        return item.execution?.status;
      })
      .toBe('running');

    const desktop = campDesktop(page);
    const region = (name: string) =>
      desktop.getByRole('region', { name, exact: true });
    const running = region('In progress')
      .getByRole('button')
      .filter({ hasText: title });
    const needs = region('Needs me').getByRole('button');
    const recent = region('Recent results').getByRole('button');
    const station = region('Runners')
      .getByRole('button')
      .filter({ hasText: runnerName });
    await openApp(page, 'Show Desktop');
    await expect(running).toBeVisible();
    await expect(running).toContainText('Running');
    await expect(running).toContainText(agent.name);
    await expect(needs.filter({ hasText: cover })).toBeVisible();
    await expect(needs.filter({ hasText: date })).toBeVisible();
    await expect(recent.filter({ hasText: walk.path })).toBeVisible();
    await expect(recent.filter({ hasText: notes.path })).toBeVisible();
    await expect(station).toBeVisible();
    await expect(station).toContainText('Online');
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({
      path: info.outputPath('desktop-active.png'),
      scale: 'css',
    });
    if (browserName === 'chromium' && !isMobile) {
      const original = page.viewportSize()!;
      await page.setViewportSize({ width: 1920, height: 1080 });
      await expect
        .poll(
          async () =>
            (await page.locator('[data-app-id="desktop"]').boundingBox())!
              .width,
        )
        .toBe(780);
      await expect(running).toBeInViewport();
      await expect(station).toBeInViewport();
      await expect
        .poll(async () =>
          page.locator('.p9-desktop').evaluate((node) => node.clientHeight),
        )
        .toBe(1080);
      await page.screenshot({ path: info.outputPath('desktop-wide.png') });
      await page.setViewportSize(original);
      await expect
        .poll(async () =>
          page.locator('.p9-desktop').evaluate((node) => node.clientHeight),
        )
        .toBe(original.height);
    }

    await desktop.getByRole('button', { name: 'Open Work' }).click();
    const list = work(page).getByRole('region', {
      name: 'Work items',
      exact: true,
    });
    await expect(list).toContainText('安排本周推送');
    await expect(list).toContainText('选定杭州特辑封面');
    await expect(list).toContainText(title);
    await page.mouse.move(0, 0);
    await page.screenshot({
      path: info.outputPath('desktop-work.png'),
      scale: 'css',
    });
    await inboxToggle(page).click();
    await expect(inbox(page)).toContainText(cover);
    await expect(inbox(page)).toContainText(date);
    await page.mouse.move(0, 0);
    await page.screenshot({
      path: info.outputPath('desktop-inbox.png'),
      scale: 'css',
    });
    await inbox(page)
      .getByRole('button', { name: 'Show Desktop', exact: true })
      .click();
    await running.click();
    const detail = work(page).getByRole('region', { name: 'Work item detail' });
    await expect(detail).toContainText(title);
    const back = detail.getByRole('button', {
      name: 'Back to Desktop',
      exact: true,
    });
    await back.click();
    await needs.filter({ hasText: cover }).click();
    await expect(detail).toContainText(cover);
    await expect(
      detail.getByRole('textbox', { name: 'Your answer' }),
    ).toBeEditable();
    await page.screenshot({
      path: info.outputPath('desktop-question.png'),
      scale: 'css',
    });
    await back.click();
    await recent.filter({ hasText: walk.path }).click();
    await expect(
      library(page).getByRole('region', { name: `Preview ${walk.path}` }),
    ).toContainText('从断桥出发');
    await expect(
      library(page).getByRole('link', { name: `Download ${walk.path}` }),
    ).toHaveAttribute('href', new RegExp(`commit=${walk.commit}`));
    await page.screenshot({
      path: info.outputPath('desktop-version.png'),
      scale: 'css',
    });
    await library(page)
      .getByRole('button', { name: 'Back to Work', exact: true })
      .click();
    await expect(detail).toContainText(walk.goal);
    await openApp(page, 'Show Desktop');
    await station.click();
    const panel = page.locator('[data-window-id="runners:main"]');
    await expect(panel.locator('.p9-window-title')).toContainText(runnerName);
    await expect(panel).toContainText('Test executor');
    await page.screenshot({
      path: info.outputPath('desktop-runner.png'),
      scale: 'css',
    });
    await panel
      .getByRole('button', { name: 'Back to Desktop', exact: true })
      .click();
    await expect(running).toBeVisible();
  } finally {
    await write(page, `/work-items/${active.id}/actions/stop`, {
      requestId: randomUUID(),
      revision: active.revision,
    });
  }
  // A stop issued by another client reaches an already visible desktop.
  await expect(
    campDesktop(page).getByRole('region', { name: 'In progress' }),
  ).toContainText('No work running');
});
