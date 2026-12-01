import { useState } from 'react';
import { Button } from '@cofy-x/camp-platinum';
import { RecordTime, recordLabel } from '../../shared/content/record';
import '../../shared/content/reading.css';
import { useSourceEvent } from './api';
import { sourceEventLabels } from './event-labels';
import './evidence.css';

const recordSources: Record<string, string> = {
  ...sourceEventLabels,
  'room.message': 'Room message',
  'task.result': 'Execution result',
  'workitem.answer': 'Work answer',
  'workitem.confirmation': 'Completion confirmation',
  'workitem.completion_settings': 'Completion settings changed',
  'workitem.deadline': 'Authorization expired',
  'workitem.evidence': 'Context added',
  'timer.fired': 'Reminder event',
};

export function EvidenceRecord({
  id,
  kind = '',
  linkedAt,
  active = true,
}: {
  id: string;
  kind?: string;
  linkedAt?: string;
  active?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const original = useSourceEvent(id, active && open);
  const event = original.data?.event;
  const actor = event?.actorLogin || event?.actorId;
  return (
    <details
      className="p9-disclosure work-record-source"
      onToggle={(input) => setOpen(input.currentTarget.open)}
    >
      <summary>
        <span className="work-record-heading">
          <span>{recordLabel(kind, recordSources) || 'Source event'}</span>
          {linkedAt && (
            <span className="work-record-meta">
              <RecordTime value={linkedAt} prefix="Added" />
            </span>
          )}
        </span>
      </summary>
      <div className="app-reading-content">
        {original.error && (
          <p className="app-error" role="alert">
            {original.error}{' '}
            <Button onClick={() => void original.refresh()}>
              Retry Original
            </Button>
          </p>
        )}
        {open && !event && !original.error && (
          <p role="status">Loading original…</p>
        )}
        {event && (
          <>
            <p className="work-record-meta">
              {actor && (
                <span>
                  {actor}
                  {event.occurredAt && ' ·'}
                </span>
              )}
              <RecordTime value={event.occurredAt} />
            </p>
            <p className="work-record-text">
              {event.content || 'No text recorded.'}
            </p>
          </>
        )}
      </div>
    </details>
  );
}
