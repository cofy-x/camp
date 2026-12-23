import { useEffect, useRef, useState } from 'react';
import { Button, PixelIcon, Select } from '@cofy-x/camp-platinum';
import { useRead, useReadStore } from '../../shared/reads/useRead';
import {
  roomActivityPath,
  type ActivityCursor,
  type SourceEventPage,
  type SourceEvent,
} from '../source-events/api';
import { EventRecord } from './EventRecord';

export function EventHistory({
  roomId,
  sourceId,
  sources,
  onSourceChange,
  onOpenInbox,
  onOpenTask,
  onReviewGitHub,
  onTrackEvent,
  onOpenWorkItem,
  active,
}: {
  active: boolean;
  roomId: string;
  sourceId: string;
  sources: { id: string; label: string; enabled: boolean }[];
  onSourceChange: (id: string) => void;
  onOpenInbox: () => void;
  onOpenTask: (id: string) => void;
  onReviewGitHub: (id: string) => void;
  onTrackEvent: (event: SourceEvent) => void;
  onOpenWorkItem: (id: string) => void;
}) {
  const store = useReadStore();
  const [cursor, setCursor] = useState<ActivityCursor>({});
  const [previous, setPrevious] = useState<ActivityCursor[]>([]);
  const [state, setState] = useState<{
    cursor: ActivityCursor;
    page?: SourceEventPage;
    error: string;
  }>({ cursor, error: '' });
  const read = useRead<SourceEventPage>(
    roomActivityPath(roomId, cursor, sourceId),
    { enabled: active },
  );
  const cachedHead = useRef(read.data);
  useEffect(() => {
    // Subscribing can begin revalidation after render and before this effect.
    // Pin the currently accepted snapshot rather than that earlier render.
    const accepted = store.snapshot<SourceEventPage>(
      roomActivityPath(roomId, cursor, sourceId),
    );
    if (accepted.accessDenied) {
      setState({ cursor, error: accepted.error });
      return;
    }
    if (cursor.through === undefined && accepted.error) {
      setState((current) => ({
        cursor,
        page: current.cursor === cursor ? current.page : accepted.data,
        error: accepted.error,
      }));
      return;
    }
    if (accepted.data) {
      // A newly selected filter may reuse its accepted head while checking
      // newer events. Freeze its range only after that check has finished.
      if (
        cursor.through === undefined &&
        accepted.refreshing &&
        accepted.data === cachedHead.current
      )
        return;
      const frozen =
        cursor.through === undefined
          ? { ...cursor, through: accepted.data.through }
          : cursor;
      setState({ cursor: frozen, page: accepted.data, error: accepted.error });
      if (frozen !== cursor) {
        setPrevious([]);
        setCursor(frozen);
      }
    } else if (accepted.error) setState({ cursor, error: accepted.error });
  }, [cursor, read.data, read.error, read.refreshing, roomId, sourceId, store]);

  function refreshEvents() {
    const head: ActivityCursor = {};
    const path = roomActivityPath(roomId, head, sourceId);
    cachedHead.current = store.peek<SourceEventPage>(path)?.data;
    void store.refresh(path);
    setCursor(head);
    // Keep the displayed range through transient failure while retry follows
    // the latest cursor. The scoped read owns cancellation and access denial.
    setState((current) => ({ ...current, cursor: head }));
  }

  const page =
    !read.accessDenied && state.cursor === cursor ? state.page : undefined;
  const error = state.cursor === cursor ? state.error : '';
  return (
    <section aria-label="Automation events" className="automation-events">
      <div className="automation-view-controls">
        <Select
          aria-label="Activity source"
          value={sourceId}
          onChange={(event) => onSourceChange(event.target.value)}
        >
          <option value="">All sources</option>
          <option value="room">Room discussion</option>
          <option value="task">Collaboration actions</option>
          <option value="timer">Follow-up timers</option>
          <option value="workitem">Work item events</option>
          <option value="action">Action receipts</option>
          {sources.map((source) => (
            <option value={source.id} key={source.id}>
              {source.label}
              {!source.enabled ? ' (disabled)' : ''}
            </option>
          ))}
        </Select>
        <div className="app-actions">
          <Button onClick={refreshEvents}>Refresh Events</Button>
          <Button onClick={onOpenInbox}>GitHub inbox</Button>
        </div>
      </div>
      {error && (
        <p role="alert" className="app-error">
          {error}{' '}
          <Button onClick={() => void read.refresh()}>Retry Events</Button>
        </p>
      )}
      {!page && !error && <p role="status">Loading events…</p>}
      {page && (
        <>
          {!page.items.length && (
            <div className="camp-empty">
              <PixelIcon name="document" size={32} />
              <p>No activity yet.</p>
            </div>
          )}
          <ol className="automation-event-list">
            {page.items.map((event) => (
              <EventRecord
                key={event.id}
                event={event}
                onOpenTask={onOpenTask}
                onReviewGitHub={onReviewGitHub}
                onTrackEvent={onTrackEvent}
                onOpenWorkItem={onOpenWorkItem}
              />
            ))}
          </ol>
        </>
      )}
      {!read.accessDenied && (previous.length > 0 || page?.hasMore) && (
        <div className="app-actions">
          {previous.length > 0 && (
            <Button
              onClick={() => {
                setCursor(previous.at(-1)!);
                setPrevious(previous.slice(0, -1));
              }}
            >
              Newer Events
            </Button>
          )}
          {page?.hasMore && (
            <Button
              onClick={() => {
                setPrevious([
                  ...previous,
                  { ...cursor, through: page.through },
                ]);
                setCursor({
                  before: page.nextBefore!,
                  through: page.through,
                });
              }}
            >
              Older Events
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
