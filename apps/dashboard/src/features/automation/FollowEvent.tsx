import { useState } from 'react';
import { Button, Select } from '@cofy-x/camp-platinum';
import { useAccount } from '../../team/AuthContext';
import { useRead } from '../../shared/reads/useRead';
import {
  clearSessionReceipt,
  readSessionReceipt,
  receiptKey,
  writeSessionReceipt,
} from '../../shared/sessionReceipt';
import type { WorkListPage } from '../workitems/api';
import type { SourceEvent } from '../source-events/api';
import { automationApi, type Subscription } from './api';
import { useAutomationOperation } from './useAutomationOperation';

export function FollowEvent({ event }: { event: SourceEvent }) {
  const { user } = useAccount();
  const targetKey = receiptKey(user.id, 'automation-follow-target', event.id);
  const [target, setTarget] = useState(
    () =>
      readSessionReceipt(
        targetKey,
        (value): value is string => typeof value === 'string',
      ) ?? '',
  );
  const [open, setOpen] = useState(Boolean(target));
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const [pages, setPages] = useState<string[]>([]);
  const query = new URLSearchParams({
    view: 'followable',
    scope: 'team',
    roomId: event.roomId,
    cursor: pages.at(-1) ?? '',
  });
  const workRead = useRead<WorkListPage>(`/work-items?${query}`, {
    enabled: open,
  });
  const items = workRead.data?.items;
  const next = workRead.data?.nextCursor;
  const selected = items?.find((item) => item.activeTaskId === target);
  const operation = useAutomationOperation(`follow:${event.id}`, (receipt) => {
    const session = receipt.subscription?.taskId ?? target;
    setSaved(
      items?.find((item) => item.activeTaskId === session)?.goal ??
        'the current session',
    );
    clearSessionReceipt(targetKey);
    setTarget('');
    setOpen(false);
  });
  const subscriptionRead = useRead<{ subscriptions: Subscription[] }>(
    target ? `/tasks/${encodeURIComponent(target)}/subscriptions` : null,
    { enabled: open },
  );
  const current = subscriptionRead.data?.subscriptions.find(
    (subscription) =>
      subscription.sourceId === event.sourceId &&
      subscription.threadKey === event.threadKey,
  );
  const readError = workRead.error || subscriptionRead.error;

  function select(id: string, history = pages) {
    try {
      if (id) writeSessionReceipt(targetKey, id);
      else clearSessionReceipt(targetKey);
      setPages(history);
      setTarget(id);
      setSaved('');
      setError('');
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : 'Could not retain this selection.',
      );
    }
  }

  return (
    <div className="automation-follow">
      {!open ? (
        <Button onClick={() => setOpen(true)}>Follow in active work…</Button>
      ) : (
        <>
          <p>
            Adds context to this session only. No new work or extra allowance.
          </p>
          {(error || readError) && (
            <p className="app-error" role="alert">
              {error || readError}{' '}
              <Button
                onClick={() => {
                  void workRead.refresh();
                  void subscriptionRead.refresh();
                }}
              >
                Retry work list
              </Button>
            </p>
          )}
          {!items && !readError && <p role="status">Loading active work…</p>}
          {items && (
            <>
              {!items.length && !pages.length && (
                <p>You have no active work here.</p>
              )}
              <Select
                label="Active work"
                value={selected ? target : ''}
                disabled={operation.blocked}
                onChange={(event) => select(event.target.value)}
              >
                <option value="">Choose active work</option>
                {items.map((item) => (
                  <option value={item.activeTaskId} key={item.id}>
                    {item.goal}
                  </option>
                ))}
              </Select>
              {(next || pages.length > 0) && (
                <div className="app-actions">
                  <Button
                    disabled={operation.blocked || !pages.length}
                    onClick={() => select('', pages.slice(0, -1))}
                  >
                    Previous
                  </Button>
                  <Button
                    disabled={operation.blocked || !next}
                    onClick={() => next && select('', [...pages, next])}
                  >
                    Next
                  </Button>
                </div>
              )}
              {current?.enabled && <p>Already following this conversation.</p>}
              <div className="app-actions">
                <Button
                  disabled={
                    operation.blocked ||
                    !subscriptionRead.data ||
                    !selected ||
                    Boolean(error || readError) ||
                    Boolean(current?.enabled)
                  }
                  onClick={() =>
                    void operation.run(async (requestId) => {
                      const receipt = await automationApi.saveSubscription(
                        target,
                        {
                          requestId,
                          revision: current?.revision ?? 0,
                          sourceId: event.sourceId,
                          threadKey: event.threadKey,
                          enabled: true,
                        },
                      );
                      return receipt;
                    })
                  }
                >
                  Follow Conversation
                </Button>
                <Button
                  disabled={operation.blocked}
                  onClick={() => setOpen(false)}
                >
                  Cancel
                </Button>
              </div>
            </>
          )}
        </>
      )}
      {saved && <p role="status">Conversation followed in {saved}.</p>}
      {operation.feedback}
    </div>
  );
}
