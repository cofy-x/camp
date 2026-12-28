import { useState } from 'react';
import { Button, type DesktopAPI, type MenuItem } from '@cofy-x/camp-platinum';
import { errorMessage } from '../../shared/api/http';
import { isRunnerResultStatus } from '../../shared/api/runnerResult';
import { isActiveRun, runStatusLabel } from '../../shared/api/runStatus';
import {
  formatMessageTime,
  formatMessageTimestamp,
} from '../../shared/content/formatTime';
import { useTeam } from '../../team/TeamContext';
import { IdentityAvatar } from '../identity/IdentityAvatar';
import type { Resource } from '../library/resource';
import { AgentResult } from './AgentResult';
import type { Agent, Message, Reference, Room, RunTimeline } from './api';
import { workspaceApi } from './api';
import { References } from './References';
import { SystemMessage } from './SystemMessage';
import type { ConversationTask } from './useWorkspace';
import { WorkActivity } from './WorkActivity';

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

export interface TimelineLookup {
  runs: Map<string, RunTimeline>;
  agents: Map<string, Agent>;
  tasks: Map<string, ConversationTask>;
  people: Map<string, { id: string; avatar: string }>;
  pending: Map<string, RunTimeline[]>;
  threads: Map<string, RunTimeline>;
}

export function TimelineMessage({
  desktop,
  room,
  threadId,
  message,
  lookup,
  resources,
  sourceId,
  onThread,
  onInspect,
  onReview,
  onChange,
  onAsk,
  onFollowUp,
  onRemember,
  onSource,
  onReference,
}: {
  desktop: DesktopAPI;
  room: Room;
  threadId: string;
  message: Message;
  lookup: TimelineLookup;
  resources: Resource[];
  sourceId: string;
  onThread: (id: string) => void;
  onInspect: (id: string) => void;
  onReview: (id: string) => void;
  onChange: () => void;
  onAsk: (message: Message, run?: RunTimeline) => void;
  onFollowUp: (message: Message) => void;
  onRemember: (message: Message) => void;
  onSource: (messageId: string) => void;
  onReference: (reference: Reference) => void;
}) {
  const team = useTeam();
  const run =
    message.authorKind === 'agent' ? lookup.runs.get(message.runId) : undefined;
  const agent = run?.agentSnapshot ?? lookup.agents.get(message.agentId);
  const currentAgent = lookup.agents.get(message.agentId);
  const relatedTask = lookup.tasks.get(message.taskId || run?.taskId || '');
  const linkedTask =
    relatedTask?.roomId === message.roomId ? relatedTask : undefined;
  const linkedItemId = message.workOrigin?.workItemId || linkedTask?.workItemId;
  const workOrigin = Boolean(
    message.workOrigin?.workItemId ||
    (linkedTask?.workItemId && linkedTask.originMessageId === message.id),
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
            workItemId: linkedItemId || lookup.tasks.get(id)?.workItemId,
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
      data-message-id={message.id}
      aria-label={message.authorKind === 'agent' ? `${author} (Agent)` : author}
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
            {formatMessageTime(message.createdAt)}
          </time>
          {run && (
            <span className={`workspace-result-status state-${run.status}`}>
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
}
