import type { ReactNode } from 'react';
import { Button } from '@cofy-x/camp-platinum';
import { MarkdownContent } from '../../shared/content/MarkdownContent';
import { ReadingDisclosure } from '../../shared/content/ReadingDisclosure';
import { WorkItemHistory } from './WorkItemHistory';
import type { WorkActivity } from './api';
import { workActivityLabel } from './presentation';
import './work-activity.css';

const documentLabels: Record<string, string> = {
  create: 'Original goal',
  result: 'Result report',
  complete: 'Completion note',
  completion_pending: 'Completion note',
};

const scheduledEvents = [
  'scheduled_finish',
  'result',
  'allowance_released',
  'scheduled_start',
];

// A page is newest first. Sequence numbers are shared across Work items, so
// they can have gaps. Never infer a missing event from another page or prose.
function groupActivityPage(entries: readonly WorkActivity[]) {
  const rows: [WorkActivity, ...WorkActivity[]][] = [];
  for (let i = 0; i < entries.length; i++) {
    const first = entries[i];
    const taskId = first.taskId;
    if (first.kind === 'scheduled_finish' && taskId?.trim()) {
      const group = entries.slice(i, i + scheduledEvents.length);
      const matches = scheduledEvents.every((kind, index) => {
        const entry = group[index];
        return (
          entry?.kind === kind &&
          entry.taskId === taskId &&
          entry.content.trim() &&
          (index === 0 || entry.seq < group[index - 1].seq)
        );
      });
      if (
        matches &&
        new Set(group.map((entry) => entry.id)).size === group.length &&
        entries.filter(
          (entry) =>
            entry.taskId === taskId && scheduledEvents.includes(entry.kind),
        ).length === group.length
      ) {
        rows.push([first, ...group.slice(1)]);
        i += group.length - 1;
        continue;
      }
    }
    rows.push([first]);
  }
  return rows;
}

function ActivityEntry({
  entry,
  itemId,
  onOpenTask,
  inline,
  children,
}: {
  entry: WorkActivity;
  itemId: string;
  onOpenTask: (id: string) => void;
  inline?: boolean;
  children?: ReactNode;
}) {
  const title = workActivityLabel(entry.kind);
  const date = new Date(entry.createdAt);
  const long =
    entry.content.length > 260 || entry.content.split('\n', 5).length > 4;
  const stateKey = `work-activity:${itemId}:${entry.id}`;
  const disclosure = !inline && (entry.kind === 'create' || long);
  return (
    <article className="work-activity-event">
      <header className="work-activity-event-heading">
        {entry.taskId ? (
          <Button
            variant="text"
            aria-label={`${title} · View execution`}
            onClick={() => onOpenTask(entry.taskId)}
          >
            {title}
          </Button>
        ) : (
          <strong>{title}</strong>
        )}
        <time dateTime={entry.createdAt} title={date.toLocaleString()}>
          {date.toLocaleString(undefined, {
            dateStyle: 'medium',
            timeStyle: 'medium',
          })}
        </time>
      </header>
      {entry.content.trim() &&
        (disclosure ? (
          <ReadingDisclosure
            label={documentLabels[entry.kind] ?? 'Full note'}
            stateKey={stateKey}
          >
            <div className={entry.kind === 'create' ? 'goal-prose' : undefined}>
              <MarkdownContent content={entry.content} />
            </div>
          </ReadingDisclosure>
        ) : (
          <MarkdownContent content={entry.content} />
        ))}
      {children}
    </article>
  );
}

export function WorkItemActivity({
  itemId,
  active,
  refreshKey,
  onOpenTask,
}: {
  itemId: string;
  active: boolean;
  refreshKey: number;
  onOpenTask: (id: string) => void;
}) {
  return (
    <div className="work-item-activity" hidden={!active}>
      <h3 className="work-section-title work-activity-title">Activity</h3>
      <WorkItemHistory
        itemId={itemId}
        kind="timeline"
        title="Activity"
        active={active}
        refreshKey={refreshKey}
        groupPage={groupActivityPage}
        render={(entry, [result, ...details]) => {
          const props = { itemId, onOpenTask };
          if (!result) return <ActivityEntry entry={entry} {...props} />;
          return (
            <ActivityEntry entry={entry} inline {...props}>
              <div className="work-activity-run-notes">
                <ReadingDisclosure
                  label="Result report"
                  stateKey={`work-activity:${itemId}:${result.id}`}
                >
                  <ActivityEntry entry={result} inline {...props} />
                </ReadingDisclosure>
                <ReadingDisclosure
                  label="Run details"
                  stateKey={`work-activity-details:${itemId}:${entry.id}`}
                >
                  {details.map((detail) => (
                    <ActivityEntry key={detail.id} entry={detail} {...props} />
                  ))}
                </ReadingDisclosure>
              </div>
            </ActivityEntry>
          );
        }}
      />
    </div>
  );
}
