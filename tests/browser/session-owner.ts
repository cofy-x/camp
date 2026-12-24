import { randomUUID } from 'node:crypto';
import { expect, type Page } from '@playwright/test';
import type { Task } from '../../apps/dashboard/src/features/collaboration/api';
import { mutate } from './team-helpers';

// The owner is real. Freeze the review link while the session under test changes.
export async function sessionOwner(
  page: Page,
  task: Omit<Task, 'workItemId'>,
): Promise<Task> {
  const response = await mutate(page, `/rooms/${task.roomId}/work-items`, {
    requestId: randomUUID(),
    goal: task.goal,
  });
  expect(response.ok()).toBe(true);
  const { item } = await response.json();
  await page.route(`**/api/work-items/${item.id}?view=current`, (route) =>
    route.fulfill({
      json: {
        item: {
          ...item,
          status: 'running',
          activeTaskId: task.id,
          execution: {
            taskId: task.id,
            status: 'needs_attention',
            revision: 1,
            summary: '',
            error: '',
            activeRunId: '',
            updatedAt: task.updatedAt,
          },
        },
      },
    }),
  );
  return { ...task, workItemId: item.id };
}
