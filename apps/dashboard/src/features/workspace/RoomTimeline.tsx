import { isRunnerResultStatus } from '../../shared/api/runnerResult';
import { compareServerTimestamps } from '../../shared/api/timestamp';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Button,
  PixelIcon,
  type DesktopAPI,
  type MenuItem,
} from '@cofy-x/camp-platinum';
import { useTeam } from '../../team/TeamContext';
import { IdentityAvatar } from '../identity/IdentityAvatar';
import type { Resource } from '../library/resource';
import type { Agent, Message, Reference, Room, RunTimeline } from './api';
import { errorMessage } from '../../shared/api/http';
import {
  formatMessageTime,
  formatMessageTimestamp,
} from '../../shared/content/formatTime';
import { isActiveRun, runStatusLabel } from '../../shared/api/runStatus';
import { workspaceApi } from './api';
import { AgentResult } from './AgentResult';
import { Composer } from './Composer';
import { References } from './References';
import { WorkActivity } from './WorkActivity';
import { SystemMessage } from './SystemMessage';
import type { ConversationTask, useWorkspace } from './useWorkspace';
import { readStored, writeStored } from '../../shared/tabState';
import { conversationKey } from './conversationState';

export function agentIcon(icon: string) {
  return (
    [
      'agent',
      'computer',
      'document',
      'notes',
      'terminal',
      'checklist',
      'conversation',
      'image',
    ].includes(icon)
      ? icon
      : 'agent'
  ) as
    | 'agent'
    | 'computer'
    | 'document'
    | 'notes'
    | 'terminal'
    | 'checklist'
    | 'conversation'
    | 'image';
}

export function timeLabel(value: string) {
  return formatMessageTime(value);
}

function WorkCard({
  run,
  avatar,
  onInspect,
  onChange,
  showTaskLink = true,
  workItemId,
}: {
  run: RunTimeline;
  avatar?: string;
  onInspect: (id: string) => void;
  onChange: () => void;
  showTaskLink?: boolean;
  workItemId?: string;
}) {
  const team = useTeam();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  async function stop() {
    setPending(true);
    setError('');
    try {
      await workspaceApi.cancel(run.id);
      onChange();
    } catch (error) {
      setError(errorMessage(error, 'Could not cancel this work.'));
    } finally {
      setPending(false);
    }
  }

  return (
    <div
      className={`workspace-work-card state-${run.status}`}
      data-testid="agent-work"
      data-state={run.status}
    >
      <div className="workspace-work-heading">
        <IdentityAvatar
          avatar={avatar ?? run.agentSnapshot.avatar}
          kind="agent"
          size={24}
        />
        <strong>{run.agentSnapshot.name}</strong>
        <span className="workspace-work-status">
          {runStatusLabel(run.status)}
        </span>
        <Button onClick={() => onInspect(run.id)}>
          {isRunnerResultStatus(run.status) ? 'Details' : 'Activity'}
        </Button>
        {run.taskId && showTaskLink && (
          <Button
            onClick={() =>
              void team.navigate({
                app: 'workspace',
                roomId: run.roomId,
                taskId: run.taskId,
                workItemId,
              })
            }
          >
            Open work
          </Button>
        )}
        {isActiveRun(run) && !run.taskId && (
          <Button
            disabled={pending || run.status === 'cancelling'}
            onClick={() => void stop()}
          >
            {pending || run.status === 'cancelling' ? 'Stopping…' : 'Stop'}
          </Button>
        )}
      </div>
      {(run.runnerName || run.runnerId) && (
        <p className="workspace-work-runner">
          Runner: {run.runnerName || run.runnerId}
        </p>
      )}
      <WorkActivity run={run} />
      {run.error && <p className="app-error">{run.error}</p>}
      {error && (
        <p role="alert" className="app-error">
          {error}
        </p>
      )}
    </div>
  );
}

export function RoomTimeline({
  desktop,
  room,
  threadId,
  messages,
  runs,
  tasks,
  history,
  agents,
  members,
  membersReady = true,
  available,
  onThread,
  onInspect,
  onReview,
  onChange,
  resources,
  sourceId,
  sourceRequest,
  onAsk,
  onFollowUp,
  onRemember,
  onSource,
  onReference,
}: {
  desktop: DesktopAPI;
  room: Room;
  threadId: string;
  messages: Message[];
  resources: Resource[];
  sourceId: string;
  sourceRequest: number;
  onAsk: (message: Message, run?: RunTimeline) => void;
  onFollowUp: (message: Message) => void;
  onRemember: (message: Message) => void;
  onSource: (messageId: string) => void;
  onReference: (reference: Reference) => void;
  runs: RunTimeline[];
  tasks: ConversationTask[];
  history: ReturnType<typeof useWorkspace>['history'];
  agents: Agent[];
  members: Agent[];
  membersReady?: boolean;
  available: boolean | undefined;
  onThread: (id: string) => void;
  onInspect: (id: string) => void;
  onReview: (id: string) => void;
  onChange: () => void;
}) {
  const team = useTeam();
  const scroll = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const initialized = useRef(false);
  const focusedSource = useRef(-1);
  const activity = useRef('');
  const lastSequence = useRef(0);
  const knownRuns = useRef(new Map<string, string>());
  const hadNewer = useRef(false);
  const acceptedPosition = useRef('');
  const scrollIntent = useRef(false);
  const scrollFrame = useRef<number | null>(null);
  const [newActivity, setNewActivity] = useState(false);
  useEffect(
    () => () => {
      if (scrollFrame.current !== null)
        window.cancelAnimationFrame(scrollFrame.current);
    },
    [],
  );
  const key = conversationKey(room.id, threadId);
  const lookup = useMemo(() => {
    const replies = new Set(
      messages
        .filter((message) => message.authorKind === 'agent')
        .map((message) => message.runId),
    );
    const pending = new Map<string, RunTimeline[]>();
    const threads = new Map<string, RunTimeline>();
    for (const run of runs) {
      if (run.threadRootId === threadId && !replies.has(run.id)) {
        const list = pending.get(run.originMessageId) ?? [];
        list.push(run);
        pending.set(run.originMessageId, list);
      }
      const old = threads.get(run.threadRootId);
      if (
        !old ||
        (!isActiveRun(old) &&
          (isActiveRun(run) ||
            compareServerTimestamps(run.updatedAt, old.updatedAt) > 0))
      )
        threads.set(run.threadRootId, run);
    }
    return {
      runs: new Map(runs.map((run) => [run.id, run])),
      agents: new Map(agents.map((agent) => [agent.id, agent])),
      tasks: new Map(tasks.map((task) => [task.id, task])),
      people: new Map(team.members.map((person) => [person.id, person])),
      pending,
      threads,
    };
  }, [runs, agents, tasks, team.members, messages, threadId]);

  useLayoutEffect(() => {
    const node = scroll.current;
    if (!node) return;
    const conversationRuns = runs.filter(
      (run) => run.threadRootId === threadId,
    );
    const signature = `${messages.at(-1)?.id ?? ''}:${messages.at(-1)?.updatedAt ?? ''}:${conversationRuns.map((run) => `${run.id}:${run.updatedAt}:${run.status}`).join(',')}`;
    const changed = signature !== activity.current;
    const last = messages.at(-1)?.seq ?? 0;
    const runStates = new Map(
      conversationRuns.map((run) => [run.id, `${run.updatedAt}:${run.status}`]),
    );
    const arrived =
      (lastSequence.current > 0 && last > lastSequence.current) ||
      conversationRuns.some(
        (run) =>
          knownRuns.current.has(run.id) &&
          knownRuns.current.get(run.id) !== runStates.get(run.id),
      ) ||
      (!hadNewer.current && history.hasNewer);
    activity.current = signature;
    lastSequence.current = last;
    knownRuns.current = runStates;
    hadNewer.current = history.hasNewer;
    const moved = acceptedPosition.current !== history.position;
    if (!initialized.current || moved) {
      if (!messages.length && !conversationRuns.length) return;
      const saved = readStored(`window-anchor:${key}`);
      let restored = false;
      if (saved) {
        try {
          const anchor = JSON.parse(saved) as { id: string; offset: number };
          const target = node.querySelector<HTMLElement>(
            `[data-message-id="${CSS.escape(anchor.id)}"]`,
          );
          if (target && Number.isFinite(anchor.offset)) {
            node.scrollTop +=
              target.getBoundingClientRect().top -
              node.getBoundingClientRect().top -
              anchor.offset;
            restored = true;
          }
        } catch {
          /* Ignore an obsolete reading position. */
        }
      }
      if (!restored)
        node.scrollTop =
          moved && initialized.current && history.position.includes('&after=')
            ? 0
            : node.scrollHeight;
      acceptedPosition.current = history.position;
      scrollIntent.current = false;
      follow.current =
        !history.anchored &&
        node.scrollHeight - node.clientHeight - node.scrollTop < 80;
      initialized.current = true;
      setNewActivity(false);
    } else if (follow.current && changed) node.scrollTop = node.scrollHeight;
    else if (arrived) setNewActivity(true);
  }, [
    messages,
    runs,
    threadId,
    key,
    history.position,
    history.anchored,
    history.hasNewer,
  ]);

  useLayoutEffect(() => {
    const node = scroll.current;
    if (!node) return;
    // Follow the latest message as the composer or window changes size.
    // Explicit history navigation keeps its own reading position.
    const observer = new ResizeObserver(() => {
      if (initialized.current && follow.current && !history.anchored)
        node.scrollTop = node.scrollHeight;
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [history.anchored]);

  useLayoutEffect(() => {
    if (!sourceId || focusedSource.current === sourceRequest) return;
    const node = scroll.current?.querySelector<HTMLElement>(
      `[data-message-id="${CSS.escape(sourceId)}"]`,
    );
    if (node) {
      focusedSource.current = sourceRequest;
      node.scrollIntoView({ block: 'center' });
      node.focus({ preventScroll: true });
    }
  }, [sourceId, sourceRequest, messages]);

  function bottom() {
    if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
    follow.current = true;
    setNewActivity(false);
    history.latest();
  }

  return (
    <section
      className="workspace-conversation"
      aria-label={threadId ? 'Thread conversation' : 'Room conversation'}
    >
      {threadId && (
        <div className="workspace-thread-heading">
          <strong>Thread</strong>
          <Button onClick={() => onThread('')}>Back to Room</Button>
        </div>
      )}
      {(history.hasOlder || history.hasNewer || history.anchored) && (
        <nav
          className="workspace-history-pages app-actions"
          aria-label="Message history"
        >
          {history.hasOlder && (
            <Button disabled={history.loading} onClick={history.earlier}>
              Earlier
            </Button>
          )}
          {history.hasNewer && (
            <Button disabled={history.loading} onClick={history.later}>
              Later
            </Button>
          )}
          {history.anchored && <Button onClick={bottom}>Latest</Button>}
          {history.loading && <span role="status">Loading…</span>}
        </nav>
      )}
      <div
        className="workspace-message-scroll"
        ref={scroll}
        onWheel={() => {
          scrollIntent.current = true;
        }}
        onTouchMove={() => {
          scrollIntent.current = true;
        }}
        onPointerDown={(event) => {
          // The scrollbar targets its scroll container. Buttons and previews
          // may move it programmatically without choosing a historical window.
          scrollIntent.current = event.target === event.currentTarget;
        }}
        onKeyDown={(event) => {
          scrollIntent.current =
            !event.defaultPrevented &&
            !(
              event.target instanceof HTMLElement &&
              event.target.closest(
                'input,textarea,select,[contenteditable="true"],[role="textbox"]',
              )
            ) &&
            [
              'PageUp',
              'PageDown',
              'Home',
              'End',
              'ArrowUp',
              'ArrowDown',
            ].includes(event.key);
        }}
        onScroll={() => {
          if (scrollFrame.current !== null) return;
          scrollFrame.current = window.requestAnimationFrame(() => {
            scrollFrame.current = null;
            const node = scroll.current;
            if (!node) return;
            const top = node.getBoundingClientRect().top;
            const anchor = [
              ...node.querySelectorAll<HTMLElement>('[data-message-id]'),
            ].find((item) => item.getBoundingClientRect().bottom > top);
            if (anchor)
              writeStored(
                `window-anchor:${key}`,
                JSON.stringify({
                  id: anchor.dataset.messageId,
                  offset: anchor.getBoundingClientRect().top - top,
                }),
              );
            follow.current =
              node.scrollHeight - node.clientHeight - node.scrollTop < 80;
            if (follow.current) setNewActivity(false);
            else if (scrollIntent.current) history.pin();
          });
        }}
      >
        {!messages.length && !threadId && (
          <div className="workspace-room-welcome">
            <PixelIcon name="conversation" size={32} />
            <h2>Start a discussion</h2>
            <p>
              {membersReady && members.some((member) => member.enabled)
                ? 'Choose an agent or type @ to ask a question here.'
                : 'Write a message below to start the conversation.'}
            </p>
            <p>Everyone in this room can read the replies.</p>
            <Button
              variant="text"
              onClick={() =>
                void team.navigate({
                  app: 'work',
                  roomId: room.id,
                  newWork: true,
                })
              }
            >
              New work…
            </Button>
          </div>
        )}
        {messages.map((message) => {
          const run =
            message.authorKind === 'agent'
              ? lookup.runs.get(message.runId)
              : undefined;
          const agent =
            run?.agentSnapshot ?? lookup.agents.get(message.agentId);
          const currentAgent = lookup.agents.get(message.agentId);
          const relatedTask = lookup.tasks.get(
            message.taskId || run?.taskId || '',
          );
          const linkedTask =
            relatedTask?.roomId === message.roomId ? relatedTask : undefined;
          const linkedItemId =
            message.workOrigin?.workItemId || linkedTask?.workItemId;
          const workOrigin = Boolean(
            message.workOrigin?.workItemId ||
            (linkedTask?.workItemId &&
              linkedTask.originMessageId === message.id),
          );
          const person = lookup.people.get(message.authorUserId);
          const author =
            message.authorKind === 'user'
              ? message.authorName || 'Team member'
              : (agent?.name ?? 'Agent');
          const work = lookup.pending.get(message.id) ?? [];
          const threadWork = lookup.threads.get(message.id);
          const threadLabel = message.replyCount
            ? `${message.replyCount} ${message.replyCount === 1 ? 'reply' : 'replies'}`
            : 'Reply in thread';
          const linked = message.taskId || run?.taskId || message.reviewId;

          function openMessageActions(button: HTMLButtonElement) {
            const actions: MenuItem[] = [
              { label: 'Follow up…', action: () => onFollowUp(message) },
              { label: 'Ask agent…', action: () => onAsk(message, run) },
              { label: 'Remember this…', action: () => onRemember(message) },
            ];
            if (message.reviewId && (message.taskId || run?.taskId))
              actions.push({
                label: 'Open Review',
                action: () => onReview(message.reviewId!),
              });
            if (linked && !threadId && !message.replyCount)
              actions.push({
                label: threadLabel,
                action: () => onThread(message.id),
              });
            const rect = button.getBoundingClientRect();
            desktop.contextMenu(actions, { x: rect.left, y: rect.bottom });
          }

          const workCards = work.map((item) => (
            <WorkCard
              key={item.id}
              run={item}
              avatar={lookup.agents.get(item.agentId)?.avatar}
              onInspect={onInspect}
              onChange={onChange}
              workItemId={lookup.tasks.get(item.taskId ?? '')?.workItemId}
              showTaskLink={
                (!workOrigin && message.authorKind !== 'system') ||
                Boolean(message.reviewId) ||
                message.taskId !== item.taskId
              }
            />
          ));
          if (message.authorKind === 'system' || workOrigin)
            return (
              <SystemMessage
                key={message.id}
                desktop={desktop}
                message={message}
                resources={resources}
                highlighted={sourceId === message.id}
                threadLabel={threadLabel}
                onReview={onReview}
                onTask={(id) =>
                  void team.navigate({
                    app: 'workspace',
                    roomId: room.id,
                    taskId: id,
                    workItemId:
                      linkedItemId || lookup.tasks.get(id)?.workItemId,
                  })
                }
                workOrigin={workOrigin}
                onInspect={onInspect}
                onAsk={() => onAsk(message)}
                onFollowUp={() => onFollowUp(message)}
                onRemember={() => onRemember(message)}
                onThread={!threadId ? () => onThread(message.id) : undefined}
                onSource={onSource}
              >
                {workCards}
              </SystemMessage>
            );
          return (
            <article
              className={`workspace-message author-${message.authorKind} ${sourceId === message.id ? 'is-source' : ''}`}
              key={message.id}
              data-message-id={message.id}
              aria-label={
                message.authorKind === 'agent' ? `${author} (Agent)` : author
              }
              tabIndex={-1}
            >
              <div className="workspace-message-avatar">
                <IdentityAvatar
                  avatar={
                    message.authorKind === 'agent'
                      ? (currentAgent?.avatar ?? agent?.avatar)
                      : person?.avatar
                  }
                  kind={message.authorKind === 'agent' ? 'agent' : 'member'}
                />
              </div>
              <div className="workspace-message-copy">
                <header>
                  <strong>{author}</strong>
                  <time
                    dateTime={message.createdAt}
                    title={formatMessageTimestamp(message.createdAt)}
                  >
                    {timeLabel(message.createdAt)}
                  </time>
                  {run && (
                    <span
                      className={`workspace-result-status state-${run.status}`}
                    >
                      {runStatusLabel(run.status)}
                    </span>
                  )}
                </header>
                {message.authorKind === 'agent' ? (
                  <AgentResult
                    message={message}
                    run={run}
                    onInspect={onInspect}
                    onReference={onReference}
                  />
                ) : (
                  <p className="workspace-message-text">{message.content}</p>
                )}
                <References
                  references={message.references ?? []}
                  resources={resources}
                  onSource={onSource}
                />
                <div className="workspace-message-actions">
                  {message.taskId || run?.taskId ? (
                    <Button
                      onClick={() =>
                        void team.navigate({
                          app: 'workspace',
                          roomId: room.id,
                          taskId: message.taskId || run?.taskId,
                          workItemId: linkedItemId,
                        })
                      }
                    >
                      Open work
                    </Button>
                  ) : message.reviewId ? (
                    <Button onClick={() => onReview(message.reviewId!)}>
                      Open Review
                    </Button>
                  ) : null}
                  {!threadId && (!linked || Boolean(message.replyCount)) && (
                    <button
                      type="button"
                      className="workspace-text-button"
                      onClick={() => onThread(message.id)}
                    >
                      {threadLabel}
                    </button>
                  )}
                  {!threadId && threadWork && (
                    <span
                      className={`workspace-result-status state-${threadWork.status}`}
                    >
                      Thread · {runStatusLabel(threadWork.status)}
                    </span>
                  )}
                  <button
                    type="button"
                    className="workspace-text-button workspace-message-more"
                    aria-label="More message actions"
                    aria-haspopup="menu"
                    onClick={(event) => openMessageActions(event.currentTarget)}
                    onKeyDown={(event) => {
                      if (event.key !== 'ArrowDown') return;
                      event.preventDefault();
                      openMessageActions(event.currentTarget);
                    }}
                  >
                    ⋯
                  </button>
                </div>
                {workCards}
              </div>
            </article>
          );
        })}
      </div>
      {newActivity && (
        <Button className="workspace-new-activity" onClick={bottom}>
          New activity ↓
        </Button>
      )}
      <Composer
        key={key}
        room={room}
        members={members}
        membersReady={membersReady}
        threadId={threadId}
        onSent={() => {
          follow.current = true;
          history.latest();
          onChange();
        }}
        available={available}
        resources={resources}
        onSource={onSource}
      />
    </section>
  );
}
