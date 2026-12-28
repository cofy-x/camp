import { Button } from '@cofy-x/camp-platinum';
import { useRead } from '../../shared/reads/useRead';
import type { SourceEventPage } from '../source-events/api';
import { eventStatus } from './EventRecord';
import type { AutomationPolicy } from './api';
import type { PolicySettings } from './policyDraft';

function LastRoomDecision({
  roomId,
  active,
}: {
  roomId: string;
  active: boolean;
}) {
  const read = useRead<SourceEventPage>(
    `/rooms/${encodeURIComponent(roomId)}/automation-events?direction=desc&sourceId=room&decisionsOnly=true&limit=1`,
    { enabled: active },
  );
  if (read.error)
    return (
      <p className="app-error" role="alert">
        {read.error}{' '}
        <Button type="button" onClick={() => void read.refresh()}>
          Retry
        </Button>
      </p>
    );
  if (!read.data) return <p role="status">Checking recent decisions…</p>;
  const item = read.data.items[0];
  return item ? (
    <p>
      <strong>Last request</strong> ·{' '}
      {new Date(item.occurredAt).toLocaleString()} · {eventStatus(item)}
      {item.reason === 'daily_task_limit'
        ? ' · Daily task limit reached'
        : item.reason === 'daily_evaluation_limit'
          ? ' · Daily assessment limit reached'
          : ''}
    </p>
  ) : (
    <p>No Room requests assessed yet.</p>
  );
}

export function RoomRuleBanner({
  roomId,
  roomName,
  active,
  policy,
  hasDraft,
  stock,
  values,
  enabled,
  disabled,
  firstAgentName,
  onUseTemplate,
}: {
  roomId: string;
  roomName: string;
  active: boolean;
  policy?: AutomationPolicy;
  hasDraft: boolean;
  stock: boolean;
  values: PolicySettings;
  enabled: boolean;
  disabled: boolean;
  firstAgentName?: string;
  onUseTemplate: () => void;
}) {
  if (hasDraft && !stock && !policy) return null;
  return (
    <fieldset className="automation-room-rule">
      <legend>Rule for {roomName}</legend>
      {!policy && !hasDraft && (
        <div className="automation-heading">
          <span>Turn a stock count into a restock note.</span>
          <Button type="button" disabled={disabled} onClick={onUseTemplate}>
            Use stock template
          </Button>
        </div>
      )}
      {stock && (
        <>
          <p>
            <strong>Example</strong> · STOCK: badges, target 36, available 13 →{' '}
            {roomName}/restock.md · 23 badges needed
          </p>
          <p>
            {values.dailyTasks} {values.dailyTasks === 1 ? 'task' : 'tasks'}/day
            · {values.dailyEvaluations} assessments/day · No comment delivery
          </p>
          <p>
            First Agent · {firstAgentName ?? 'Choose a writer below'} · Write
            access to Room files required
          </p>
          {!enabled && (
            <p>Off. Select Auto and save to let an Agent update Room files.</p>
          )}
        </>
      )}
      {policy && <LastRoomDecision roomId={roomId} active={active} />}
    </fieldset>
  );
}
