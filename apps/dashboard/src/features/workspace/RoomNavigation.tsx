import { Button, PixelIcon, Select } from '@cofy-x/camp-platinum';
import { runStatusLabel } from '../../shared/api/runStatus';
import { useTeam } from '../../team/TeamContext';
import { IdentityAvatar } from '../identity/IdentityAvatar';
import type { Room, RunTimeline } from './api';
import type { useWorkspace } from './useWorkspace';

type NavigationProps = {
  workspace: ReturnType<typeof useWorkspace>;
  unread: (room: Room) => boolean;
  showRoom: (id: string) => Promise<void>;
};

export function RoomSidebar({
  workspace: { rooms, roomId },
  unread,
  showRoom,
  roomNameBlocked,
  newRoom,
}: NavigationProps & {
  roomNameBlocked: boolean;
  newRoom: () => void;
}) {
  const team = useTeam();
  return (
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
            {unread(item) && (
              <span className="workspace-unread" aria-label="Unread messages">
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
  );
}

export function RoomToolbar({
  workspace,
  unread,
  showRoom,
  discussion,
  active,
  onDiscussion,
  onWork,
  openRoomActions,
}: NavigationProps & {
  discussion: boolean;
  active: RunTimeline[];
  onDiscussion: () => void;
  onWork: () => void;
  openRoomActions: (button: HTMLButtonElement) => void;
}) {
  const { room, rooms, roomId, members } = workspace;
  const team = useTeam();
  return (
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
              {unread(item) ? ' · Unread' : ''}
            </option>
          ))}
        </Select>
      </div>
      <div className="workspace-toolbar-actions">
        <Button
          disabled={!room}
          aria-pressed={discussion}
          onClick={onDiscussion}
        >
          Discussion
        </Button>
        <Button disabled={!room} onClick={onWork}>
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
        discussion &&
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
                const work = active.find((run) => run.agentId === agent.id);
                const state =
                  workspace.status?.agentStates?.[agent.id] ?? work?.status;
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
  );
}
