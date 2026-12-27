import { Button, Progress } from '@cofy-x/camp-platinum';
import type { ScheduleInput, SchedulePreview, WorkItem } from './api';
import { scheduleStartLabel, storageHost } from './presentation';
import type { WorkOperation } from './useWorkItemOperation';

export function scheduleDate(date: string, timeZone: string) {
  return new Date(date).toLocaleString(undefined, {
    timeZone,
    dateStyle: 'medium',
    timeStyle: 'medium',
  });
}

export function scheduleCount(n: number, label: string) {
  return n + ' ' + label + (n === 1 ? '' : 's');
}

function cadence(input: ScheduleInput) {
  if (input.repeat === 'interval')
    return input.intervalMinutes === 1
      ? 'Every minute'
      : `Every ${input.intervalMinutes} minutes`;
  return { daily: 'Daily', weekly: 'Weekly', hourly: 'Hourly' }[input.repeat];
}

export function ScheduleSummary({
  plan,
}: {
  plan: ScheduleInput & Omit<SchedulePreview, 'grant'>;
}) {
  return (
    <>
      <p>
        <strong>{plan.agentName}</strong> ·{' '}
        {plan.access === 'write'
          ? 'May edit files and run permitted commands'
          : 'Read access'}{' '}
        · {plan.runnerName} · {plan.model}
      </p>
      <p>
        Up to {scheduleCount(plan.maxTurns, 'turn')} and{' '}
        {scheduleCount(plan.requestsPerRun, 'model request')} per run
        {' · '}
        {scheduleCount(plan.runs * plan.requestsPerRun, 'request')} total
      </p>
      <p>
        Expires {scheduleDate(plan.expiresAt, plan.timeZone)} · {plan.timeZone}
      </p>
    </>
  );
}

export function ScheduleDates({
  plan,
}: {
  plan: ScheduleInput & Pick<SchedulePreview, 'dates'>;
}) {
  return (
    <div className="work-schedule">
      <strong>
        {cadence(plan)} · {scheduleCount(plan.runs, 'run')} · {plan.timeZone}
      </strong>
      <p>
        {plan.dates
          .map((date) => scheduleDate(date, plan.timeZone))
          .join(' · ')}
        {plan.dates.length < plan.runs && ' …'}
      </p>
    </div>
  );
}

export function ScheduleStatus({
  item,
  operation,
  editable,
}: {
  item: WorkItem;
  operation: WorkOperation;
  editable: boolean;
}) {
  const plan = item.schedule;
  if (!plan) return null;
  const act = (action: 'pause_schedule' | 'resume_schedule' | 'end_schedule') =>
    void operation.act(item.id, action, { revision: item.revision });
  const next = plan.dates?.[0];
  const blocked = item.status === 'needs_attention' && !item.activeTaskId;
  const used = item.usage.modelRequests;
  const held = item.usage.reservedModelRequests - used;
  const limit = item.budget.maxModelRequests;
  return (
    <section className="work-schedule" aria-label="AI schedule">
      <div className="work-schedule-overview">
        <div>
          <strong>
            {cadence(plan)} · {plan.paused ? 'Schedule paused' : 'AI schedule'}
          </strong>
          {next && !plan.paused && (
            <p>
              {scheduleStartLabel(plan, next)}{' '}
              <time dateTime={next}>{scheduleDate(next, plan.timeZone)}</time>
              {' · '}
              {plan.timeZone}
            </p>
          )}
          {plan.lastDueAt && !blocked && (
            <p>
              {item.activeTaskId ? 'Current run for' : 'Last'}{' '}
              <time dateTime={plan.lastDueAt}>
                {scheduleDate(plan.lastDueAt, plan.timeZone)}
              </time>
              {' · '}
              {item.activeTaskId ? plan.timeZone : plan.lastOutcome}
            </p>
          )}
        </div>
        <div>
          <Progress
            label={`${plan.started} of ${plan.runs} started${plan.skipped > 0 ? ` · ${plan.skipped} skipped` : ''}`}
            value={plan.started}
            max={plan.runs}
          />
          {limit > 0 && (
            <Progress
              label={`Model requests · ${used} of ${limit} used`}
              value={used}
              max={limit}
            />
          )}
          {held > 0 && (
            <p>{scheduleCount(held, 'request')} reserved for this run</p>
          )}
        </div>
      </div>
      {plan.storageHold && (
        <p role="status">
          Check that {storageHost(plan)} has at least 2 GiB free. No requests
          reserved for the next run. Camp checks again until authorization
          expires. Missed starts may be skipped.
        </p>
      )}
      {!plan.storageHold && plan.waitingForFiles && (
        <p>
          Waiting for another scheduled writer to finish. This run will use the
          latest Room files. No requests reserved yet.
        </p>
      )}
      <details>
        <summary>
          {plan.agentName} ·{' '}
          {scheduleCount(plan.requestsPerRun, 'model request')} per run
        </summary>
        <ScheduleSummary plan={plan} />
      </details>
      {editable && (
        <>
          {item.activeTaskId && (
            <p>Changing the schedule leaves the current run active.</p>
          )}
          {item.activeTaskId &&
            item.execution?.status === 'needs_attention' && (
              <p>
                End the schedule before changing this run’s allowance, Agent or
                Runner.
              </p>
            )}
          <div className="app-actions">
            {plan.started < plan.runs && !blocked && (
              <Button
                disabled={operation.blocked}
                onClick={() =>
                  act(plan.paused ? 'resume_schedule' : 'pause_schedule')
                }
              >
                {plan.paused ? 'Resume schedule' : 'Pause schedule'}
              </Button>
            )}
            <Button
              disabled={operation.blocked}
              onClick={() => act('end_schedule')}
            >
              End schedule
            </Button>
          </div>
        </>
      )}
    </section>
  );
}
