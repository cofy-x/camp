import { useMemo } from 'react';
import { Button, PixelIcon, type DesktopAPI } from '@cofy-x/camp-platinum';
import { compareServerTimestamps } from '../../shared/api/timestamp';
import { isActiveRun } from '../../shared/api/runStatus';
import { useTeam } from '../../team/TeamContext';
import type { Resource } from '../library/resource';
import type { Agent, Message, Reference, Room, RunTimeline } from './api';
import { Composer } from './Composer';
import { conversationKey } from './conversationState';
import { TimelineMessage, type TimelineLookup } from './TimelineMessage';
import { useTimelineScroll } from './useTimelineScroll';
import type { ConversationTask, useWorkspace } from './useWorkspace';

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
  const key = conversationKey(room.id, threadId);
  const { scrollRef, newActivity, bottom, followLatest, scrollProps } =
    useTimelineScroll({
      key,
      messages,
      runs,
      threadId,
      history,
      sourceId,
      sourceRequest,
    });
  const lookup = useMemo<TimelineLookup>(() => {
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
        ref={scrollRef}
        {...scrollProps}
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
        {messages.map((message) => (
          <TimelineMessage
            key={message.id}
            desktop={desktop}
            room={room}
            threadId={threadId}
            message={message}
            lookup={lookup}
            resources={resources}
            sourceId={sourceId}
            onThread={onThread}
            onInspect={onInspect}
            onReview={onReview}
            onChange={onChange}
            onAsk={onAsk}
            onFollowUp={onFollowUp}
            onRemember={onRemember}
            onSource={onSource}
            onReference={onReference}
          />
        ))}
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
          followLatest();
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
