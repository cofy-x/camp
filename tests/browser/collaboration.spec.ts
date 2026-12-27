import { sessionOwner } from './session-owner';
import { randomUUID } from 'node:crypto';
import { expect, test, type Page, type Route } from '@playwright/test';
import type {
  Task,
  TaskRecoveryRun,
} from '../../apps/dashboard/src/features/collaboration/api';
import type {
  Agent,
  Run,
} from '../../apps/dashboard/src/features/workspace/api';
import { fixtureNotifications } from './fixture-notifications';
import {
  createRoom,
  library,
  mockMemberRole,
  mutate,
  openApp,
  signIn,
  work,
} from './team-helpers';

const detail = (page: Page) =>
  work(page).getByRole('region', {
    name: 'Session details',
    exact: true,
  });

async function fixture(page: Page, name: string) {
  await signIn(page);
  const room = await createRoom(page, name);
  const { user } = await (await page.request.get('/api/auth/status')).json();
  const now = new Date().toISOString();
  const agents: Agent[] = ['Writer', 'Reviewer'].map((name, index) => ({
    id: `collaboration-agent-${randomUUID()}`,
    name,
    handle: name.toLowerCase(),
    ownerUserId: user.id,
    preferredRunnerId: `runner-${index}`,
    icon: 'document',
    avatar: 'agent-robot-teal-v1',
    instructions: '',
    access: 'write',
    enabled: true,
    revision: 1,
    createdAt: now,
    updatedAt: now,
  }));
  let task = await sessionOwner(page, {
    id: `collaboration-${randomUUID()}`,
    roomId: room.id,
    resourceId: room.resourceId,
    threadRootId: '',
    originMessageId: '',
    requestedByUserId: user.id,
    goal: 'Prepare a clear onboarding guide together.',
    status: 'queued',
    revision: 1,
    participants: agents.map((agent, index) => ({
      agent,
      runnerId: `runner-${index}`,
      runnerName: `Personal Runner ${index + 1}`,
    })),
    currentAgentId: agents[0].id,
    activeRunId: '',
    baseSharedCommit: 'base',
    checkpointCommit: '',
    publishedCommit: '',
    error: '',
    summary: '',
    turnsUsed: 0,
    maxTurns: 6,
    modelRequestsUsed: 0,
    maxModelRequests: 24,
    inputs: [],
    inputRevision: 0,
    inputBytes: 0,
    coveredInputRevision: 0,
    createdAt: now,
    updatedAt: now,
  });
  const ownerGoal = task.goal;

  let runs: Run[] = [];
  let recoveryRun: TaskRecoveryRun | undefined;
  await page.route('**/api/agents', (route) =>
    route.fulfill({ json: { agents } }),
  );
  await page.route(`**/api/rooms/${room.id}/members`, (route) =>
    route.fulfill({ json: { members: agents } }),
  );
  await page.route('**/api/runners', (route) =>
    route.fulfill({
      json: {
        runners: agents.map((agent, index) => ({
          id: agent.preferredRunnerId,
          name: `Personal Runner ${index + 1}`,
          ownerUserId: user.id,
          online: index === 0,
          enabled: true,
          revoked: false,
          capabilities: { ready: true, executor: 'native' },
        })),
      },
    }),
  );
  await page.route('**/api/workspace/status', (route) =>
    route.fulfill({
      json: {
        available: true,
        reason: '',
        budget: { maxTokens: 4096, maxSteps: 8, timeoutSeconds: 180 },
        maxConcurrent: 2,
      },
    }),
  );
  await page.route(`**/api/tasks/${task.id}?*`, (route) =>
    route.fulfill({
      json: { task: { ...task, inputs: undefined }, recoveryRun },
    }),
  );
  await page.route(`**/api/tasks/${task.id}/inputs?*`, (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const query = new URL(route.request().url()).searchParams;
    const after = Number(query.get('after') || 0);
    const through = Number(query.get('through') ?? task.inputRevision);
    const items = (task.inputs ?? [])
      .filter((input) => input.seq > after && input.seq <= through)
      .slice(0, 20);
    const last = items.at(-1)?.seq ?? after;
    return route.fulfill({
      json: {
        items,
        through,
        hasMore: last < through,
        nextAfter: last < through ? last : null,
      },
    });
  });
  await page.route(`**/api/tasks/${task.id}/runs?*`, (route) =>
    route.fulfill({
      json: {
        items: runs.map((run) => ({
          id: run.id,
          agentId: run.agentId,
          agentName: run.agentSnapshot.name,
          runnerName: run.runnerName,
          checksDeferred: Boolean(run.checksDeferred),
          status: run.status,
          createdAt: run.createdAt,
          updatedAt: run.updatedAt,
        })),
        nextCursor: '',
      },
    }),
  );
  const notify = await fixtureNotifications(page);
  await page.reload();
  return {
    room,
    agents,
    notify,
    get task() {
      return task;
    },
    setTask(value: Partial<Task>) {
      task = { ...task, ...value };
      if (value.inputs) {
        task.inputRevision = value.inputs.length;
        task.inputBytes = value.inputs.reduce(
          (bytes, input) =>
            bytes + new TextEncoder().encode(input.content).length,
          0,
        );
      }
    },
    setRuns(value: Run[]) {
      runs = value;
    },
    setRecoveryRun(value: TaskRecoveryRun | undefined) {
      recoveryRun = value;
    },
    async refresh() {
      await notify('task.updated', room.id, task.id);
    },
    async open() {
      await notify('task.updated', room.id, task.id);
      await openApp(page, 'Work');
      const review = work(page).getByRole('button', {
        name: 'Review and continue…',
        exact: true,
      });
      if (!(await review.isVisible())) {
        const roomFilter = work(page).getByRole('combobox', {
          name: 'Room',
          exact: true,
        });
        await roomFilter.selectOption(room.id);
        await expect(roomFilter).toHaveValue(room.id);
        const owner = work(page).locator(
          `[data-work-row="${task.workItemId}"]`,
        );
        await expect(owner).toContainText(ownerGoal);
        await owner.click();
      }
      await review.click();
      await expect(detail(page)).toBeVisible();
    },
  };
}

test('session inputs stay separate from ordinary messages', async ({
  page,
}, info) => {
  const value = await fixture(page, 'session-input-' + info.project.name);
  await value.open();
  const inputs: Record<string, unknown>[] = [];
  await page.route(`**/api/tasks/${value.task.id}/inputs?*`, (route) => {
    if (route.request().method() === 'GET') return route.fallback();
    inputs.push(route.request().postDataJSON());
    return route.fulfill({ json: { task: value.task } });
  });
  await detail(page)
    .getByLabel('Add input for the next turn', { exact: true })
    .fill('Keep the guide concise.');
  await detail(page)
    .getByRole('tab', { name: 'Activity', exact: true })
    .click();
  await detail(page)
    .getByRole('tab', { name: 'Session setup', exact: true })
    .click();
  await detail(page)
    .getByRole('tab', { name: 'Overview', exact: true })
    .click();
  await expect(
    detail(page).getByLabel('Add input for the next turn', { exact: true }),
  ).toHaveValue('Keep the guide concise.');
  await detail(page)
    .getByRole('button', { name: 'Add Input', exact: true })
    .click();
  await expect(detail(page)).toContainText('Input saved for the next turn.');
  expect(inputs).toHaveLength(1);

  await expect(
    detail(page).getByRole('button', {
      name: 'Open Published Files',
      exact: true,
    }),
  ).toHaveCount(0);
  expect(
    await detail(page).evaluate(
      (node) => node.scrollWidth <= node.clientWidth + 1,
    ),
  ).toBe(true);
});

test('continuation authorizes additional work and changed Runners explicitly while preserving task drafts', async ({
  page,
}, info) => {
  const value = await fixture(
    page,
    `collaboration-continue-${info.project.name}`,
  );
  value.setTask({
    status: 'needs_attention',
    checkpointCommit: 'retained-draft',
    turnsUsed: 6,
    modelRequestsUsed: 24,
    error: 'Room files changed while the task was working.',
  });
  const replacement: Agent = {
    ...value.agents[0],
    id: 'replacement-agent',
    name: 'Replacement Writer',
    handle: 'replacement',
  };
  await page.route(`**/api/rooms/${value.room.id}/members`, (route) =>
    route.fulfill({ json: { members: [value.agents[1], replacement] } }),
  );
  await value.notify('membership.updated', value.room.id, replacement.id);
  await value.refresh();
  await value.open();

  const continuations: Record<string, unknown>[] = [];
  await expect(detail(page).getByRole('status')).toContainText(
    'Model request allowance exhausted (24/24). Add model requests in Continue to resume.',
  );
  await expect(detail(page).getByRole('alert')).toHaveText(
    'Room files changed while the task was working.',
  );
  await page.route(`**/api/tasks/${value.task.id}/continue?*`, (route) => {
    continuations.push(route.request().postDataJSON());
    value.setTask({
      status: 'queued',
      revision: 2,
      maxTurns: 8,
      maxModelRequests: 28,
      error: '',
    });
    return route.fulfill({ json: { task: value.task } });
  });
  await detail(page)
    .getByRole('button', { name: 'Continue…', exact: true })
    .click();
  await detail(page)
    .getByRole('tab', { name: 'Activity', exact: true })
    .click();
  await expect(
    detail(page).getByLabel('Next Agent', { exact: true }),
  ).toBeVisible();
  await detail(page).getByLabel('Additional turns', { exact: true }).fill('2');
  await detail(page)
    .getByLabel('Additional model requests', { exact: true })
    .fill('4');
  await detail(page)
    .getByLabel('Starting files', { exact: true })
    .selectOption('latest');
  await detail(page)
    .getByRole('checkbox', {
      name: 'Change participants or Runners',
      exact: true,
    })
    .check();
  await expect(detail(page)).toContainText('No longer available in this Room');
  await detail(page)
    .getByRole('checkbox', { name: value.agents[0].name, exact: true })
    .uncheck();
  await detail(page)
    .getByRole('checkbox', { name: replacement.name, exact: true })
    .check();
  await detail(page)
    .getByLabel('Next Agent', { exact: true })
    .selectOption(replacement.id);
  await expect(detail(page)).toContainText('will not overwrite or merge');

  await detail(page)
    .getByLabel('What should happen next?', { exact: true })
    .fill('Apply the requested update using the latest files.');
  await detail(page)
    .getByRole('button', { name: 'Continue work', exact: true })
    .click();
  await expect(detail(page)).toContainText('Continuation requested.');
  await expect(detail(page)).not.toContainText('allowance exhausted');
  expect(continuations).toHaveLength(1);
  expect(continuations[0]).toMatchObject({
    revision: 1,
    addTurns: 2,
    addModelRequests: 4,
    fromLatest: true,
    participantAgentIds: [value.agents[1].id, replacement.id],
    agentId: replacement.id,
  });
  await expect(detail(page).getByRole('button', { name: 'Stop…' })).toHaveCount(
    0,
  );
});

test('team members can answer while only the requester or admin can continue or stop', async ({
  page,
}, info) => {
  const value = await fixture(
    page,
    `collaboration-permissions-${info.project.name}`,
  );
  value.setTask({
    status: 'waiting_for_person',
    requestedByUserId: 'another-member',
    question: {
      id: 'question-owner',
      text: 'Which audience?',
      options: [],
      answer: '',
      answeredByUserId: '',
    },
  });
  await mockMemberRole(page);
  await page.reload();
  await openApp(page, 'Discussion');
  await value.open();
  await expect(
    detail(page).getByRole('button', { name: 'Answer in Work' }),
  ).toBeVisible();
  await expect(
    detail(page).getByRole('button', { name: 'Continue…' }),
  ).toHaveCount(0);
});

test('completed collaboration puts its fixed result before a long summary and keeps setup and activity separate', async ({
  page,
}, info) => {
  const value = await fixture(
    page,
    `collaboration-result-${info.project.name}`,
  );
  const listing = await (
    await page.request.get(`/api/resources/${value.room.resourceId}/files`)
  ).json();
  const first = await mutate(
    page,
    `/resources/${value.room.resourceId}/files`,
    {
      requestId: randomUUID(),
      expectedCommit: listing.commit,
      path: 'guide.md',
      content: '# Collaboration version\n\nOriginal agreed instructions.',
    },
    'PUT',
  );
  expect(first.ok()).toBeTruthy();
  const { publication: published } = await first.json();
  const later = await mutate(
    page,
    `/resources/${value.room.resourceId}/files`,
    {
      requestId: randomUUID(),
      expectedCommit: published.commit,
      path: 'guide.md',
      content: '# Later Room version\n\nSubsequent unrelated changes.',
    },
    'PUT',
  );
  expect(later.ok()).toBeTruthy();
  const now = new Date().toISOString();
  value.setTask({
    status: 'completed',
    checkpointCommit: published.commit,
    publishedCommit: published.commit,
    goal:
      'Prepare the onboarding guide with clear responsibilities.\n\n' +
      'Preserve the original sources and include the agreed review requirements. '.repeat(
        15,
      ),
    summary:
      '## What changed\n\nThe **onboarding guide** includes the agreed instructions.\n\n' +
      Array.from(
        { length: 12 },
        (_, index) =>
          `### Section ${index + 1}\n\nThe team can read this section and verify its documented instructions.`,
      ).join('\n\n'),
    turnsUsed: 3,
    modelRequestsUsed: 9,
    inputs: [
      {
        id: 'review-input',
        seq: 1,
        authorUserId: 'teammate',
        authorName: 'Teammate',
        content: 'Keep the published guide independent of later Room changes.',
        createdAt: now,
      },
    ],
  });
  value.setRuns([
    {
      id: 'completed-collaboration-turn',
      taskId: value.task.id,
      roomId: value.room.id,
      threadRootId: '',
      originMessageId: '',
      agentId: value.agents[0].id,
      resourceId: value.room.resourceId,
      runnerId: 'runner-0',
      runnerName: 'Personal Runner 1',
      prompt: value.task.goal,
      references: [],
      status: 'succeeded',
      createdAt: now,
      updatedAt: now,
      finishedAt: now,
      error: '',
      output: '',
      sessionId: '',
      sessionMode: 'new',
      baselineCommit: listing.commit,
      resultCommit: published.commit,
      agentSnapshot: value.agents[0],
      environment: null,
      checks: [],
      files: [],
      exitCode: 0,
      testExitCode: null,
      maxTokens: 4096,
      maxSteps: 8,
      timeoutSeconds: 180,
      sessionGeneration: 1,
      published: true,
    },
  ]);
  await value.refresh();
  await value.open();
  const panel = detail(page);
  const result = panel.getByRole('button', {
    name: 'Open Published Files',
    exact: true,
  });
  const summary = panel.getByRole('region', {
    name: 'Collaboration summary',
    exact: true,
  });
  await expect(result).toBeInViewport();
  await expect(summary).toContainText(
    'The onboarding guide includes the agreed instructions.',
  );
  await expect(
    summary.getByRole('heading', { name: 'What changed', exact: true }),
  ).toHaveCount(0);
  await summary
    .locator('summary')
    .filter({ hasText: /^Full report$/ })
    .click();
  await expect(
    summary.getByRole('heading', { name: 'What changed', exact: true }),
  ).toBeVisible();
  await expect(summary.locator('strong')).toContainText('onboarding guide');
  await expect(
    panel.getByRole('region', {
      name: 'Collaboration participants',
      exact: true,
    }),
  ).toHaveCount(0);
  await expect(
    panel.getByRole('region', { name: 'Collaboration turns', exact: true }),
  ).toHaveCount(0);
  const resultBounds = await result.boundingBox();
  const summaryBounds = await summary.boundingBox();
  expect(resultBounds!.y + resultBounds!.height).toBeLessThan(summaryBounds!.y);
  expect(
    await panel.evaluate((node) => node.scrollWidth > node.clientWidth),
  ).toBe(false);
  if (['chromium', 'touch'].includes(info.project.name))
    await work(page).screenshot({
      path: info.outputPath('collaboration-result.png'),
    });
  const goal = panel.getByRole('heading', {
    name: 'Prepare the onboarding guide with clear responsibilities.',
    exact: true,
  });
  const original = panel.locator('details.goal-disclosure');
  const goalToggle = original.locator('summary');
  const originalText = original.getByText(/Preserve the original sources/);
  await expect(goal).toBeVisible();
  await expect(originalText).not.toBeVisible();
  await goalToggle.click();
  await expect(original).toHaveAttribute('open', '');
  await expect(originalText).toBeVisible();
  await panel.getByRole('tab', { name: 'Session setup', exact: true }).click();
  await expect(goal).toBeVisible();
  await expect(original).toHaveAttribute('open', '');
  await goalToggle.press('Space');
  await expect(original).not.toHaveAttribute('open');
  await expect(goalToggle).toBeFocused();
  await expect(originalText).not.toBeVisible();
  await expect(
    panel.getByRole('region', {
      name: 'Collaboration participants',
      exact: true,
    }),
  ).toContainText('Personal Runner 2');
  await expect(
    panel.getByRole('region', { name: 'Collaboration allowance', exact: true }),
  ).toContainText('9 / 24');
  await panel.getByRole('tab', { name: 'Activity', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(
    panel
      .getByRole('region', { name: 'Collaboration turns', exact: true })
      .getByRole('button', { name: 'Writer · Completed', exact: true }),
  ).toBeVisible();
  await expect(
    panel
      .getByRole('region', { name: 'Collaboration turns', exact: true })
      .getByRole('button', { name: 'Writer · Completed', exact: true }),
  ).toHaveAccessibleDescription('Personal Runner 1');
  await expect(
    panel.getByRole('region', { name: 'Team input', exact: true }),
  ).toContainText('independent of later Room changes');
  if (['chromium', 'touch'].includes(info.project.name))
    await work(page).screenshot({
      path: info.outputPath('collaboration-activity.png'),
    });
  await result.click();
  const selected = library(page).getByRole('region', {
    name: 'Selected file',
    exact: true,
  });
  await expect(selected).toContainText('Original agreed instructions.');
  await expect(selected).not.toContainText('Subsequent unrelated changes.');
  await expect(library(page)).toContainText('Historical version · read only');
  await expect(
    selected.getByRole('button', { name: 'Edit Text', exact: true }),
  ).toBeDisabled();
});

test('history pages keep their frozen position and drafts through refresh and failed reads', async ({
  page,
}, info) => {
  const value = await fixture(page, `collaboration-pages-${info.project.name}`);
  const inputs = Array.from({ length: 45 }, (_, index) => ({
    id: `input-${index + 1}`,
    seq: index + 1,
    authorUserId: 'teammate',
    authorName: 'Teammate',
    content: `Original constraint ${index + 1}.`,
    createdAt: new Date().toISOString(),
  }));
  value.setTask({ inputs });
  await value.refresh();
  await value.open();
  const panel = detail(page);
  await panel
    .getByLabel('Add input for the next turn', { exact: true })
    .fill('An unfinished new constraint.');
  await panel.getByRole('tab', { name: 'Activity', exact: true }).click();
  const history = panel.getByRole('region', {
    name: 'Team input',
    exact: true,
  });
  await expect(history).toContainText('Original constraint 1.');
  await expect(history).not.toContainText('Original constraint 21.');
  let fail = true;
  const reads: string[] = [];
  await page.route(`**/api/tasks/${value.task.id}/inputs?*`, (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const query = new URL(route.request().url()).searchParams;
    if (query.get('after') !== '20') return route.fallback();
    reads.push(query.toString());
    if (!fail) return route.fallback();
    fail = false;
    return route.fulfill({
      status: 503,
      json: { error: 'History is temporarily unavailable.' },
    });
  });
  await history
    .getByRole('button', { name: 'Next Inputs', exact: true })
    .click();
  await expect(history).toContainText('History is temporarily unavailable.');
  await history
    .getByRole('button', { name: 'Retry Inputs', exact: true })
    .click();
  await expect(history).toContainText('Original constraint 21.');
  expect(reads[1]).toEqual(reads[0]);
  expect(reads[1]).toContain('through=45');
  value.setTask({
    revision: 2,
    inputs: [
      ...inputs,
      { ...inputs[0], id: 'input-46', seq: 46, content: 'New constraint 46.' },
    ],
  });
  await value.refresh();
  await expect(
    history.getByRole('button', { name: 'View New Inputs', exact: true }),
  ).toBeVisible();
  await expect(history).toContainText('Original constraint 21.');
  await expect(history).not.toContainText('New constraint 46.');
  await panel.getByRole('tab', { name: 'Overview', exact: true }).click();
  await expect(
    panel.getByLabel('Add input for the next turn', { exact: true }),
  ).toHaveValue('An unfinished new constraint.');
  await panel.getByRole('tab', { name: 'Activity', exact: true }).click();
  await expect(history).toContainText('Original constraint 21.');
  await history
    .getByRole('button', { name: 'Next Inputs', exact: true })
    .click();
  await expect(history).toContainText('Original constraint 45.');
  await expect(history).not.toContainText('New constraint 46.');
  await history
    .getByRole('button', { name: 'View New Inputs', exact: true })
    .click();
  await expect(history).toContainText('New constraint 46.');
  await history
    .getByRole('button', { name: 'Previous Inputs', exact: true })
    .click();
  await expect(history).toContainText('Original constraint 45.');
  await expect(history).not.toContainText('New constraint 46.');
  if (['chromium', 'touch'].includes(info.project.name))
    await work(page).screenshot({
      path: info.outputPath('collaboration-pages.png'),
    });
  expect(
    await panel.evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
  ).toBe(true);

  await panel
    .getByRole('button', { name: 'Back to Work Item', exact: true })
    .click();
  value.setTask({
    revision: 3,
    inputs: [
      ...value.task.inputs!,
      { ...inputs[0], id: 'input-47', seq: 47, content: 'New constraint 47.' },
    ],
  });
  let releaseHead = () => {};
  const headGate = new Promise<void>((resolve) => {
    releaseHead = resolve;
  });
  let headReads = 0;
  const pinnedRanges: string[] = [];
  await page.route(`**/api/tasks/${value.task.id}/inputs?*`, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const query = new URL(route.request().url()).searchParams;
    const through = query.get('through');
    if (through) pinnedRanges.push(through);
    else {
      headReads++;
      await headGate;
    }
    return route.fallback();
  });
  try {
    await value.open();
    expect(headReads).toBe(0);
    const note = panel.getByLabel('Add input for the next turn', {
      exact: true,
    });
    const reopenedDraft = 'Keep my note while the latest input range loads.';
    await note.fill(reopenedDraft);
    await panel.getByRole('tab', { name: 'Activity', exact: true }).click();
    await expect.poll(() => headReads).toBeGreaterThan(0);
    expect(pinnedRanges).toEqual([]);
    releaseHead();
    await expect.poll(() => pinnedRanges).toContain('47');
    await panel.getByRole('tab', { name: 'Overview', exact: true }).click();
    await expect(note).toHaveValue(reopenedDraft);
    await panel.getByRole('tab', { name: 'Activity', exact: true }).click();
    await history
      .getByRole('button', { name: 'Next Inputs', exact: true })
      .click();
    await expect(history).toContainText('Original constraint 21.');
    await history
      .getByRole('button', { name: 'Next Inputs', exact: true })
      .click();
    await expect(history).toContainText('New constraint 47.');
  } finally {
    releaseHead();
    await page.unrouteAll({ behavior: 'wait' });
  }
});

test('model refresh is explicit and an uncertain continuation preserves its exact authorization', async ({
  page,
}, info) => {
  const value = await fixture(page, `model-refresh-${info.project.name}`);
  value.setTask({
    status: 'needs_attention',
    turnsUsed: 1,
    modelRequestsUsed: 2,
    error: 'The model response reached its output limit.',
  });
  await value.refresh();
  await value.open();
  await detail(page)
    .getByRole('button', { name: 'Continue…', exact: true })
    .click();
  const refresh = detail(page).getByRole('checkbox', {
    name: 'Use current model settings',
    exact: true,
  });
  await expect(refresh).not.toBeChecked();
  await refresh.check();
  await expect(detail(page)).toContainText(
    'Earlier executions keep their settings.',
  );
  await detail(page)
    .getByLabel('What should happen next?', { exact: true })
    .fill(
      'Continue with the current model settings and the existing allowance.',
    );
  const requests: Record<string, unknown>[] = [];
  let receipt: Task | undefined;
  await page.route(
    `**/api/tasks/${value.task.id}/continue?*`,
    async (route) => {
      requests.push(route.request().postDataJSON());
      if (requests.length === 1) {
        value.setTask({ status: 'queued', revision: 2, error: '' });
        receipt = value.task;
        return route.abort();
      }
      return route.fulfill({ json: { task: receipt } });
    },
  );
  await detail(page)
    .getByRole('button', { name: 'Continue work', exact: true })
    .click();
  await expect(
    detail(page).getByRole('button', { name: 'Retry Save', exact: true }),
  ).toBeVisible();
  await expect(refresh).toBeChecked();
  await expect(refresh).toBeDisabled();
  await page.reload();
  await openApp(page, 'Discussion');
  await value.open();
  await expect(refresh).toBeChecked();
  await expect(refresh).toBeDisabled();
  await detail(page)
    .getByRole('button', { name: 'Retry Save', exact: true })
    .click();
  await expect(detail(page)).toContainText('Continuation requested.');
  expect(requests).toHaveLength(2);
  expect(requests[1]).toEqual(requests[0]);
  expect(requests[0]).toMatchObject({
    revision: 1,
    refreshModelSettings: true,
    addTurns: 0,
    addModelRequests: 0,
  });
});

test('captured partial files are an explicit starting choice preserved across uncertain recovery', async ({
  page,
}, info) => {
  const value = await fixture(page, `captured-recovery-${info.project.name}`);
  const runId = `captured-${randomUUID()}`;
  value.setTask({
    status: 'needs_attention',
    turnsUsed: 2,
    modelRequestsUsed: 18,
    checkpointCommit: 'original-task-draft',
    error: 'The last execution reached its step limit.',
  });
  value.setRecoveryRun({
    runId,
    commit: 'b'.repeat(40),
    agentName: 'Writer',
    fileCount: 6,
    reviewPath: 'notes.md',
  });
  await value.refresh();
  await value.open();
  await detail(page)
    .getByRole('button', { name: 'Continue…', exact: true })
    .click();
  const starting = detail(page).getByLabel('Starting files', { exact: true });
  await expect(starting).toHaveValue('draft');
  await starting.selectOption(`run:${runId}`);
  await expect(detail(page)).toContainText(
    'Checks have not passed; Room files stay unchanged.',
  );
  await expect(
    detail(page).getByRole('button', {
      name: 'Review Saved Files',
      exact: true,
    }),
  ).toBeVisible();
  await starting.selectOption('latest');
  await expect(detail(page)).toContainText(
    'Start a new draft from current Room files.',
  );
  await expect(
    detail(page).getByRole('button', {
      name: 'Review Saved Files',
      exact: true,
    }),
  ).toHaveCount(0);
  await starting.selectOption(`run:${runId}`);
  await detail(page)
    .getByLabel('What should happen next?', { exact: true })
    .fill('Continue the captured implementation and run its checks.');
  const requests: Record<string, unknown>[] = [];
  let receipt: Task | undefined;
  await page.route(
    `**/api/tasks/${value.task.id}/continue?*`,
    async (route) => {
      requests.push(route.request().postDataJSON());
      if (requests.length === 1) {
        value.setTask({
          status: 'queued',
          revision: 2,
          error: '',
          checkpointCommit: 'captured-files',
        });
        value.setRecoveryRun(undefined);
        receipt = value.task;
        return route.abort();
      }
      return route.fulfill({ json: { task: receipt } });
    },
  );
  await detail(page)
    .getByRole('button', { name: 'Continue work', exact: true })
    .click();
  await expect(
    detail(page).getByRole('button', { name: 'Retry Save', exact: true }),
  ).toBeVisible();
  await expect(starting).toBeDisabled();
  await page.reload();
  await openApp(page, 'Discussion');
  await value.open();
  await expect(starting).toHaveValue(`run:${runId}`);
  await expect(starting).toBeDisabled();
  await expect(starting.locator('option:checked')).toHaveText(
    'Saved work from selected attempt',
  );
  await detail(page)
    .getByRole('button', { name: 'Retry Save', exact: true })
    .click();
  await expect(detail(page)).toContainText('Continuation requested.');
  expect(requests).toHaveLength(2);
  expect(requests[1]).toEqual(requests[0]);
  expect(requests[0]).toMatchObject({
    fromRunId: runId,
    fromLatest: false,
    addTurns: 0,
    addModelRequests: 0,
  });
});

test('a stale saved-file choice remains visible and requires a new starting choice', async ({
  page,
}, info) => {
  const value = await fixture(page, `stale-capture-${info.project.name}`);
  const runId = `old-capture-${randomUUID()}`;
  value.setTask({ status: 'needs_attention', turnsUsed: 1 });
  value.setRecoveryRun({
    runId,
    commit: 'b'.repeat(40),
    agentName: 'Writer',
    fileCount: 3,
    reviewPath: 'notes.md',
  });
  await value.refresh();
  await value.open();
  await detail(page)
    .getByRole('button', { name: 'Continue…', exact: true })
    .click();
  const starting = detail(page).getByLabel('Starting files', { exact: true });
  await starting.selectOption(`run:${runId}`);
  await detail(page)
    .getByLabel('What should happen next?', { exact: true })
    .fill('Keep my continuation instruction.');
  value.setTask({ revision: 2 });
  value.setRecoveryRun(undefined);
  await value.refresh();
  await expect(starting).toHaveValue(`run:${runId}`);
  await expect(detail(page)).toContainText('Choose starting files again.');
  await expect(
    detail(page).getByRole('button', {
      name: 'Continue work',
      exact: true,
    }),
  ).toBeDisabled();
  await starting.selectOption('draft');
  await expect(
    detail(page).getByRole('button', {
      name: 'Continue work',
      exact: true,
    }),
  ).toBeEnabled();
  await expect(
    detail(page).getByLabel('What should happen next?', { exact: true }),
  ).toHaveValue('Keep my continuation instruction.');
});

test(`reviewing exact saved files preserves unfinished continuation in Work`, async ({
  page,
}, info) => {
  const value = await fixture(page, `review-partial-Work-${info.project.name}`);
  const initial = await (
    await page.request.get(`/api/resources/${value.room.resourceId}/files`)
  ).json();
  // The captured change must be selected even when it is not the first file.
  const existing = await mutate(
    page,
    `/resources/${value.room.resourceId}/files`,
    {
      requestId: randomUUID(),
      expectedCommit: initial.commit,
      path: 'a.md',
      content: '# Unrelated file',
    },
    'PUT',
  );
  expect(existing.ok()).toBe(true);
  const draft = (await existing.json()).publication.commit as string;
  const saved = await mutate(
    page,
    `/resources/${value.room.resourceId}/files`,
    {
      requestId: randomUUID(),
      expectedCommit: draft,
      path: 'captured.md',
      content:
        '# Captured implementation\n\nPartial files from the failed attempt.',
    },
    'PUT',
  );
  expect(saved.ok()).toBe(true);
  const captured = (await saved.json()).publication.commit as string;
  const newer = await mutate(
    page,
    `/resources/${value.room.resourceId}/files`,
    {
      requestId: randomUUID(),
      expectedCommit: captured,
      path: 'captured.md',
      content:
        '# Newer shared files\n\nThis is not the selected captured version.',
    },
    'PUT',
  );
  expect(newer.ok()).toBe(true);
  const runId = `review-captured-${randomUUID()}`;
  value.setTask({
    status: 'needs_attention',
    turnsUsed: 2,
    modelRequestsUsed: 18,
    checkpointCommit: draft,
  });
  value.setRecoveryRun({
    runId,
    commit: captured,
    agentName: 'Writer',
    fileCount: 1,
    reviewPath: 'captured.md',
  });
  await value.refresh();
  await value.open();
  const win = work(page);
  const panel = win.getByRole('region', {
    name: 'Session details',
    exact: true,
  });
  await expect(panel).toBeVisible();
  await panel.getByRole('button', { name: 'Continue…', exact: true }).click();
  await panel
    .getByLabel('Starting files', { exact: true })
    .selectOption(`run:${runId}`);
  const instruction = `Keep this unfinished Work continuation while reviewing the captured files.`;
  await panel
    .getByLabel('What should happen next?', { exact: true })
    .fill(instruction);
  await panel
    .getByLabel('Additional model requests', { exact: true })
    .fill('16');
  await panel
    .getByRole('checkbox', {
      name: 'Use current model settings',
      exact: true,
    })
    .check();
  const writes: string[] = [];
  const fileReads: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (
      request.method() === 'GET' &&
      url.pathname === `/api/resources/${value.room.resourceId}/files`
    )
      fileReads.push(url.searchParams.get('commit') || '');
    if (
      !['GET', 'HEAD'].includes(request.method()) &&
      (/^\/api\/(?:tasks\/|runs\/|daemon\/model\/|work-items\/[^/]+\/actions\/)/.test(
        url.pathname,
      ) ||
        /^\/api\/rooms\/[^/]+\/(?:messages|tasks|work-items)$/.test(
          url.pathname,
        ) ||
        /^\/api\/resources\/[^/]+\/(?:files|restore)$/.test(url.pathname))
    )
      writes.push(`${request.method()} ${url.pathname}`);
  });
  await panel
    .getByRole('button', { name: 'Review Saved Files', exact: true })
    .click();
  await expect(library(page)).toBeVisible();
  await expect(library(page)).toContainText('Historical version · read only');
  await expect(
    library(page).getByRole('heading', {
      name: 'Captured implementation',
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    library(page).getByRole('heading', {
      name: 'Newer shared files',
      exact: true,
    }),
  ).toHaveCount(0);
  expect(fileReads).toContain(captured);
  await library(page)
    .getByRole('navigation', { name: 'Camp' })
    .getByRole('button', { name: 'Work', exact: true })
    .click();
  await expect(panel).toBeVisible();
  await expect(
    panel.getByLabel('What should happen next?', { exact: true }),
  ).toHaveValue(instruction);
  await expect(panel.getByLabel('Starting files', { exact: true })).toHaveValue(
    `run:${runId}`,
  );
  await expect(
    panel.getByLabel('Additional model requests', { exact: true }),
  ).toHaveValue('16');
  await expect(
    panel.getByRole('checkbox', {
      name: 'Use current model settings',
      exact: true,
    }),
  ).toBeChecked();
  expect(writes).toEqual([]);
});

for (const scope of ['task', 'members'] as const) {
  test(`a revoked collaboration ${scope} hides its accepted data and recovers on retry`, async ({
    page,
  }, info) => {
    const value = await fixture(page, `denied-${scope}-${info.project.name}`);
    value.setTask({
      status: 'waiting_for_person',
      question: {
        id: 'question',
        text: 'Which team will use the guide?',
        options: [],
        answer: '',
        answeredByUserId: '',
      },
    });
    const denied = `Access to the ${scope} was withdrawn.`;
    const deny = (route: Route) =>
      route.fulfill({ status: 403, json: { error: denied } });
    const draft = 'An unsubmitted answer.';
    let path = `**/api/tasks/${value.task.id}?*`;
    const panel = detail(page);
    let target = panel.getByRole('heading', { name: value.task.goal });
    let retry = 'Refresh';
    if (scope === 'task') {
      value.setTask({ status: 'running', question: undefined });
      await value.open();
      await panel
        .getByLabel('Add input for the next turn', { exact: true })
        .fill(draft);
    } else {
      path = `**/api/rooms/${value.room.id}/members`;
      value.setTask({ status: 'needs_attention', question: undefined });
      await value.open();
      await panel
        .getByRole('button', { name: 'Continue…', exact: true })
        .click();
      await panel
        .getByRole('checkbox', { name: 'Change participants or Runners' })
        .check();
      target = panel.getByRole('checkbox', {
        name: value.agents[0].name,
        exact: true,
      });
      retry = 'Retry Agents';
    }
    await expect(target).toBeVisible();
    await page.route(path, deny);
    if (scope === 'members')
      await value.notify(
        'membership.updated',
        value.room.id,
        value.agents[0].id,
      );
    else await value.refresh();
    const alert = panel.getByRole('alert').filter({ hasText: denied });
    await expect(alert).toBeVisible();
    await panel.screenshot({ path: info.outputPath(`denied-${scope}.png`) });
    await expect(target).toHaveCount(0);
    await page.unroute(path, deny);
    await alert.getByRole('button', { name: retry, exact: true }).click();
    await expect(target).toBeVisible();
    if (scope === 'task')
      await expect(
        panel.getByLabel('Add input for the next turn', { exact: true }),
      ).toHaveValue(draft);
  });
}
