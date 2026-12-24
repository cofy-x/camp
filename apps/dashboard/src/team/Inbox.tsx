import { useEffect, useState } from 'react';
import {
  Button,
  PixelIcon,
  Select,
  Tabs,
  type AppWindowProps,
} from '@cofy-x/camp-platinum';
import { useTeam } from './TeamContext';
import type { InboxItem } from './api';
import { InboxActivity } from './InboxActivity';
import { AttentionList } from '../features/attention/AttentionList';
import type { AttentionItem, AttentionPage } from '../features/attention/api';
import { useRead } from '../shared/reads/useRead';
import type { Room } from '../features/workspace/api';

export function Inbox({ desktop }: AppWindowProps) {
  const team = useTeam();
  const [error, setError] = useState('');
  const [view, setView] = useState('needs_me');
  const [roomId, setRoom] = useState('');
  const [pages, setPages] = useState<string[]>([]);
  const cursor = pages.at(-1) ?? '';
  const shared = !roomId && !cursor;
  const query = new URLSearchParams({ limit: '20' });
  if (roomId) query.set('roomId', roomId);
  if (cursor) query.set('cursor', cursor);
  const rooms = useRead<{ rooms: Room[] }>('/rooms');
  const read = useRead<AttentionPage>('/attention?' + query, {
    enabled: !shared && view === 'needs_me',
  });
  const attention = shared ? team.attention : read.data;
  const problem = shared ? team.attentionError : read.error;
  const next = !problem && attention?.items.length ? attention.items[0] : null;
  const unread = team.unreadActivity;
  useEffect(() => {
    if (team.navigation?.app === 'inbox') {
      setView(team.navigation.activity ? 'activity' : 'needs_me');
      setPages([]);
      setRoom('');
    }
  }, [team.navigation]);

  async function openItem(item: InboxItem) {
    setError('');
    try {
      const opened = await team.navigate(
        item.workItemId
          ? {
              app: 'work',
              roomId: item.roomId,
              workItemId: item.workItemId,
              returnTo: 'inbox',
            }
          : {
              roomId: item.roomId,
              messageId: item.messageId,
              runId: item.runId,
              reviewId: item.reviewId,
              taskId: item.taskId,
            },
      );
      if (opened && !item.readAt) await team.readInbox(item.id);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : 'Could not open this activity.',
      );
    }
  }

  function openAttention(item: AttentionItem) {
    const target = item.target;
    void team.navigate(
      target.app === 'work'
        ? { ...target, app: 'work', returnTo: 'inbox' }
        : target,
    );
  }

  return (
    <main className="camp-inbox-panel" aria-label="Inbox">
      <Tabs
        label="Inbox views"
        variant="flat"
        value={view}
        onChange={setView}
        tabs={[
          { id: 'needs_me', label: 'Needs me' },
          {
            id: 'activity',
            label: unread ? `Activity (${unread})` : 'Activity',
          },
        ]}
      >
        {view === 'activity' ? (
          <>
            <InboxActivity onOpen={(item) => void openItem(item)} />
            {error && (
              <p role="alert" className="app-error">
                {error}
              </p>
            )}
          </>
        ) : (
          <>
            <div className="inbox-filters">
              {attention && !problem && (
                <strong>{attention.total} pending</strong>
              )}
              {(roomId || (rooms.data?.rooms.length ?? 0) > 1) && (
                <Select
                  label="Room"
                  value={roomId}
                  onChange={(event) => {
                    setRoom(event.target.value);
                    setPages([]);
                  }}
                >
                  <option value="">All rooms</option>
                  {rooms.data?.rooms.map((room) => (
                    <option value={room.id} key={room.id}>
                      {room.name}
                    </option>
                  ))}
                </Select>
              )}
              {next && (
                <Button
                  title={next.summary || next.title}
                  aria-description={next.summary || next.title}
                  onClick={() => openAttention(next)}
                >
                  Open next
                </Button>
              )}
              <Button
                onClick={() =>
                  void (shared ? team.retryAttention() : read.refresh())
                }
              >
                Refresh
              </Button>
            </div>
            <div key={roomId + cursor} className="camp-inbox-scroll">
              {problem && (
                <p className="app-error" role="alert">
                  {problem}{' '}
                  <Button
                    onClick={() =>
                      void (shared ? team.retryAttention() : read.refresh())
                    }
                  >
                    Retry attention
                  </Button>
                </p>
              )}
              {!attention && !problem && (
                <p role="status">Loading decisions…</p>
              )}
              {attention && (
                <>
                  {!attention.items.length && !problem && (
                    <div className="camp-empty camp-inbox-empty">
                      <PixelIcon name="checklist" size={32} />
                      <strong>
                        {cursor
                          ? 'No more items.'
                          : 'Nothing needs your attention.'}
                      </strong>
                      {!cursor && (
                        <>
                          <span>
                            Questions, reviews and interrupted work appear here.
                          </span>
                          <Button onClick={() => desktop.openApp('work')}>
                            Open Work
                          </Button>
                        </>
                      )}
                    </div>
                  )}
                  <AttentionList
                    items={attention.items}
                    onOpen={openAttention}
                    showRoom={!roomId}
                  />
                </>
              )}
            </div>
            {(pages.length > 0 || attention?.hasMore) && (
              <nav className="camp-inbox-actions" aria-label="Inbox pages">
                <Button
                  disabled={!pages.length}
                  onClick={() => setPages((current) => current.slice(0, -1))}
                >
                  Previous
                </Button>
                <Button
                  disabled={!attention?.hasMore}
                  onClick={() =>
                    attention?.nextCursor &&
                    setPages((current) => [...current, attention.nextCursor])
                  }
                >
                  Next
                </Button>
              </nav>
            )}
          </>
        )}
      </Tabs>
    </main>
  );
}
