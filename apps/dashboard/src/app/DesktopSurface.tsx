import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Button,
  PixelIcon,
  type AppWindowProps,
  type IconName,
} from '@cofy-x/camp-platinum';
import { AttentionList } from '../features/attention/AttentionList';
import { runnerStatus } from '../features/runners/presentation';
import { useRunners } from '../features/runners/useRunners';
import { useReadiness } from '../features/settings/useReadiness';
import { useGlobalWorkDraft } from '../features/workitems/GlobalWorkDraft';
import { goalTitle } from '../shared/content/goal-title';
import { CampMark } from '../shared/desktop/CampMark';
import { useRead, useReadVisibility } from '../shared/reads/useRead';
import { useAccount } from '../team/AuthContext';
import { DraftRecovery } from '../team/DraftRecovery';
import { useTeam } from '../team/TeamContext';
import type { DesktopOverview, DesktopResult } from './api';
import './desktop-surface.css';

const phases = {
  paused: 'Paused',
  pausing: 'Pausing',
  queued: 'Queued',
  running: 'Running',
  publishing: 'Publishing',
};
const day = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric' });
const clock = new Intl.DateTimeFormat('en', {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

function stamp(value: string) {
  const date = new Date(value);
  return (
    date.toDateString() === new Date().toDateString() ? clock : day
  ).format(date);
}

function GoalBar() {
  const draft = useGlobalWorkDraft();
  const team = useTeam();
  const open = () =>
    void team.navigate({ app: 'work', newWork: true, returnTo: 'desktop' });
  return (
    <>
      <div className="desk-tools">
        <CampMark size={32} />
        <textarea
          className="p9-field"
          aria-label="What needs to happen?"
          placeholder="What needs to happen?"
          rows={1}
          maxLength={16000}
          value={draft.value?.goal ?? ''}
          disabled={!draft.loaded || !!draft.error}
          onChange={(event) => {
            const goal = event.target.value;
            const rooms =
              draft.value && 'rooms' in draft.value ? draft.value.rooms : {};
            draft.setValue(
              goal || Object.keys(rooms).length ? { goal, rooms } : null,
            );
          }}
          onKeyDown={(event) => {
            if (
              event.key === 'Enter' &&
              !event.shiftKey &&
              !event.nativeEvent.isComposing &&
              event.nativeEvent.keyCode !== 229
            ) {
              event.preventDefault();
              if (!event.repeat) open();
            }
          }}
        />
        <Button onClick={open}>New work…</Button>
      </div>
      {(draft.error || draft.comparison) && (
        <div className="desk-recovery">
          <DraftRecovery draft={draft} preview={(value) => value?.goal ?? ''} />
        </div>
      )}
    </>
  );
}

function FirstSetup() {
  const { user } = useAccount();
  const team = useTeam();
  const { loading, error, runners } = useRunners();
  const active = user.role === 'admin' && !loading && !error && !runners.length;
  const { readiness, error: readinessError } = useReadiness(active);
  if (!active || (!readiness && !readinessError)) return null;
  const modelReady =
    readiness?.components.find((item) => item.id === 'model')?.status ===
    'ready';
  return (
    <div className="desk-setup">
      <span>
        {modelReady
          ? 'Connect a Runner to delegate work. Your goal stays here.'
          : 'Connect a model and a Runner to delegate work. Your goal stays here.'}
      </span>
      <Button
        onClick={() =>
          void team.navigate({ app: 'settings', section: 'readiness' })
        }
      >
        Set up AI…
      </Button>
    </div>
  );
}

function Group({
  heading,
  rows = 0,
  count,
  open,
  action,
  children,
  loading,
  error,
  retry,
  icon,
  empty,
}: {
  icon: IconName;
  empty: string;
  heading: string;
  rows?: number;
  count?: number;
  open: () => void;
  action: string;
  children: ReactNode;
  loading: boolean;
  error: string;
  retry: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const label = (
    <>
      {heading}
      {!error && count !== undefined && <span>{count}</span>}
    </>
  );
  const isEmpty = !loading && !error && !rows;
  return (
    <section
      className="desk-group"
      aria-label={heading}
      data-expanded={expanded}
    >
      <h2>
        {isEmpty ? (
          label
        ) : (
          <button
            type="button"
            aria-label={action}
            title={action}
            onClick={open}
          >
            {label}
          </button>
        )}
      </h2>
      {error ? (
        <div role="alert" className="desk-empty">
          {error} <Button onClick={retry}>Retry</Button>
        </div>
      ) : loading ? (
        <div className="desk-empty" role="status">
          Loading…
        </div>
      ) : isEmpty ? (
        <button
          type="button"
          aria-label={action}
          className="desk-row desk-placeholder"
          onClick={open}
        >
          <PixelIcon name={icon} size={24} />
          {empty}
          <span>{action}</span>
        </button>
      ) : (
        children
      )}
      {!error && !loading && rows > 2 && (
        <button
          type="button"
          className="desk-more"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? 'Show fewer' : 'Show ' + (rows - 2) + ' more'}
        </button>
      )}
    </section>
  );
}

function Row({
  icon,
  title,
  context,
  hint,
  state,
  onOpen,
}: {
  icon: IconName;
  title: string;
  context: string;
  hint: string;
  state?: keyof typeof phases;
  onOpen: () => void;
}) {
  return (
    <li>
      <button type="button" className="desk-row" title={hint} onClick={onOpen}>
        <PixelIcon name={icon} size={state ? 24 : 32} />
        <span className="desk-copy">
          <strong>{title}</strong>
          <small>{context}</small>
        </span>
        {state && (
          <span className="desk-phase" data-state={state}>
            {phases[state]}
          </span>
        )}
      </button>
    </li>
  );
}

function ResultRow({ result }: { result: DesktopResult }) {
  const team = useTeam();
  const { workItemId, roomId, roomName, createdAt, goal } = result;
  if (result.source === 'report')
    return (
      <Row
        icon="notes"
        title={goalTitle(goal)}
        context={'Report · ' + result.summary}
        hint={[roomName, stamp(createdAt), result.summary].join(' · ')}
        onOpen={() =>
          void team.navigate({
            app: 'work',
            workItemId,
            roomId,
            returnTo: 'desktop',
          })
        }
      />
    );
  const { resourceId, commit, path } = result;
  return (
    <Row
      icon="document"
      title={path.split('/').at(-1) || path}
      hint={[path, goalTitle(goal), commit].join(' · ')}
      context={roomName + ' · ' + stamp(createdAt)}
      onOpen={() =>
        void team.navigate({
          app: 'library',
          resourceId,
          commit,
          path,
          contextRoomId: roomId,
          fromWorkId: workItemId,
        })
      }
    />
  );
}

function RunnerStatus() {
  const { user } = useAccount();
  const team = useTeam();
  const { runners, refresh, error, loading } = useRunners();
  const visible = useReadVisibility();
  const active = team.connection === 'connected';
  // Heartbeats can expire without a workspace event.
  useEffect(() => {
    if (!visible || !active || !runners.length) return;
    const timer = window.setInterval(refresh, 30000);
    return () => window.clearInterval(timer);
  }, [visible, active, refresh, runners.length]);
  const only = runners.length === 1 ? runners[0] : undefined;
  const online = runners.filter((r) => runnerStatus(r) === 'Online').length;
  const status = !active
    ? 'Unknown'
    : only
      ? runnerStatus(only)
      : online === runners.length
        ? 'Online'
        : 'Needs attention';
  if (error)
    return (
      <button type="button" title={error} onClick={refresh}>
        Runner unavailable · Retry
      </button>
    );
  if (loading && !runners.length) return <span>Checking Runners…</span>;
  if (!runners.length)
    return (
      <>
        <button
          type="button"
          aria-label="Manage Runners"
          onClick={() =>
            void team.navigate({ app: 'runners', fromDesktop: true })
          }
        >
          No Runner connected
        </button>
        {user.role !== 'admin' && (
          <button
            type="button"
            onClick={() =>
              void team.navigate({
                app: 'runners',
                fromDesktop: true,
                connect: true,
              })
            }
          >
            Connect Runner…
          </button>
        )}
      </>
    );
  return (
    <button
      type="button"
      className="desk-runner"
      data-state={status}
      onClick={() =>
        void team.navigate({
          app: 'runners',
          fromDesktop: true,
          runnerId: only?.id,
        })
      }
    >
      {only ? (
        <>
          <span>{only.name}</span> · {status}
        </>
      ) : active ? (
        online + ' of ' + runners.length + ' Runners online'
      ) : (
        'Runners · Unknown'
      )}
    </button>
  );
}

export function DesktopSurface({ desktop }: AppWindowProps) {
  const main = useRef<HTMLElement>(null);
  const team = useTeam();
  const { data, error, refresh } =
    useRead<DesktopOverview>('/desktop/overview');
  const { attention, attentionError, retryAttention } = team;
  const decisions = attention?.items.slice(0, 6);
  useEffect(() => {
    main.current?.focus({ preventScroll: true });
  }, []);
  const workRead = { loading: !data, error, retry: refresh };
  return (
    <main
      className="camp-desk"
      ref={main}
      tabIndex={-1}
      aria-label="Camp desktop"
    >
      <GoalBar />
      <div className="desk-paper">
        <FirstSetup />
        {team.connection !== 'connected' && (
          <div className="desk-warning" role="status">
            Live updates paused. Showing last known activity.
          </div>
        )}
        <Group
          heading="Needs me"
          icon="notes"
          empty="All caught up"
          rows={decisions?.length}
          count={attention?.total}
          action="Open Inbox"
          open={() => void team.navigate({ app: 'inbox' })}
          loading={!attention}
          error={attentionError}
          retry={retryAttention}
        >
          {decisions && (
            <AttentionList
              items={decisions}
              onOpen={({ target }) =>
                void team.navigate(
                  target.app === 'work'
                    ? { ...target, app: 'work', returnTo: 'desktop' }
                    : target,
                )
              }
            />
          )}
        </Group>
        <Group
          heading="In progress"
          icon="clipboard"
          empty="No work running"
          rows={data?.running.length}
          count={data?.runningCount}
          action="Open Work"
          open={() => void team.navigate({ app: 'work' })}
          {...workRead}
        >
          {data && (
            <ul>
              {data.running.map((item) => (
                <Row
                  key={item.id}
                  icon="agent"
                  title={goalTitle(item.goal)}
                  context={[item.agentName, item.roomName]
                    .filter(Boolean)
                    .join(' · ')}
                  hint={item.goal + ' · ' + stamp(item.updatedAt)}
                  state={item.status}
                  onOpen={() =>
                    void team.navigate({
                      app: 'work',
                      workItemId: item.id,
                      roomId: item.roomId,
                      returnTo: 'desktop',
                    })
                  }
                />
              ))}
            </ul>
          )}
        </Group>
        <Group
          heading="Recent results"
          icon="folder"
          empty="No results yet"
          rows={data?.recentResults.length}
          action="Open Files"
          open={() => desktop.openApp('library')}
          {...workRead}
        >
          {data && (
            <ul className="desk-files">
              {data.recentResults.map((result) => (
                <ResultRow
                  key={
                    result.source === 'report'
                      ? result.workItemId
                      : JSON.stringify([
                          result.resourceId,
                          result.commit,
                          result.path,
                        ])
                  }
                  result={result}
                />
              ))}
            </ul>
          )}
        </Group>
      </div>
      <footer className="desk-status">
        <section aria-label="Runners">
          <RunnerStatus />
        </section>
        {!!team.unreadActivity && (
          <button
            type="button"
            onClick={() => void team.navigate({ app: 'inbox', activity: true })}
          >
            <PixelIcon name="notes" size={16} /> {team.unreadActivity} unread
          </button>
        )}
      </footer>
    </main>
  );
}
