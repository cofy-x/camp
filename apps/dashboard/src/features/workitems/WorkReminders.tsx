import { Button } from '@cofy-x/camp-platinum';
import { useRead } from '../../shared/reads/useRead';
import type { WorkItem } from './api';
import type { WorkOperation } from './useWorkItemOperation';

export function ReminderDates({
  item,
  zone,
  preview,
  eligible,
}: {
  item: WorkItem;
  zone: string;
  preview: ReturnType<typeof useRead<{ dates: string[] }>>;
  eligible: boolean;
}) {
  const stamp = (time: string) =>
    new Date(time).toLocaleString(undefined, {
      timeZone: zone,
      dateStyle: 'medium',
      timeStyle: 'medium',
    });
  return (
    <div className="automation-input">
      <strong>
        {zone} · {Math.max(0, item.budget.maxFollowUps - item.usage.followUps)}{' '}
        reminders left · Expires {stamp(item.expiresAt)}
      </strong>
      {eligible &&
        (preview.error ? (
          <p role="alert" className="app-error">
            {preview.error}{' '}
            <Button type="button" onClick={() => void preview.refresh()}>
              Retry
            </Button>
          </p>
        ) : !preview.data ? (
          <p role="status">Checking dates…</p>
        ) : !preview.data.dates.length ? (
          <p>No dates remain within this allowance and expiry.</p>
        ) : (
          <p>Next dates · {preview.data.dates.map(stamp).join(' · ')}</p>
        ))}
      <p>
        One Inbox reminder at a time. Acknowledge to schedule the next one.
        Missed dates are skipped. No AI runs.
      </p>
    </div>
  );
}

export function WorkReminders({
  item,
  operation,
  editable,
  visible,
}: {
  item: WorkItem;
  operation: WorkOperation;
  editable: boolean;
  visible: boolean;
}) {
  const preview = useRead<{ dates: string[] }>(
    `/work-items/${encodeURIComponent(item.id)}/reminder-preview?revision=${item.revision}`,
    { enabled: visible },
  );
  const schedule = item.reminder;
  if (!schedule) return null;
  const due = item.workRecovery?.kind === 'reminder';
  const blocked = operation.blocked;
  const remaining = !!preview.data?.dates.length && !preview.error;
  const act = (
    action:
      'pause_reminder' | 'resume_reminder' | 'next_reminder' | 'end_reminder',
  ) => void operation.act(item.id, action, { revision: item.revision });
  return (
    <section className="work-item-wait" aria-label="Recurring reminder">
      <strong>
        {schedule.repeat === 'weekly' ? 'Weekly' : 'Daily'} ·{' '}
        {schedule.paused ? 'Paused' : due ? 'Due' : 'Scheduled'}
      </strong>
      <p>{schedule.condition}</p>
      <ReminderDates
        item={item}
        zone={schedule.timeZone}
        preview={preview}
        eligible
      />
      {editable && (
        <div className="app-actions">
          {due ? (
            remaining && (
              <Button
                primary
                disabled={blocked}
                onClick={() => act('next_reminder')}
              >
                Done for now
              </Button>
            )
          ) : schedule.paused ? (
            <Button
              disabled={blocked || !remaining}
              onClick={() => act('resume_reminder')}
            >
              Resume reminders
            </Button>
          ) : (
            <Button disabled={blocked} onClick={() => act('pause_reminder')}>
              Pause reminders
            </Button>
          )}
          <Button disabled={blocked} onClick={() => act('end_reminder')}>
            End reminders
          </Button>
        </div>
      )}
    </section>
  );
}
