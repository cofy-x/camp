import { useState } from 'react';
import { Button, Checkbox } from '@cofy-x/camp-platinum';
import { useRead } from '../../shared/reads/useRead';
import {
  roomActivityPath,
  type ActivityCursor,
  type SourceEvent,
  type SourceEventPage,
} from './api';
import './evidence.css';

function eventTitle(event: SourceEvent) {
  return event.preview || event.content || event.kind;
}

export function EvidenceChooser({
  roomId,
  selected,
  onChange,
  initiallyOpen = false,
}: {
  roomId: string;
  selected: string[];
  onChange: (ids: string[]) => void;
  initiallyOpen?: boolean;
}) {
  const [open, setOpen] = useState(initiallyOpen);
  const [cursor, setCursor] = useState<ActivityCursor>({});
  const [previous, setPrevious] = useState<ActivityCursor[]>([]);
  const read = useRead<SourceEventPage>(roomActivityPath(roomId, cursor), {
    enabled: open,
  });
  const page = read.data;
  return (
    <details
      className="work-item-evidence-picker"
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>
        Evidence{selected.length ? ` (${selected.length} selected)` : ''}
      </summary>
      {read.error && (
        <p className="app-error" role="alert">
          {read.error}{' '}
          <Button onClick={() => void read.refresh()}>Retry Evidence</Button>
        </p>
      )}
      {!page && !read.error && open && <p role="status">Loading evidence…</p>}
      {open && page && (
        <div className="work-item-evidence-options">
          {page.items.map((event) => (
            <Checkbox
              key={event.id}
              checked={selected.includes(event.id)}
              onChange={(input) =>
                onChange(
                  input.target.checked
                    ? [...selected, event.id]
                    : selected.filter((id) => id !== event.id),
                )
              }
              label={`${eventTitle(event).slice(0, 240)} · ${event.actorLogin || event.actorId}`}
            />
          ))}
          {!page.items.length && <p>No events in this range.</p>}
        </div>
      )}
      {open && !read.accessDenied && (
        <div className="app-actions">
          <Button
            onClick={() => {
              if (previous.length) {
                setPrevious([]);
                setCursor({});
              } else void read.refresh();
            }}
          >
            Refresh Evidence
          </Button>
          {previous.length > 0 && (
            <Button
              onClick={() => {
                setCursor(previous.at(-1)!);
                setPrevious(previous.slice(0, -1));
              }}
            >
              Newer Evidence
            </Button>
          )}
          {page?.hasMore && (
            <Button
              onClick={() => {
                setPrevious([...previous, cursor]);
                setCursor({ before: page.nextBefore!, through: page.through });
              }}
            >
              Older Evidence
            </Button>
          )}
        </div>
      )}
      {selected.length > 0 && (
        <details>
          <summary>Selected event identities</summary>
          {selected.map((id) => (
            <div key={id} className="work-item-evidence-id">
              {id}{' '}
              <Button
                onClick={() =>
                  onChange(selected.filter((eventId) => eventId !== id))
                }
              >
                Remove
              </Button>
            </div>
          ))}
        </details>
      )}
    </details>
  );
}
