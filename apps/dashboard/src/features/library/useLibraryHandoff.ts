import { createElement, type RefObject } from 'react';
import { Select, type DesktopAPI } from '@cofy-x/camp-platinum';
import type { useTeam } from '../../team/TeamContext';
import type { Reference, Room } from '../workspace/api';
import type { LibraryResource, Publication } from './api';
import type { useLibraryPublication } from './useLibraryPublication';

export function useLibraryHandoff({
  desktop,
  team,
  rooms,
  resources,
  copyRooms,
  sourceRoom,
  targetRoom,
  pending,
  publicationOperation,
  libraryActions,
  trackTransition,
  setError,
  selectResource,
}: {
  desktop: DesktopAPI;
  team: ReturnType<typeof useTeam>;
  rooms: Room[];
  resources: LibraryResource[];
  copyRooms: Room[];
  sourceRoom?: Room;
  targetRoom: string;
  pending: boolean;
  publicationOperation: ReturnType<typeof useLibraryPublication>;
  libraryActions: RefObject<HTMLButtonElement | null>;
  trackTransition: () => () => boolean;
  setError: (message: string) => void;
  selectResource: (
    id: string,
    copied?: { roomId: string; path: string },
  ) => Promise<void>;
}) {
  async function handoff(
    source: Reference,
    copying = false,
    trigger = libraryActions.current,
  ) {
    const destinations = copying ? copyRooms : rooms;
    if (
      !source.resourceId ||
      !source.path ||
      !source.commit ||
      !destinations.length
    )
      return;
    const preferredRoom = copying ? (sourceRoom?.id ?? targetRoom) : targetRoom;
    let roomId = destinations.some((room) => room.id === preferredRoom)
      ? preferredRoom
      : destinations[0].id;
    const result = await desktop.dialog({
      title: copying ? 'Create Working Copy' : 'Add to Message',
      message: createElement(
        'div',
        null,
        createElement('p', null, createElement('strong', null, source.path)),
        createElement(
          Select,
          {
            label: 'Room',
            defaultValue: roomId,
            onChange: (event) => {
              roomId = event.target.value;
            },
          },
          destinations.map((room) =>
            createElement(
              'option',
              { key: room.id, value: room.id },
              room.name,
            ),
          ),
        ),
      ),
      input: copying
        ? { label: 'File path', value: source.path.split('/').at(-1) }
        : undefined,
      buttons: [
        { label: 'Cancel', value: 'cancel', cancel: true },
        {
          label: copying ? 'Create Copy' : 'Add to Message',
          value: 'continue',
          default: true,
        },
      ],
    });
    if (result?.button !== 'continue') {
      requestAnimationFrame(() => trigger?.focus({ preventScroll: true }));
      return;
    }
    if (!copying) {
      await team.navigate({ roomId, reference: source });
      return;
    }
    const room = destinations.find((item) => item.id === roomId);
    const target = resources.find((item) => item.id === room?.resourceId);
    const targetPath = result.value.trim();
    if (!target || target.immutable || !targetPath) return;
    setError('');
    const isCurrent = trackTransition();
    const saved = await publicationOperation.submit({
      kind: 'copy',
      resourceId: target.id,
      input: {
        expectedCommit: target.currentCommit,
        path: targetPath,
        sourceResourceId: source.resourceId,
        sourceCommit: source.commit,
        sourcePath: source.path,
      },
    });
    if (saved && isCurrent())
      await selectResource(target.id, { roomId, path: saved.publication.path });
  }

  async function restore(publication: Publication, source: LibraryResource) {
    if (
      source.immutable ||
      source.currentCommit === publication.commit ||
      pending ||
      publicationOperation.pending
    )
      return;
    const target = {
      id: source.id,
      name: source.name,
      expectedCommit: source.currentCommit,
      commit: publication.commit,
    };
    const answer = await desktop.dialog({
      title: 'Restore Shared Files',
      message: `Restore all shared files in “${target.name}” to this version? This creates a new shared version; the current version stays in history.`,
      buttons: [
        { label: 'Cancel', value: 'cancel', cancel: true },
        { label: 'Restore Version', value: 'restore', default: true },
      ],
    });
    if (answer?.button !== 'restore') return;
    setError('');
    await publicationOperation.submit({
      kind: 'restore',
      resourceId: target.id,
      input: { expectedCommit: target.expectedCommit, commit: target.commit },
    });
  }

  return { handoff, restore };
}
