import { Button, PixelIcon, Select } from '@cofy-x/camp-platinum';
import type { Ref } from 'react';
import { useTeam } from '../../team/TeamContext';
import type { Room } from './api';
import type { useWorkspace } from './useWorkspace';

type NavigationProps = {
  workspace: ReturnType<typeof useWorkspace>;
  unread: (room: Room) => boolean;
  showRoom: (id: string) => Promise<void>;
};

export function RoomSidebar({
  workspace: { rooms, roomId, members, membersReady, membersFailed },
  contacts,
  discussion,
  manageAgents,
  unread,
  showRoom,
  roomNameBlocked,
  newRoom,
}: NavigationProps & {
  contacts: Ref<HTMLDivElement>;
  discussion: boolean;
  manageAgents: () => void;
  roomNameBlocked: boolean;
  newRoom: () => void;
}) {
  const team = useTeam();
  return (
    <aside className="workspace-sidebar" aria-label="Discussion navigation">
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
            type="button"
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
      {discussion && (
        <section className="workspace-contacts" aria-label="Room Agents">
          <div className="workspace-sidebar-heading">
            <strong>Agents</strong>
            <Button
              variant="text"
              onClick={manageAgents}
              aria-label="Manage Room Agents"
              title="Manage Room Agents"
            >
              Manage…
            </Button>
          </div>
          {membersReady && !members.length ? (
            <Button variant="text" onClick={manageAgents}>
              Add an agent…
            </Button>
          ) : (
            <div className="workspace-members" aria-label="Room members">
              {!membersReady ? (
                <span>
                  {membersFailed
                    ? 'Room members unavailable'
                    : 'Loading members…'}
                </span>
              ) : (
                <div ref={contacts} className="workspace-contact-list" />
              )}
            </div>
          )}
        </section>
      )}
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
  onDiscussion,
  onWork,
  openRoomActions,
}: NavigationProps & {
  discussion: boolean;
  onDiscussion: () => void;
  onWork: () => void;
  openRoomActions: (button: HTMLButtonElement) => void;
}) {
  const { room, rooms, roomId } = workspace;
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
            <option
              key={item.id}
              value={item.id}
              aria-label={unread(item) ? item.name + ' · Unread' : undefined}
            >
              {unread(item) ? '● ' : ''}
              {item.name}
            </option>
          ))}
        </Select>
      </div>
      <div className="workspace-toolbar-actions">
        {!discussion && (
          <Button disabled={!room} onClick={onDiscussion}>
            Discussion
          </Button>
        )}
        <Button className="workspace-back" variant="text" onClick={onWork}>
          Back to Work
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
    </div>
  );
}
