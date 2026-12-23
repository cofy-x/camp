import { useEffect, useState } from 'react';
import {
  Button,
  PixelIcon,
  StatusBar,
  type AppWindowProps,
} from '@cofy-x/camp-platinum';
import { isActiveRun } from '../../shared/api/runStatus';
import { useTeam } from '../../team/TeamContext';
import { useAccount } from '../../team/AuthContext';
import { useTasks } from '../collaboration/useTasks';
import { TaskAttention } from '../collaboration/TaskList';
import type { Room } from './api';
import { useWorkspaceNavigation } from './useWorkspaceNavigation';
import { RoomContent } from './RoomContent';
import { RoomPane, useRoomOverlays } from './RoomPane';
import { RoomNameFeedback, useRoomNames } from './RoomNames';
import { RoomSidebar, RoomToolbar } from './RoomNavigation';

export function Workspace({ window, desktop }: AppWindowProps) {
  const team = useTeam();
  const { user } = useAccount();
  const [visible, setVisible] = useState(
    () => document.visibilityState === 'visible',
  );
  useEffect(() => {
    const update = () => setVisible(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', update);
    return () => document.removeEventListener('visibilitychange', update);
  }, []);

  const focused =
    visible && desktop.activeWindowId === window.id && !window.shaded;
  const navigation = useWorkspaceNavigation(desktop);
  const {
    workspace,
    view,
    navigate,
    showRoom,
    openWork,
    actionError,
    setActionError,
  } = navigation;
  const { panel, inspect, taskId, setPanel, setTaskId, setReviewId } = view;
  const { room, roomId, threadId, runs } = workspace;
  const roomOverlays = useRoomOverlays(
    desktop,
    workspace.roomsDenied ? null : (room?.id ?? ''),
  );
  const collaborations = useTasks(
    roomId,
    workspace.roomReadsEnabled && panel === 'tasks' && !taskId && !inspect,
  );
  const attention = useTasks(
    roomId,
    workspace.roomReadsEnabled && panel === 'chat' && !inspect,
    true,
  );

  const names = useRoomNames(
    navigation,
    desktop,
    window.id,
    roomOverlays.signal,
  );
  const { roomNameBlocked, newRoom, renameRoom } = names;
  const location = inspect
    ? 'Work details'
    : {
        chat: '',
        agents: 'Room Agents',
        reviews: 'File reviews',
        tasks: taskId ? 'Work session' : 'Execution history',
        'start-task': 'Start collaboration',
        automation: 'Sources & activity',
        memory: 'Team notes',
      }[panel];
  useEffect(() => {
    desktop.setTitle(
      window.id,
      room
        ? [location, room.name, 'Workspace'].filter(Boolean).join(' — ')
        : 'Workspace',
    );
  }, [desktop, window.id, room, location]);
  useEffect(() => {
    if (
      focused &&
      room &&
      !threadId &&
      panel === 'chat' &&
      workspace.conversationComplete
    )
      team.readRoom(
        room.id,
        Math.min(room.lastMessageSeq, workspace.conversationReadSeq),
      );
  }, [
    focused,
    room,
    threadId,
    panel,
    workspace.conversationComplete,
    workspace.conversationReadSeq,
    team,
  ]);

  function unread(item: Room) {
    return (
      item.lastMessageSeq > (team.reads[item.id] ?? 0) &&
      !(item.id === roomId && focused && !threadId)
    );
  }

  function openRoomActions(button: HTMLButtonElement) {
    navigation.invalidate();
    const rect = button.getBoundingClientRect();
    roomOverlays.desktop.contextMenu(
      [
        {
          label: 'Sources & rules…',
          disabled: !room,
          action: () => navigation.openManagement('settings'),
        },
        {
          label: 'Activity…',
          disabled: !room,
          action: () => navigation.openManagement('activity'),
        },
        {
          label: 'Team notes…',
          disabled: !room,
          action: () => navigation.rememberMessage(),
        },
        {
          label: 'Agents…',
          disabled: !room,
          action: () => void navigate(() => setPanel('agents')),
        },
        {
          label: 'File reviews…',
          disabled: !room,
          action: () =>
            void navigate(() => {
              setPanel('reviews');
              setReviewId('');
            }),
        },
        {
          label: 'Execution history…',
          disabled: !room,
          action: () =>
            void navigate(() => {
              setPanel('tasks');
              setTaskId('');
            }),
        },
        {
          label: 'Rename Room…',
          disabled: !room || roomNameBlocked,
          action: renameRoom,
        },
        { label: 'New Room…', disabled: roomNameBlocked, action: newRoom },
        { label: 'Refresh', action: workspace.refresh },
      ],
      { x: rect.left, y: rect.bottom },
    );
  }

  const active = runs.filter(isActiveRun);
  const attentionTasks = attention.tasks.filter((task) =>
    ['waiting_for_person', 'needs_attention', 'interrupted'].includes(
      task.status,
    ),
  );
  return (
    <div className="workspace-app">
      <div className="workspace-body">
        <RoomSidebar
          workspace={workspace}
          unread={unread}
          showRoom={showRoom}
          newRoom={newRoom}
          roomNameBlocked={roomNameBlocked}
        />
        <main className="workspace-main">
          <RoomToolbar
            workspace={workspace}
            unread={unread}
            showRoom={showRoom}
            active={active}
            discussion={panel === 'chat' && !inspect}
            onDiscussion={() => void navigate(() => setPanel('chat'))}
            onWork={() => openWork()}
            openRoomActions={openRoomActions}
          />
          {room && panel === 'chat' && !inspect && (
            <TaskAttention
              tasks={attentionTasks}
              hasMore={attention.hasOlder}
              onOpen={(id) => {
                const itemId = attention.tasks.find(
                  (task) => task.id === id,
                )?.workItemId;
                if (itemId) openWork(itemId);
                else
                  void navigate(() => {
                    setTaskId(id);
                    setPanel('tasks');
                  });
              }}
              onAll={() => {
                if (attentionTasks.every((task) => task.workItemId)) openWork();
                else
                  void navigate(() => {
                    setTaskId('');
                    setPanel('tasks');
                  });
              }}
            />
          )}
          {workspace.error && (
            <div role="alert" className="app-error workspace-feedback">
              {workspace.error}
              <Button onClick={workspace.refresh}>Retry</Button>
            </div>
          )}
          {actionError && (
            <div role="alert" className="app-error workspace-feedback">
              {actionError}
              <Button onClick={() => setActionError('')}>Dismiss</Button>
            </div>
          )}

          <RoomNameFeedback navigation={navigation} names={names} />
          {panel === 'chat' &&
            !inspect &&
            workspace.status &&
            !workspace.status.available && (
              <div className="workspace-unavailable" role="status">
                <span>Agent work unavailable</span>
                {user.role === 'admin' && (
                  <Button
                    onClick={() =>
                      void team.navigate({
                        app: 'settings',
                        section: 'readiness',
                      })
                    }
                  >
                    Set up…
                  </Button>
                )}
              </div>
            )}
          <RoomPane
            key={roomId}
            room={room}
            denied={workspace.roomsDenied}
            desktop={roomOverlays.desktop}
          >
            {(room, desktop) => (
              <RoomContent
                room={room}
                desktop={desktop}
                navigation={navigation}
                collaborations={collaborations}
                signal={roomOverlays.signal}
              />
            )}
          </RoomPane>
          {!room && !workspace.roomsDenied && (
            <div className="workspace-empty">
              <PixelIcon name="room" size={40} />
              <p>
                {workspace.loading
                  ? 'Opening your workspace…'
                  : 'No rooms are available.'}
              </p>
              {!workspace.loading && (
                <Button disabled={roomNameBlocked} onClick={newRoom}>
                  New Room…
                </Button>
              )}
            </div>
          )}
        </main>
      </div>
      <StatusBar>
        <span>
          {workspace.connection === 'connected'
            ? 'Live'
            : workspace.connection === 'offline'
              ? 'Reconnecting…'
              : 'Connecting…'}
        </span>
        <span>
          {room && active.length
            ? `${active.length} active ${active.length === 1 ? 'request' : 'requests'}`
            : (workspace.resource?.name ?? 'Camp Workspace')}
        </span>
      </StatusBar>
    </div>
  );
}
