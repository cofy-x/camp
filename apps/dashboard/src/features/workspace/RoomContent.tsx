import { Button, type DesktopAPI } from '@cofy-x/camp-platinum';
import { useTeam } from '../../team/TeamContext';
import { ReviewPanel } from '../reviews/ReviewPanel';
import { ReviewList } from '../reviews/ReviewList';
import { Automation } from '../automation/Automation';
import { RoomMemory } from '../memory/RoomMemory';
import type { Room } from './api';
import { AgentsPanel } from './AgentsPanel';
import { RoomTimeline } from './RoomTimeline';
import { RunInspector } from './RunInspector';
import type { WorkspaceNavigation } from './useWorkspaceNavigation';

export function RoomContent({
  navigation,
  room,
  desktop,
}: {
  navigation: WorkspaceNavigation;
  room: Room;
  desktop: DesktopAPI;
}) {
  const team = useTeam();
  const {
    workspace,
    view,
    navigate,
    move,
    back,
    openWork,
    followMessage,
    rememberMessage,
    openSource,
    askAgent,
    askFromRun,
    addReference,
    sourceId,
    sourceRequest,
    memoryMessage,
    memoryRequest,
    managementView,
    managementSource,
    managementRequest,
  } = navigation;
  const { roomId, threadId, members, agents, runs } = workspace;
  const {
    panel,
    inspect,
    reviewId,
    reviewEntry,
    reviewCommit,
    reviewRevision,
    setPanel,

    setInspect,
    setReviewId,
  } = view;
  if (panel === 'reviews')
    return (
      <>
        <ReviewList
          roomId={room.id}
          active={!reviewId}
          onOpen={(review) => move(() => setReviewId(review.id))}
          onClose={back}
        />
        {reviewId && (
          <ReviewPanel
            key={`${reviewId}:${reviewEntry ?? ''}`}
            id={reviewId}
            minimumRevision={reviewRevision}
            expectedCommit={reviewCommit}
            desktop={desktop}
            onClose={() => void navigate(() => setReviewId(''))}
          />
        )}
      </>
    );
  if (inspect)
    return (
      <RunInspector
        key={inspect}
        id={inspect}
        backLabel="Back to Discussion"
        onClose={() => move(() => setInspect(''))}
        onReference={addReference}
        onSource={(messageId) => void openSource(messageId)}
        onAsk={(run) => void askFromRun(run)}
      />
    );
  if (panel === 'memory')
    return (
      <section
        className="workspace-panel workspace-notes-panel"
        aria-label="Room notes"
      >
        <div className="workspace-panel-heading">
          <Button onClick={() => void navigate(back)}>
            Back to Discussion
          </Button>
        </div>
        <RoomMemory
          key={room.id}
          roomId={room.id}
          initialMessage={memoryMessage}
          initialRequest={memoryRequest}
        />
      </section>
    );
  if (panel === 'automation')
    return (
      <Automation
        key={room.id}
        room={room}
        members={members}
        initialView={managementView}
        initialRequest={managementRequest}
        initialRuleSource={managementSource}
        onTrackEvent={(event) => openWork('', event)}
        onOpenWorkItem={(id) => openWork(id)}
        onOpenTask={(taskId) =>
          void team.navigate({ app: 'workspace', roomId, taskId })
        }
        onClose={() => void navigate(back)}
      />
    );
  if (panel === 'agents')
    return (
      <AgentsPanel
        key={room.id}
        desktop={desktop}
        room={room}
        agents={agents}
        agentsDenied={workspace.agentsDenied}
        members={members}
        onChange={workspace.refresh}
        onClose={back}
      />
    );
  if (!workspace.conversationReady)
    return (
      <div className="workspace-conversation-loading" role="status">
        {workspace.conversationFailed
          ? 'This conversation could not be loaded. Use Retry above.'
          : 'Loading conversation…'}
      </div>
    );
  return (
    <RoomTimeline
      key={`${roomId}:${threadId}`}
      desktop={desktop}
      room={room}
      threadId={threadId}
      messages={workspace.messages}
      runs={runs}
      tasks={workspace.conversationTasks}
      history={workspace.history}
      agents={agents}
      members={members}
      membersReady={workspace.membersReady}
      available={workspace.status?.available}
      resources={workspace.resources}
      sourceId={sourceId}
      sourceRequest={sourceRequest}
      onReview={(id) =>
        void navigate(() => {
          setReviewId(id);
          setPanel('reviews');
        })
      }
      onAsk={(message, run) => void askAgent(message, run)}
      onFollowUp={(message) => void followMessage(message)}
      onRemember={rememberMessage}
      onSource={(messageId) => void openSource(messageId)}
      onThread={(id) => void navigate(() => workspace.selectThread(id))}
      onInspect={(id) => void navigate(() => setInspect(id))}
      onChange={workspace.refresh}
      onReference={addReference}
    />
  );
}
