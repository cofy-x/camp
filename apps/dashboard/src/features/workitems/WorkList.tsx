import { PixelIcon, type IconName } from '@cofy-x/camp-platinum';
import {
  currentExecution,
  scheduleStartLabel,
  storageHost,
  workItemQuestion,
  workItemRecovery,
  workItemStatus,
} from './presentation';
import type { WorkListItem } from './api';
import { goalTitle } from '../../shared/content/goal-title';

interface ListProps {
  items: WorkListItem[];
  hideRoom: boolean;
  onSelect: (item: WorkListItem) => void;
}

const decisionLabels = {
  question: { mine: 'Answer…', waiting: 'Awaiting answer' },
  judgment: { mine: 'Answer…', waiting: 'Awaiting decision' },
  completion: { mine: 'Review…', waiting: 'Awaiting confirmation' },
};

// Only the server knows which decisions belong to this person. A teammate's
// open question still has a status, but belongs outside the personal queue.
function workGroup(item: WorkListItem) {
  if (item.needsYou) return 'Needs me';
  if (item.schedule && !item.activeTaskId) return 'Scheduled';
  if (
    item.status === 'waiting' ||
    item.status === 'waiting_for_person' ||
    workItemQuestion(item) ||
    item.completionWait
  )
    return 'Waiting';
  if (item.activeTaskId || item.status === 'running') return 'In progress';
  return 'Open';
}

function rowIcon(item: WorkListItem): IconName {
  if (item.status === 'completed') return 'document';
  if (item.status === 'cancelled') return 'notes';
  if (workItemQuestion(item)) return 'conversation';
  if (item.needsYou) return 'info';
  if (item.activeTaskId || item.status === 'running') return 'agent';
  if (item.schedule) return 'checklist';
  if (item.status === 'waiting' || item.completionWait) return 'notes';
  return 'clipboard';
}

function Rows({ items, hideRoom, onSelect }: ListProps) {
  return (
    <ul className="work-item-list work-list">
      {items.map((item) => {
        const title = goalTitle(item.goal);
        const question = workItemQuestion(item);
        const status = item.archivedAt
          ? 'Archived'
          : question
            ? decisionLabels[question.kind][item.needsYou ? 'mine' : 'waiting']
            : workItemStatus(item);
        const execution = currentExecution(item);
        const step =
          question?.text ||
          (item.schedule?.storageHold &&
            `Check disk space on ${storageHost(item.schedule)}`) ||
          workItemRecovery(item)?.message ||
          (!item.dispatchPaused && execution?.waitingReason);
        const showStep = step && step !== status && step !== title;
        const room = hideRoom ? '' : item.roomName;
        const due = item.dueAt
          ? `Due ${item.dueAt.length === 10 ? item.dueAt : new Date(item.dueAt).toLocaleDateString()}`
          : '';
        const agent = execution?.currentAgentName || item.schedule?.agentName;
        const plan = item.schedule;
        const next = !plan?.paused && plan?.dates?.[0];
        const details = [
          room,
          agent,
          plan && `${plan.started} of ${plan.runs} started`,
          plan && plan.skipped > 0 && `${plan.skipped} skipped`,
          next &&
            `${scheduleStartLabel(plan, next)} ${new Date(next).toLocaleString(
              undefined,
              {
                timeZone: plan.timeZone,
                month: 'short',
                day: 'numeric',
                hour: 'numeric',
                minute: '2-digit',
                timeZoneName: 'short',
              },
            )}`,
          due,
        ]
          .filter(Boolean)
          .join(' · ');
        const id = `work-row-${item.id}`;
        return (
          <li key={item.id}>
            <button
              type="button"
              data-work-row={item.id}
              data-state={question ? 'waiting_for_person' : item.status}
              data-needs-me={item.needsYou || undefined}
              aria-labelledby={[
                `${id}-title`,
                `${id}-status`,
                showStep && `${id}-step`,
              ]
                .filter(Boolean)
                .join(' ')}
              aria-describedby={details ? `${id}-context` : undefined}
              onClick={() => onSelect(item)}
            >
              <PixelIcon name={rowIcon(item)} size={24} />
              <span className="work-list-copy">
                <span className="work-item-row-title" id={`${id}-title`}>
                  {title}
                </span>
                {showStep && (
                  <span className="work-item-row-decision" id={`${id}-step`}>
                    {step}
                  </span>
                )}
                {details && (
                  <small className="work-item-row-context" id={`${id}-context`}>
                    {details}
                  </small>
                )}
              </span>
              <span className="work-list-status" id={`${id}-status`}>
                {status}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

export function WorkList({
  grouped,
  showCounts,
  ...props
}: ListProps & { grouped: boolean; showCounts?: boolean }) {
  if (!props.items.length) return null;
  if (!grouped) return <Rows {...props} />;
  const groups: Record<ReturnType<typeof workGroup>, WorkListItem[]> = {
    'Needs me': [],
    'In progress': [],
    Open: [],
    Scheduled: [],
    Waiting: [],
  };
  for (const item of props.items) groups[workGroup(item)].push(item);
  return Object.entries(groups).map(
    ([name, items]) =>
      items.length > 0 && (
        <section
          key={name}
          className="work-group"
          data-priority={name === 'Needs me' || undefined}
        >
          <header>
            <h2>{name}</h2>
            {showCounts && <span>{items.length}</span>}
          </header>
          <Rows {...props} items={items} />
        </section>
      ),
  );
}
