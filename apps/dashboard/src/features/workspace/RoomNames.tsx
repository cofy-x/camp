import { useEffect, useRef } from 'react';
import { Button, type DesktopAPI } from '@cofy-x/camp-platinum';
import { useTeam } from '../../team/TeamContext';
import { useAccount } from '../../team/AuthContext';
import { flushPrivateDrafts } from '../../team/draftRegistry';
import {
  useRoomNameOperation,
  type RoomNameEdit,
} from './useRoomNameOperation';
import type { WorkspaceNavigation } from './useWorkspaceNavigation';

export function useRoomNames(
  navigation: WorkspaceNavigation,
  desktop: DesktopAPI,
  windowId: string,
  roomSignal: AbortSignal,
) {
  const team = useTeam();
  const { user } = useAccount();
  const { room, refresh } = navigation.workspace;
  const roomNameBusy = useRef(false);
  const roomName = useRoomNameOperation(user.id, refresh);
  const canCloseRoomName = !roomName.busy && !roomName.edit;
  useEffect(
    () =>
      desktop.beforeClose(
        windowId,
        () => !roomNameBusy.current && canCloseRoomName && flushPrivateDrafts(),
      ),
    [desktop, windowId, canCloseRoomName],
  );

  async function editRoomName(
    target?: RoomNameEdit['target'],
    initial = target?.name ?? '',
  ) {
    const signal = target ? roomSignal : undefined;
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
      const current = navigation.trackSelection();
      const saved = await roomName.submit({
        name,
        target: original,
      });
      if (saved && !target && current())
        await navigation
          .showRoom(saved.id)
          .catch(() =>
            navigation.setActionError('Room saved. Open it from Rooms.'),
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

  return {
    roomName,
    canEditRoomName,
    canRetryRoomName,
    roomNameBlocked,
    newRoom,
    renameRoom,
    editRoomName,
  };
}

export function RoomNameFeedback({
  names,
  navigation,
}: {
  names: ReturnType<typeof useRoomNames>;
  navigation: WorkspaceNavigation;
}) {
  const { roomName, canEditRoomName, canRetryRoomName, editRoomName } = names;
  const {
    workspace: { room, rooms },
    showRoom,
  } = navigation;
  return roomName.busy ? (
    <div role="status" className="workspace-feedback">
      {roomName.pending ? 'Confirming Room name…' : 'Saving Room name…'}
    </div>
  ) : roomName.pending ? (
    <div role="alert" className="app-error workspace-feedback">
      <span>
        Save not confirmed for “{roomName.pending.name}”. {roomName.error}
      </span>
      <Button onClick={() => void roomName.check()}>Check Saved Room</Button>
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
          const target = edit.target && (edit.interrupted ? edit.target : room);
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
        disabled={!rooms.some((item) => item.id === roomName.confirmed?.id)}
        onClick={() => void showRoom(roomName.confirmed!.id)}
      >
        Open Saved Room
      </Button>
      <Button onClick={roomName.dismissConfirmation}>Dismiss</Button>
    </div>
  ) : null;
}
