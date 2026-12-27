import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { writeStored } from '../../shared/tabState';
import type { WorkActivity } from './api';
import { WorkItemActivity } from './WorkItemActivity';

let page: WorkActivity[];
vi.mock('../../shared/reads/useRead', () => ({
  useReadVisibility: () => true,
  useReadStore: () => ({}),
  useRead: (path: string | null) => ({
    data: path ? { items: page, nextCursor: 'earlier' } : undefined,
  }),
}));

function occurrence(taskId: string, seq = 50): WorkActivity[] {
  return [
    [
      'scheduled_finish',
      'Finished run 36 of 61 using 6 of 14 model requests. Skipped 0 starts while busy.',
    ],
    ['result', '### Saved report\n\n[Source](https://example.org)'],
    ['allowance_released', 'Unused requests returned.'],
    ['scheduled_start', 'Started on schedule.'],
  ].map(([kind, content], index) => ({
    seq: seq - index * 2,
    id: `${taskId}-${kind}-${seq}`,
    kind,
    taskId,
    content,
    createdAt: new Date((seq - index) * 1000).toISOString(),
  }));
}

function render(entries: WorkActivity[]) {
  page = entries;
  return renderToStaticMarkup(
    createElement(WorkItemActivity, {
      itemId: 'work',
      active: true,
      refreshKey: 0,
      onOpenTask: vi.fn(),
    }),
  );
}

describe('scheduled Work activity', () => {
  it('keeps a timestamp, the exact finish note, execution and paging actions for each compact run', () => {
    const latest = occurrence('latest');
    const previous = occurrence('previous', 30);
    previous[0].content = 'Completed with no skipped starts.';
    const html = render([...latest, ...previous]);
    expect(html.match(/data-history-record/g)).toHaveLength(2);
    for (const [finish] of [latest, previous]) {
      expect(html).toContain(finish.content);
      expect(html).toContain(finish.createdAt);
    }
    expect(html.match(/Scheduled run finished · View execution/g)).toHaveLength(
      2,
    );
    expect(html.match(/Result report/g)).toHaveLength(2);
    expect(html.match(/Run details/g)).toHaveLength(2);
    expect(html).not.toContain('Saved report');
    expect(html).toContain('Earlier');
  });

  it('restores disclosures with all four original timestamps, Markdown and execution links', () => {
    const entries = occurrence('review');
    writeStored(`work-activity:work:${entries[1].id}`, 'true');
    writeStored(`work-activity-details:work:${entries[0].id}`, 'true');
    const html = render(entries);
    expect(html.match(/data-history-record/g)).toHaveLength(1);
    expect(html.match(/· View execution/g)).toHaveLength(4);
    for (const entry of entries) expect(html).toContain(entry.createdAt);
    expect(html).toContain('<h3>Saved report</h3>');
    expect(html).toContain('href="https://example.org"');
    expect(html).toContain(entries[2].content);
    expect(html).toContain(entries[3].content);
  });

  it('leaves split pages, interruptions and ambiguous identities as individual events', () => {
    const events = occurrence('run');
    const [finish, result, release, start] = events;
    for (const entries of [
      events.slice(0, 2),
      events.slice(2),
      [finish, result, { ...release, taskId: 'other' }, start],
      [finish, result, { ...release, seq: result.seq }, start],
      [finish, release, result, start],
      [{ ...finish, kind: 'scheduled_blocked' }, result, release, start],
      [
        finish,
        result,
        { ...release, id: 'stop', kind: 'stop' },
        release,
        start,
      ],
      [...events, { ...start, seq: 1, id: 'duplicate' }],
      events.map((entry) => ({ ...entry, taskId: '' })),
    ]) {
      const html = render(entries);
      expect(html.match(/data-history-record/g)).toHaveLength(entries.length);
      expect(html).not.toContain('Run details');
      for (const entry of entries) expect(html).toContain(entry.createdAt);
    }
  });
});
