import { useState } from 'react';
import { Button, Select } from '@cofy-x/camp-platinum';
import { goalTitle } from '../../shared/content/goal-title';
import type { Agent } from '../workspace/api';
import {
  workItemsApi,
  type WorkItem,
  type ScheduleInput,
  type SchedulePreview,
} from './api';
import type { WorkOperation } from './useWorkItemOperation';
import {
  WorkSetupNotice,
  workStartBlock,
  type WorkAvailability,
} from './WorkGrant';
import { localDateTime, utcDateTime } from './workSettings';
import {
  scheduleCount,
  scheduleDate,
  ScheduleDates,
  ScheduleSummary,
} from './ScheduleStatus';

function nextHour() {
  const date = new Date();
  date.setHours(date.getHours() + 1, 0, 0, 0);
  return localDateTime(date.toISOString());
}

export function ScheduleForm({
  item,
  members,
  contextReady,
  availability,
  operation,
  onAllowance,
}: {
  item: WorkItem;
  members: Agent[];
  contextReady: boolean;
  availability?: WorkAvailability;
  operation: WorkOperation;
  onAllowance: () => void;
}) {
  const { budget, usage } = item;
  const available = budget.maxModelRequests - usage.reservedModelRequests;
  const slots = Math.min(
    budget.maxTasks - usage.tasks,
    budget.maxFollowUps - usage.followUps,
    available,
  );
  const defaults = Math.max(1, Math.min(4, slots));
  const agents = members.filter((member) => member.enabled);
  const [agentId, setAgent] = useState(agents.length === 1 ? agents[0].id : '');
  const [repeat, setRepeat] = useState<ScheduleInput['repeat']>('daily');
  const [first, setFirst] = useState(nextHour);
  const [interval, setIntervalMinutes] = useState('15');
  const [runs, setRuns] = useState(String(defaults));
  const [requests, setRequests] = useState(
    String(Math.max(1, Math.min(8, Math.floor(available / defaults)))),
  );
  const [preview, setPreview] = useState<{
    revision: number;
    agentRevision: number;
    input: ScheduleInput;
    grant: SchedulePreview;
  } | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const total = Number(runs) * Number(requests);
  const exceeded = total > available || Number(runs) > slots;
  const blocked = workStartBlock(members, availability);
  const disabled = checking || operation.blocked;
  const selected = agents.find((agent) => agent.id === agentId);

  async function check() {
    if (disabled || exceeded || !selected || !contextReady || blocked) return;
    setError('');
    setChecking(true);
    try {
      const resumeAt = utcDateTime(first);
      if (localDateTime(resumeAt) !== first.slice(0, 16))
        throw new Error('Choose a time that exists in this time zone.');
      const input: ScheduleInput = {
        agentId,
        repeat,
        timeZone: zone,
        resumeAt,
        runs: Number(runs),
        requestsPerRun: Number(requests),
        intervalMinutes: repeat === 'interval' ? Number(interval) : undefined,
      };
      const grant = await workItemsApi.previewSchedule(item, input);
      setPreview({
        revision: item.revision,
        agentRevision: selected.revision,
        input,
        grant,
      });
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : 'Could not preview the schedule.',
      );
    } finally {
      setChecking(false);
    }
  }

  if (preview) {
    // Keep the visible scope and its receipt together. A background refresh
    // must never replace an authorization the owner is about to accept.
    const { revision, input, grant } = preview;
    const stale =
      revision !== item.revision ||
      selected?.revision !== preview.agentRevision;
    const plan = { ...input, ...grant };
    const criteria = item.completionCriteria.trim();
    return (
      <section aria-label="Review AI schedule" className="work-item-form">
        <h3 className="work-section-title">Run without asking each time?</h3>
        {goalTitle(item.goal) !== item.goal.trim() && (
          <div className="work-schedule-copy">
            <strong>Goal for each run</strong>
            <p className="work-schedule-goal">{item.goal}</p>
          </div>
        )}
        {criteria && criteria !== item.goal.trim() && (
          <div className="work-schedule-copy">
            <strong>Completion test for each run</strong>
            <p className="work-schedule-goal">{criteria}</p>
          </div>
        )}
        <ScheduleDates plan={plan} />
        <div className="work-schedule-copy">
          <ScheduleSummary plan={plan} />
          <p>
            Each run starts fresh with the latest Room files. Camp saves results
            automatically. The final successful run completes this Work. No
            external delivery.
          </p>
          <p>
            Runs never overlap within this schedule. Camp skips dates while
            paused or busy. After Server downtime, only the latest start within
            an hour can be queued. A queued run waits for its Runner until
            expiry.
            {plan.access === 'write' &&
              ' Scheduled writers sharing the same files take turns.'}
          </p>
        </div>
        {stale && (
          <p className="app-error" role="alert">
            This Work or Agent changed. Edit and preview the schedule again.
          </p>
        )}
        <div className="app-actions">
          <Button
            primary
            disabled={disabled || stale || !contextReady}
            onClick={() =>
              void operation.act(item.id, 'schedule', {
                revision,
                schedule: { ...input, grant: grant.grant },
              })
            }
          >
            Authorize schedule
          </Button>
          <Button disabled={disabled} onClick={() => setPreview(null)}>
            Edit schedule
          </Button>
        </div>
      </section>
    );
  }

  return (
    <form
      className="work-item-form"
      aria-label="Schedule AI"
      onSubmit={(event) => {
        event.preventDefault();
        void check();
      }}
    >
      <h3 className="work-section-title">Schedule AI</h3>
      <fieldset disabled={disabled} onChange={() => setError('')}>
        <div className="work-schedule-fields">
          <Select
            label="Agent"
            required
            value={agentId}
            onChange={(event) => setAgent(event.target.value)}
          >
            <option value="">Choose an Agent</option>
            {agentId && !selected && (
              <option value={agentId}>Agent unavailable</option>
            )}
            {agents.map((agent) => (
              <option key={agent.id} value={agent.id}>
                {agent.name}
              </option>
            ))}
          </Select>
          <label>
            First run
            <input
              className="p9-field"
              type="datetime-local"
              required
              step={1}
              value={first}
              onChange={(event) => setFirst(event.target.value)}
            />
          </label>
          <Select
            label="Repeat"
            value={repeat}
            onChange={(event) =>
              setRepeat(event.target.value as ScheduleInput['repeat'])
            }
          >
            <option value="daily">Daily</option>
            <option value="weekly">Weekly</option>
            <option value="hourly">Hourly</option>
            <option value="interval">Every few minutes</option>
          </Select>
          {repeat === 'interval' && (
            <label>
              Every (minutes)
              <input
                className="p9-field"
                type="number"
                min={1}
                max={59}
                required
                value={interval}
                onChange={(event) => setIntervalMinutes(event.target.value)}
              />
            </label>
          )}
          <label>
            Runs
            <input
              className="p9-field"
              type="number"
              min={1}
              max={100}
              required
              value={runs}
              onChange={(event) => setRuns(event.target.value)}
            />
          </label>
          <label>
            Model requests per run
            <input
              className="p9-field"
              type="number"
              min={1}
              max={96}
              required
              value={requests}
              onChange={(event) => setRequests(event.target.value)}
            />
          </label>
        </div>
      </fieldset>
      <div className="work-schedule-copy">
        <p className={exceeded ? 'app-error' : undefined} role="status">
          {scheduleCount(total, 'model request')} planned · {available}{' '}
          available · Up to {scheduleCount(slots, 'run')}
        </p>
        <p className="app-actions">
          Expires {scheduleDate(item.expiresAt, zone)} · {zone}{' '}
          <Button
            type="button"
            variant="text"
            disabled={disabled}
            onClick={onAllowance}
          >
            Review allowance…
          </Button>
        </p>
      </div>
      {contextReady && blocked && (
        <WorkSetupNotice roomId={item.roomId} blocked={blocked} />
      )}
      {error && (
        <p className="app-error" role="alert">
          {error}
        </p>
      )}
      <div className="app-actions">
        <Button
          primary
          type="submit"
          disabled={
            disabled || !contextReady || !!blocked || exceeded || !selected
          }
        >
          {checking ? 'Checking…' : 'Preview schedule'}
        </Button>
      </div>
    </form>
  );
}
