import { useWorkspaceView } from './useWorkspaceView';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import {
  Button,
  PixelIcon,
  Select,
  StatusBar,
  WindowVisibilityScope,
} from '@cofy-x/camp-platinum';
import type { AppWindowProps, DesktopAPI } from '@cofy-x/camp-platinum';
import type { Message, Reference, Room, Run, RunTimeline } from './api';
import { isActiveRun, runStatusLabel } from '../../shared/api/runStatus';
import { workspaceApi } from './api';
import { AgentsPanel } from './AgentsPanel';
import { RoomTimeline } from './RoomTimeline';
import { IdentityAvatar } from '../identity/IdentityAvatar';
import { RunInspector } from './RunInspector';
import { findRunReply } from './runMessages';
import { writeStored } from '../../shared/tabState';
import { addDraftReferences, conversationKey } from './conversationState';
import { useWorkspace } from './useWorkspace';
import { prepareHandoff } from './prepareHandoff';
import { useTeam } from '../../team/TeamContext';
import { useAccount } from '../../team/AuthContext';
import { flushPrivateDrafts } from '../../team/draftRegistry';
import { ReviewPanel } from '../reviews/ReviewPanel';
import { ReviewList } from '../reviews/ReviewList';
import { useTasks } from '../collaboration/useTasks';
import { TaskAttention, TaskList } from '../collaboration/TaskList';
import { StartCollaboration } from '../collaboration/StartCollaboration';
import { TaskDetail } from '../collaboration/TaskDetail';
import { Automation } from '../automation/Automation';
import type { SourceEvent } from '../source-events/api';
import { RoomMemory } from '../memory/RoomMemory';
import {
  useRoomNameOperation,
  type RoomNameEdit,
} from './useRoomNameOperation';

const unavailableOverlay = AbortSignal.abort();

// The toolbar and mounted pane share the same selected Room lifetime. A
// catalog refresh for the same Room preserves its open menus and dialogs.
function useRoomOverlays(desktop: DesktopAPI, scope: string | null) {
  const [owner, setOwner] = useState<{ scope: string; signal: AbortSignal }>();
  useLayoutEffect(() => {
    if (scope === null) return;
    const controller = new AbortController();
    setOwner({ scope, signal: controller.signal });
    return () => controller.abort();
  }, [scope]);
  const signal = owner?.scope === scope ? owner.signal : unavailableOverlay;
  const scopedDesktop = useMemo<DesktopAPI>(() => {
    const lifetime = (other?: AbortSignal) =>
      other ? AbortSignal.any([signal, other]) : signal;
    return {
      ...desktop,
      contextMenu: (items, point, other) =>
        desktop.contextMenu(items, point, lifetime(other)),
      dialog: (options, other) => desktop.dialog(options, lifetime(other)),
    };
  }, [desktop, signal]);
  return { desktop: scopedDesktop, signal };
}

// Preserve the same Room's private writers and in-flight receipts during a
// catalog denial. Only the current catalog can attach its controls to the DOM.
function RoomPane({
  room,
  denied,
  desktop,
  children,
}: {
  room?: Room;
  denied: boolean;
  desktop: DesktopAPI;
  children: (room: Room, desktop: DesktopAPI) => ReactNode;
}) {
  const [previous, setPrevious] = useState(room);
  if (!denied && previous !== room) setPrevious(room);
  const retained = room ?? (denied ? previous : undefined);
  const [host] = useState(() => {
    const element = document.createElement('div');
    element.style.display = 'contents';
    return element;
  });
  const attach = useCallback(
    (marker: HTMLSpanElement | null) => {
      if (!marker) return;
      marker.after(host);
      return () => host.remove();
    },
    [host],
  );
  return (
    <>
      {room && <span hidden ref={attach} />}
      {retained &&
        createPortal(
          <WindowVisibilityScope visible={Boolean(room)}>
            {children(retained, desktop)}
          </WindowVisibilityScope>,
          host,
        )}
    </>
  );
}

export function Workspace({ window, desktop }: AppWindowProps) {
  const team = useTeam();
  const { user } = useAccount();
  const handledNavigation = useRef(0);
  const navigationRequest = useRef(0);
  useEffect(
    () => () => {
      navigationRequest.current++;
    },
    [],
  );
  const [visible, setVisible] = useState(
    () => document.visibilityState === 'visible',
  );
  useEffect(() => {
    const update = () => setVisible(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', update);
    return () => document.removeEventListener('visibilitychange', update);
  }, []);
  const {
    panel,
    setPanel,
    inspect,
    setInspect,
    taskId,
    setTaskId,
    reviewId,
    reviewEntry,
    reviewRevision,
    reviewCommit,
    setReviewId,
  } = useWorkspaceView();
  const [managementView, setManagementView] = useState<'settings' | 'activity'>(
    'settings',
  );
  const [managementRequest, setManagementRequest] = useState(0);
  const [managementSource, setManagementSource] = useState<string>();
  const [memoryMessage, setMemoryMessage] = useState<Message>();
  const [memoryRequest, setMemoryRequest] = useState(0);
  const [sourceId, setSourceId] = useState('');
  const [sourceRequest, setSourceRequest] = useState(0);
  const [actionError, setActionError] = useState('');
  const roomNameBusy = useRef(false);
  const focused =
    visible && desktop.activeWindowId === window.id && !window.shaded;

  const resetRemovedRoom = useCallback(() => {
    navigationRequest.current++;
    setPanel('chat');
    setMemoryMessage(undefined);
    setManagementSource(undefined);
    setManagementView('settings');
    setSourceId('');
    setActionError('');
  }, [setPanel]);
  const workspace = useWorkspace(resetRemovedRoom);
  useLayoutEffect(() => {
    if (workspace.roomsDenied) navigationRequest.current++;
  }, [workspace.roomsDenied]);
  const roomName = useRoomNameOperation(user.id, workspace.refresh);
  const canCloseRoomName = !roomName.busy && !roomName.edit;
  const { room, rooms, roomId, threadId, members, agents, runs } = workspace;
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
  useEffect(
    () =>
      desktop.beforeClose(
        window.id,
        () => !roomNameBusy.current && canCloseRoomName && flushPrivateDrafts(),
      ),
    [desktop, window.id, canCloseRoomName],
  );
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
  useEffect(() => {
    const intent = team.navigation;
    if (
      workspace.roomsDenied ||
      !intent ||
      handledNavigation.current === intent.revision
    )
      return;
    handledNavigation.current = intent.revision;
    const request = ++navigationRequest.current;
    const teamRequest = team.getNavigationRevision();
    if (intent.app && intent.app !== 'workspace') return;
    workspace.selectConversation(intent.roomId, intent.threadId);
    if (intent.ruleSourceId) {
      setManagementView('settings');
      setManagementSource(intent.ruleSourceId);
      setManagementRequest((value) => value + 1);
      setPanel('automation');
    } else {
      setPanel(intent.taskId ? 'tasks' : intent.reviewId ? 'reviews' : 'chat');
    }
    setTaskId(intent.taskId ?? '');
    setReviewId(
      intent.reviewId ?? '',
      intent.reviewRevision === undefined && intent.reviewCommit === undefined
        ? undefined
        : intent.revision,
      intent.reviewRevision,
      intent.reviewCommit,
    );
    setInspect(intent.taskId ? '' : (intent.runId ?? ''));
    if (intent.handoff) {
      try {
        prepareHandoff(
          intent.roomId,
          intent.handoff.message,
          intent.handoff.run,
        );
      } catch (error) {
        setActionError(
          error instanceof Error
            ? error.message
            : 'Could not prepare the request.',
        );
      }
    } else if (intent.reference) {
      try {
        const key = conversationKey(intent.roomId, intent.threadId);
        if (
          roomId !== intent.roomId ||
          threadId !== (intent.threadId ?? '') ||
          panel !== 'chat' ||
          !workspace.conversationReady
        )
          writeStored(
            `draft-seed:${key}`,
            JSON.stringify({ references: [intent.reference] }),
          );
        addDraftReferences(key, [intent.reference]);
      } catch (error) {
        setActionError(
          error instanceof Error ? error.message : 'Could not add this source.',
        );
      }
    }
    if (
      intent.messageId &&
      !intent.reviewId &&
      !intent.taskId &&
      !intent.threadId
    )
      void workspaceApi
        .message(intent.roomId, intent.messageId)
        .then(async ({ message }) => {
          if (
            navigationRequest.current !== request ||
            teamRequest !== team.getNavigationRevision() ||
            !(await flushPrivateDrafts()) ||
            navigationRequest.current !== request ||
            teamRequest !== team.getNavigationRevision()
          )
            return;
          workspace.selectConversation(
            intent.roomId,
            message.threadRootId,
            message.id,
          );
          setSourceId(message.id);
          setSourceRequest((value) => value + 1);
        })
        .catch((error: unknown) => {
          if (navigationRequest.current !== request) return;
          setActionError(
            error instanceof Error
              ? error.message
              : 'Could not open this message.',
          );
        });
  }, [
    team,
    workspace,
    roomId,
    threadId,
    panel,
    setInspect,
    setPanel,
    setReviewId,
    setTaskId,
  ]);

  async function navigate(change: () => void) {
    team.cancelNavigation();
    const teamRequest = team.getNavigationRevision();
    const request = ++navigationRequest.current;
    const activation = desktop.getActivationRevision();
    const saved = await flushPrivateDrafts();
    if (
      saved &&
      navigationRequest.current === request &&
      teamRequest === team.getNavigationRevision() &&
      activation === desktop.getActivationRevision()
    )
      change();
  }

  function move(change: () => void) {
    team.cancelNavigation();
    navigationRequest.current++;
    change();
  }

  function showRoom(id: string) {
    return navigate(() => {
      workspace.selectRoom(id);
      setPanel('chat');
      setInspect('');
      setActionError('');
      setMemoryMessage(undefined);
    });
  }

  async function editRoomName(
    target?: RoomNameEdit['target'],
    initial = target?.name ?? '',
  ) {
    const signal = target ? roomOverlays.signal : undefined;
    if (
      roomNameBusy.current ||
      signal?.aborted ||
      (target && target.id !== room?.id)
    )
      return;
    const original = target && {
      id: target.id,
      name: target.name,
      updatedAt: target.updatedAt,
    };
    let typed = initial;
    roomNameBusy.current = true;
    try {
      const result = await desktop.dialog(
        {
          title: target ? 'Rename Room' : 'New Room',
          message: target
            ? `Rename ${target.name}.`
            : `Visible to everyone in ${team.name}.`,
          input: {
            label: 'Room name',
            value: initial,
            onChange: (value) => {
              typed = value;
            },
          },
          buttons: [
            { label: 'Cancel', value: 'cancel', cancel: true, default: true },
            {
              label: target ? 'Save' : 'Create Room',
              value: 'save',
              default: true,
            },
          ],
        },
        signal,
      );
      if (signal?.aborted) {
        if (original && typed !== initial)
          roomName.retainRename(original, typed);
        return;
      }
      const name = result?.value.trim();
      if (result?.button !== 'save' || !name) return;
      const navigation = navigationRequest.current;
      const teamNavigation = team.getNavigationRevision();
      const activation = desktop.getActivationRevision();
      const saved = await roomName.submit({
        name,
        target: original,
      });
      if (
        saved &&
        !target &&
        navigation === navigationRequest.current &&
        teamNavigation === team.getNavigationRevision() &&
        activation === desktop.getActivationRevision()
      )
        await showRoom(saved.id).catch(() =>
          setActionError('Room saved. Open it from Rooms.'),
        );
    } finally {
      roomNameBusy.current = false;
    }
  }

  const roomNameBlocked =
    roomName.busy || Boolean(roomName.pending || roomName.edit);

  const canEditRoomName =
    !roomName.edit?.target || room?.id === roomName.edit.target.id;
  const canRetryRoomName =
    !roomName.pending?.target || room?.id === roomName.pending.target.id;

  function newRoom() {
    if (!roomNameBlocked) void editRoomName();
  }

  function renameRoom() {
    if (room && !roomNameBlocked) void editRoomName(room);
  }

  function openRoomActions(button: HTMLButtonElement) {
    navigationRequest.current++;
    const rect = button.getBoundingClientRect();
    roomOverlays.desktop.contextMenu(
      [
        {
          label: 'Sources & rules…',
          disabled: !room,
          action: () =>
            void navigate(() => {
              setManagementView('settings');
              setManagementSource(undefined);
              setManagementRequest((value) => value + 1);
              setPanel('automation');
              setInspect('');
            }),
        },
        {
          label: 'Activity…',
          disabled: !room,
          action: () =>
            void navigate(() => {
              setManagementView('activity');
              setManagementSource(undefined);
              setManagementRequest((value) => value + 1);
              setPanel('automation');
              setInspect('');
            }),
        },
        {
          label: 'Team notes…',
          disabled: !room,
          action: () =>
            void navigate(() => {
              setMemoryMessage(undefined);
              setMemoryRequest((value) => value + 1);
              setPanel('memory');
              setInspect('');
            }),
        },
        {
          label: 'Agents…',
          disabled: !room,
          action: () =>
            void navigate(() => {
              setPanel('agents');
              setInspect('');
            }),
        },
        {
          label: 'File reviews…',
          disabled: !room,
          action: () =>
            void navigate(() => {
              setPanel('reviews');
              setReviewId('');
              setInspect('');
            }),
        },
        {
          label: 'Execution history…',
          disabled: !room,
          action: () =>
            void navigate(() => {
              setPanel('tasks');
              setTaskId('');
              setInspect('');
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

  function back() {
    move(() => {
      setPanel('chat');
      setInspect('');
    });
  }

  function openWork(id = '', event?: SourceEvent) {
    if (!room) return;
    navigationRequest.current++;
    void team.navigate({
      app: 'work',
      roomId: room.id,
      workItemId: id || undefined,
      sourceEvent: event,
    });
  }

  async function followMessage(message: Message) {
    if (!room) return;
    navigationRequest.current++;
    await team.navigate({
      app: 'work',
      roomId: room.id,
      sourceMessage: message,
    });
  }

  function rememberMessage(message: Message) {
    void navigate(() => {
      setMemoryMessage(message);
      setMemoryRequest((value) => value + 1);
      setPanel('memory');
      setInspect('');
    });
  }

  function addReference(reference: Reference) {
    if (!room) return;
    try {
      const key = conversationKey(room.id, threadId);
      writeStored(
        `draft-seed:${key}`,
        JSON.stringify({ references: [reference] }),
      );
      addDraftReferences(key, [reference]);
      setActionError('');
      back();
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : 'Could not add reference.',
      );
    }
  }

  async function askAgent(message: Message, run?: Run | RunTimeline) {
    team.cancelNavigation();
    const teamRequest = team.getNavigationRevision();
    const activation = desktop.getActivationRevision();
    const request = ++navigationRequest.current;
    if (
      !(await flushPrivateDrafts()) ||
      navigationRequest.current !== request ||
      teamRequest !== team.getNavigationRevision() ||
      activation !== desktop.getActivationRevision()
    )
      return;
    if (!room) return;
    try {
      // Handoffs require the complete frozen sources, which Discussion does
      // not download until the user explicitly chooses this action.
      const runId = run?.id || message.runId;
      const fullRun = runId ? (await workspaceApi.run(runId)).run : undefined;
      if (
        navigationRequest.current !== request ||
        teamRequest !== team.getNavigationRevision() ||
        activation !== desktop.getActivationRevision() ||
        !(await flushPrivateDrafts()) ||
        navigationRequest.current !== request ||
        teamRequest !== team.getNavigationRevision() ||
        activation !== desktop.getActivationRevision()
      )
        return;
      prepareHandoff(
        room.id,
        message,
        fullRun,
        agents.find((agent) => agent.id === message.agentId)?.name,
      );
      workspace.selectThread(message.threadRootId);
      setSourceId('');
      setActionError('');
      back();
    } catch (error) {
      if (navigationRequest.current !== request) return;
      setActionError(
        error instanceof Error
          ? error.message
          : 'Could not prepare the request.',
      );
    }
  }

  async function openSource(messageId: string) {
    if (!room) return;
    team.cancelNavigation();
    const teamRequest = team.getNavigationRevision();
    const activation = desktop.getActivationRevision();
    const request = ++navigationRequest.current;
    if (
      !(await flushPrivateDrafts()) ||
      navigationRequest.current !== request ||
      teamRequest !== team.getNavigationRevision() ||
      activation !== desktop.getActivationRevision()
    )
      return;
    const selectedRoom = room.id;
    try {
      const { message } = await workspaceApi.message(selectedRoom, messageId);
      if (
        navigationRequest.current !== request ||
        teamRequest !== team.getNavigationRevision() ||
        activation !== desktop.getActivationRevision() ||
        !(await flushPrivateDrafts()) ||
        navigationRequest.current !== request ||
        teamRequest !== team.getNavigationRevision() ||
        activation !== desktop.getActivationRevision()
      )
        return;
      workspace.selectConversation(roomId, message.threadRootId, message.id);
      setSourceId(message.id);
      setSourceRequest((current) => current + 1);
      setActionError('');
      back();
    } catch (error) {
      if (navigationRequest.current !== request) return;
      setActionError(
        error instanceof Error
          ? error.message
          : 'Could not open the source message.',
      );
    }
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
        <aside className="workspace-sidebar" aria-label="Workspace navigation">
          <div className="workspace-sidebar-heading">
            <strong>Rooms</strong>
            <Button
              aria-label="New Room"
              disabled={roomNameBlocked}
              onClick={newRoom}
            >
              +
            </Button>
          </div>
          <nav aria-label="Rooms">
            {rooms.map((item) => (
              <button
                key={item.id}
                className={`workspace-nav-entry ${roomId === item.id ? 'selected' : ''}`}
                aria-current={roomId === item.id ? 'true' : undefined}
                onClick={() => void showRoom(item.id)}
              >
                <PixelIcon name="room" size={18} />
                <span>{item.name}</span>
                {item.lastMessageSeq > (team.reads[item.id] ?? 0) &&
                  !(item.id === roomId && focused && !threadId) && (
                    <span
                      className="workspace-unread"
                      aria-label="Unread messages"
                    >
                      ●
                    </span>
                  )}
              </button>
            ))}
          </nav>
          <div className="workspace-sidebar-footer">
            <PixelIcon name="conversation" size={24} />
            <span>{team.name}</span>
          </div>
        </aside>
        <main className="workspace-main">
          <div className="app-toolbar workspace-toolbar">
            <div className="workspace-room-heading">
              <Select
                className="workspace-room-picker"
                aria-label="Room"
                value={roomId}
                disabled={!rooms.length}
                onChange={(event) => void showRoom(event.target.value)}
              >
                {!rooms.length && <option value="">No Rooms</option>}
                {rooms.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                    {item.lastMessageSeq > (team.reads[item.id] ?? 0) &&
                    !(item.id === roomId && focused && !threadId)
                      ? ' · Unread'
                      : ''}
                  </option>
                ))}
              </Select>
            </div>
            <div className="workspace-toolbar-actions">
              <Button
                disabled={!room}
                aria-pressed={panel === 'chat' && !inspect}
                onClick={() =>
                  void navigate(() => {
                    setPanel('chat');
                    setInspect('');
                  })
                }
              >
                Discussion
              </Button>
              <Button disabled={!room} onClick={() => openWork()}>
                Work
              </Button>
              <Button
                disabled={!room}
                onClick={() =>
                  void team.navigate({
                    app: 'library',
                    resourceId: room?.resourceId,
                    contextRoomId: room?.id,
                  })
                }
              >
                Files
              </Button>
              <Button
                className="workspace-room-actions"
                disabled={workspace.roomsDenied}
                aria-label="Room actions"
                title="More"
                aria-haspopup="menu"
                onClick={(event) => openRoomActions(event.currentTarget)}
                onKeyDown={(event) => {
                  if (event.key !== 'ArrowDown') return;
                  event.preventDefault();
                  openRoomActions(event.currentTarget);
                }}
              >
                More
              </Button>
            </div>
            {room &&
              panel === 'chat' &&
              !inspect &&
              (!workspace.membersReady || members.length > 0) && (
                <div className="workspace-members" aria-label="Room members">
                  {!workspace.membersReady ? (
                    <span>
                      {workspace.membersFailed
                        ? 'Room members unavailable'
                        : 'Loading members…'}
                    </span>
                  ) : (
                    members.map((agent) => {
                      const work = active.find(
                        (run) => run.agentId === agent.id,
                      );
                      const state =
                        workspace.status?.agentStates?.[agent.id] ??
                        work?.status;
                      return (
                        <button
                          key={agent.id}
                          onClick={() =>
                            void team.navigate({
                              app: 'agents',
                              agentId: agent.id,
                            })
                          }
                          title={`@${agent.handle} · ${agent.access === 'write' ? 'Can edit files' : 'Read only'}`}
                        >
                          <IdentityAvatar
                            avatar={agent.avatar}
                            kind="agent"
                            size={20}
                          />
                          <strong>{agent.name}</strong>
                          {!agent.enabled ? (
                            <span>Disabled</span>
                          ) : state ? (
                            <span>{runStatusLabel(state)}</span>
                          ) : null}
                        </button>
                      );
                    })
                  )}
                </div>
              )}
          </div>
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
          {roomName.busy ? (
            <div role="status" className="workspace-feedback">
              {roomName.pending ? 'Confirming Room name…' : 'Saving Room name…'}
            </div>
          ) : roomName.pending ? (
            <div role="alert" className="app-error workspace-feedback">
              <span>
                Save not confirmed for “{roomName.pending.name}”.{' '}
                {roomName.error}
              </span>
              <Button onClick={() => void roomName.check()}>
                Check Saved Room
              </Button>
              {roomName.missing && (
                <Button
                  disabled={!canRetryRoomName}
                  onClick={() => void roomName.retry()}
                >
                  Retry Original Request
                </Button>
              )}
            </div>
          ) : roomName.edit ? (
            <div role="alert" className="app-error workspace-feedback">
              {canEditRoomName
                ? roomName.error
                : 'Return to the original Room to edit its name.'}
              <Button
                disabled={!canEditRoomName}
                onClick={() => {
                  const edit = roomName.edit;
                  if (!edit || !canEditRoomName) return;
                  // A paused draft still targets the Room revision at dialog open.
                  // An explicitly reopened conflict can use the current revision.
                  const target =
                    edit.target && (edit.interrupted ? edit.target : room);
                  void editRoomName(target, edit.name);
                }}
              >
                Edit Room Name…
              </Button>
              <Button onClick={roomName.discardEdit}>Discard Edit</Button>
            </div>
          ) : roomName.confirmed ? (
            <div role="status" className="workspace-feedback">
              <span>Saved “{roomName.confirmed.name}”.</span>
              <Button
                disabled={
                  !rooms.some((item) => item.id === roomName.confirmed?.id)
                }
                onClick={() => void showRoom(roomName.confirmed!.id)}
              >
                Open Saved Room
              </Button>
              <Button onClick={roomName.dismissConfirmation}>Dismiss</Button>
            </div>
          ) : null}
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
            {(room, desktop) =>
              panel === 'reviews' ? (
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
              ) : inspect ? (
                <RunInspector
                  key={inspect}
                  id={inspect}
                  backLabel={
                    panel === 'tasks' ? 'Back to Collaboration' : 'Back to Chat'
                  }
                  onClose={() => move(() => setInspect(''))}
                  onReference={addReference}
                  onSource={(messageId) => void openSource(messageId)}
                  onAsk={(run) => {
                    const reply = workspace.messages.find(
                      (message) =>
                        message.runId === run.id &&
                        message.authorKind === 'agent',
                    );
                    if (reply) void askAgent(reply, run);
                    else {
                      const request = ++navigationRequest.current;
                      void findRunReply(run)
                        .then(async (reply) => {
                          if (navigationRequest.current === request && reply)
                            await askAgent(reply, run);
                        })
                        .catch((error: unknown) => {
                          if (navigationRequest.current !== request) return;
                          setActionError(
                            error instanceof Error
                              ? error.message
                              : 'Could not load the result message.',
                          );
                        });
                    }
                  }}
                />
              ) : panel === 'memory' ? (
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
              ) : panel === 'automation' ? (
                <Automation
                  key={room.id}
                  room={room}
                  members={members}
                  availability={workspace.status ?? undefined}
                  initialView={managementView}
                  initialRequest={managementRequest}
                  initialRuleSource={managementSource}
                  onTrackEvent={(event) => openWork('', event)}
                  onOpenWorkItem={(id) => openWork(id)}
                  onOpenTask={(id) =>
                    void navigate(() => {
                      setTaskId(id);
                      setPanel('tasks');
                      setInspect('');
                    })
                  }
                  onClose={() => void navigate(back)}
                />
              ) : panel === 'tasks' ? (
                taskId ? (
                  <TaskDetail
                    key={taskId}
                    id={taskId}
                    desktop={desktop}
                    onClose={() => void navigate(() => setTaskId(''))}
                    onInspect={(id) => void navigate(() => setInspect(id))}
                  />
                ) : (
                  <TaskList
                    {...collaborations}
                    onRetry={() => void collaborations.refresh()}
                    onOpen={(id) => {
                      const workItemId = collaborations.tasks.find(
                        (task) => task.id === id,
                      )?.workItemId;
                      if (workItemId) {
                        navigationRequest.current++;
                        void team.navigate({
                          app: 'work',
                          roomId: room.id,
                          workItemId,
                          taskId: id,
                        });
                      } else void navigate(() => setTaskId(id));
                    }}
                    onStart={() => move(() => setPanel('start-task'))}
                    onClose={back}
                  />
                )
              ) : panel === 'start-task' ? (
                <StartCollaboration
                  key={room.id}
                  showHeading={false}
                  room={room}
                  members={members}
                  threadId={threadId}
                  onClose={() => move(() => setPanel('tasks'))}
                  onStarted={(task) => {
                    if (roomOverlays.signal.aborted) return;
                    move(() => {
                      setTaskId(task.id);
                      setPanel('tasks');
                    });
                  }}
                />
              ) : panel === 'agents' ? (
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
              ) : !workspace.conversationReady ? (
                <div className="workspace-conversation-loading" role="status">
                  {workspace.conversationFailed
                    ? 'This conversation could not be loaded. Use Retry above.'
                    : 'Loading conversation…'}
                </div>
              ) : (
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
                  available={workspace.status?.available ?? false}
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
                  onThread={(id) =>
                    void navigate(() => workspace.selectThread(id))
                  }
                  onInspect={(id) => void navigate(() => setInspect(id))}
                  onChange={workspace.refresh}
                  onReference={addReference}
                  onAgents={() => void team.navigate({ app: 'agents' })}
                />
              )
            }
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
