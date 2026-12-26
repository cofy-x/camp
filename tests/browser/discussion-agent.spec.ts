import { expect, test as base, type Locator } from '@playwright/test';
import type { Runner } from '../../apps/dashboard/src/features/runners/api';
import type {
  Agent,
  Message,
  Run,
} from '../../apps/dashboard/src/features/workspace/api';
import { remoteBrowserEnvironment } from './remote-browser-helpers';
import {
  createRoom,
  mutate,
  workspace,
  openInboxActivity,
  roomWorkPage,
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

test('Discussion routes selected agents and threaded mentions but leaves Post only unassigned', async ({
  page,
  remote,
}, info) => {
  await remote.setup(page, { teamName: '北岸编辑部', name: '林夏' });
  const name = '编辑部工作站';
  const enrollment = await mutate(page, '/runner-enrollments', { name });
  expect(enrollment.ok()).toBe(true);
  await remote.join(name, (await enrollment.json()).token);
  let runnerId = '';
  await expect
    .poll(async () => {
      const { runners }: { runners: Runner[] } = await (
        await page.request.get('/api/runners')
      ).json();
      runnerId =
        runners.find(
          (runner) =>
            runner.name === name && runner.online && runner.capabilities.ready,
        )?.id ?? '';
      return runnerId;
    })
    .not.toBe('');
  const room = await createRoom(page, '杭州特辑');
  const created = await mutate(page, `/rooms/${room.id}/agents`, {
    name: '校对助手',
    handle: 'proofreader',
    access: 'write',
    enabled: true,
    preferredRunnerId: runnerId,
  });
  expect(created.ok()).toBe(true);
  const { agent }: { agent: Agent } = await created.json();
  const discussion = workspace(page);
  const composer = discussion.getByRole('form', { name: 'Room composer' });
  const to = composer.getByRole('button', { name: /^To:/ });
  const input = composer.getByRole('textbox');
  const ask = discussion.getByRole('button', {
    name: `Ask ${agent.name}`,
    exact: true,
  });

  async function capture(file: string) {
    await page.mouse.move(0, 0);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: info.outputPath(file), scale: 'css' });
  }

  async function send(form: Locator, action: 'Post' | 'Send to Agent') {
    const sent = page.waitForResponse(
      (response) =>
        response.url().endsWith(`/api/rooms/${room.id}/messages`) &&
        response.request().method() === 'POST',
    );
    await form.getByRole('button', { name: action, exact: true }).click();
    const response = await sent;
    expect(response.ok()).toBe(true);
    const { message, runs }: { message: Message; runs: Run[] } =
      await response.json();
    if (action === 'Post') {
      expect(response.request().postDataJSON()).toMatchObject({
        postOnly: true,
      });
      expect(runs).toEqual([]);
    } else {
      expect(runs).toHaveLength(1);
      expect(runs[0]).toMatchObject({
        agentId: agent.id,
        runnerId,
        originMessageId: message.id,
        threadRootId: message.threadRootId,
      });
      const reply = discussion.getByRole('article', {
        name: `${agent.name} (Agent)`,
        exact: true,
      });
      await expect(reply).toContainText(
        'The fixture result is ready for human review.',
      );
      await expect(reply).toContainText('Completed');
    }
    return message;
  }

  await expect(ask).toBeEnabled();
  await expect(ask).toHaveAttribute('aria-pressed', 'false');
  await expect(input).toBeEnabled();
  await capture('discussion-contacts.png');
  await to.click();
  await composer
    .getByRole('button', { name: 'Post only', exact: true })
    .click();
  const note = '本期西湖步行路线由 @proofreader 校对，周五定稿。';
  await input.fill(note);
  await send(composer, 'Post');
  await expect(discussion.getByText(note, { exact: true })).toBeVisible();
  await expect(input).toHaveValue('');

  const question =
    '请核对这句导语里的地名：“从断桥出发，沿北山街向西走到西泠桥。”';
  await input.fill(question);
  await ask.click();
  await expect(input).toBeFocused();
  await expect(ask).toHaveAttribute('aria-pressed', 'true');
  await expect(input).toHaveValue(question);
  await expect(to).toContainText(agent.name);
  await expect(
    composer.getByRole('button', { name: 'Send to Agent' }),
  ).toBeEnabled();
  await capture('discussion-selected.png');
  await expect(discussion.getByRole('article')).toHaveCount(1);
  const root = await send(composer, 'Send to Agent');
  expect(root.threadRootId).toBe('');
  await capture('discussion-reply.png');

  await discussion
    .getByRole('article')
    .filter({ hasText: question })
    .getByRole('button', { name: 'Reply in thread', exact: true })
    .click();
  const thread = discussion.getByRole('form', { name: 'Thread composer' });
  const threadTo = thread.getByRole('button', { name: /^To:/ });
  await expect(threadTo).toContainText('Thread discussion');
  await expect(ask).toHaveAttribute('aria-pressed', 'false');
  const threadInput = thread.getByRole('textbox');
  await threadInput.fill('@pro');
  const suggestion = thread.getByRole('option', { name: /校对助手/ });
  await expect(suggestion).toHaveAttribute('aria-selected', 'true');
  await threadInput.press('Enter');
  await expect(threadInput).toHaveValue(`@${agent.handle} `);
  await expect(suggestion).toHaveCount(0);
  const questionText = '这里的“断桥”需要写全称“断桥残雪”吗？';
  const followUp = `@${agent.handle} ${questionText}`;
  await page.keyboard.insertText(questionText);
  await expect(threadInput).toHaveValue(followUp);
  await expect(threadTo).toContainText(agent.name);
  await expect(ask).toHaveAttribute('aria-pressed', 'true');
  const reply = await send(thread, 'Send to Agent');
  expect(reply.threadRootId).toBe(root.id);
  await expect(discussion.getByText(question, { exact: true })).toBeVisible();
  await expect(discussion.getByText(followUp, { exact: true })).toBeVisible();
  await capture('discussion-thread.png');

  const path = `/rooms/${room.id}/work-items`;
  const list = async () => (await roomWorkPage(page, room.id)).items;
  expect(await list()).toHaveLength(0);
  const writer = await mutate(page, `/rooms/${room.id}/agents`, {
    name: '撰稿助手',
    handle: 'writer',
    access: 'write',
    enabled: true,
    preferredRunnerId: runnerId,
  });
  const first = (await writer.json()).agent.id;
  const goal = '完成杭州特辑导览手册';
  const admission = {
    requestId: crypto.randomUUID(),
    goal: goal + '\n[fixture:handoff-ask]',
    start: true,
    participantAgentIds: [first, agent.id],
    firstAgentId: first,
  };
  const accepted = await mutate(page, path, admission);
  expect(accepted.ok()).toBe(true);
  const { item } = await accepted.json();
  const replay = await mutate(page, path, admission);
  expect((await replay.json()).item.id).toBe(item.id);
  const read = async () =>
    (
      await (
        await page.request.get('/api/work-items/' + item.id + '?view=current')
      ).json()
    ).item;
  await expect
    .poll(async () => (await read()).execution?.status, { timeout: 20000 })
    .toBe('waiting_for_person');
  const pending = await read();
  expect(pending.currentDecision.kind).toBe('question');
  expect(pending.currentDecision).not.toHaveProperty('taskId');
  expect(pending.execution).not.toHaveProperty('question');
  const inbox = await openInboxActivity(page);
  await inbox
    .getByRole('list', { name: 'Activity' })
    .getByRole('button')
    .filter({ hasText: goal })
    .first()
    .click();
  await work(page)
    .getByLabel('Your answer', { exact: true })
    .fill('Internal team');
  await capture('work-question.png');
  await work(page)
    .getByRole('button', { name: 'Answer and continue', exact: true })
    .click();
  await expect
    .poll(async () => (await read()).execution?.status, { timeout: 20000 })
    .toBe('completed');
  expect(await list()).toHaveLength(1);
  const { items } = await (
    await page.request.get('/api/tasks/' + item.activeTaskId + '/runs')
  ).json();
  expect(items).toHaveLength(3);
  for (const run of items) {
    const { run: summary } = await (
      await page.request.get('/api/runs/' + run.id + '?view=summary')
    ).json();
    expect(summary.workItemId).toBe(item.id);
    const response = await (
      await page.request.get('/api/runs/' + run.id)
    ).json();
    expect(response.run).toHaveProperty('id', run.id);
    expect(response.run).not.toHaveProperty('attemptId');
  }
});
