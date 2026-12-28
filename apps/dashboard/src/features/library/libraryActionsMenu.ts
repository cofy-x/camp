import type { MenuItem } from '@cofy-x/camp-platinum';
import type { FileVersion } from '../../shared/content/fileVersion';
import type { Reference, Room } from '../workspace/api';
import { libraryApi, type LibraryResource } from './api';

export type LibraryFileReference = Reference & FileVersion;

export interface LibraryActionsMenuOptions {
  browsing: boolean;
  reference: LibraryFileReference | null;
  resource?: LibraryResource;
  rooms: Room[];
  reviewRoom?: Room;
  copyAvailable: boolean;
  version: { commit: string; createdAt?: string } | null;
  commit: string;
  filesLength: number;
  filesLoading: boolean;
  filesError: string;
  loading: boolean;
  libraryError: string;
  pending: boolean;
  editorOpen: boolean;
  requestReviewOpen: boolean;
  historyOpen: boolean;
  comparisonOpen: boolean;
  environmentOpen: boolean;
  isAdmin: boolean;
  onHandoff: (selected: LibraryFileReference, copying?: boolean) => void;
  onRequestReview: (selected: LibraryFileReference, room: Room) => void;
  onOpenFileReviews: (
    resourceId: string,
    path: string,
    selected: LibraryFileReference,
  ) => void;
  onOpenEnvironment: () => void;
  onRefresh: () => void;
}

export function buildLibraryActionsMenu({
  browsing,
  reference,
  resource,
  rooms,
  reviewRoom,
  copyAvailable,
  version,
  commit,
  filesLength,
  filesLoading,
  filesError,
  loading,
  libraryError,
  pending,
  editorOpen,
  requestReviewOpen,
  historyOpen,
  comparisonOpen,
  environmentOpen,
  isAdmin,
  onHandoff,
  onRequestReview,
  onOpenFileReviews,
  onOpenEnvironment,
  onRefresh,
}: LibraryActionsMenuOptions): MenuItem[] {
  const items: MenuItem[] = [];
  const downloadCommit = version?.commit ?? commit;
  if (browsing && reference && resource) {
    // Commands retain the exact selected version while the menu is open.
    const selected = { ...reference };
    items.push({
      label: 'Add to Message…',
      disabled: !rooms.length,
      action: () => onHandoff(selected),
    });
    if (resource.immutable) {
      items.push({
        label: 'Create Working Copy…',
        disabled: !copyAvailable,
        action: () => onHandoff(selected, true),
      });
    } else {
      const room = reviewRoom;
      items.push({
        label: 'Human approval',
        children: [
          {
            label: 'Request Review…',
            disabled:
              !room ||
              Boolean(version && version.commit !== resource.currentCommit),
            action: () => {
              if (room) onRequestReview(selected, room);
            },
          },
          {
            label: 'Review history…',
            action: () =>
              onOpenFileReviews(resource.id, selected.path, selected),
          },
        ],
      });
    }
    items.push({ separator: true });
  }
  items.push({
    label: 'Download Files',
    href:
      resource && downloadCommit
        ? libraryApi.archiveURL(resource.id, downloadCommit)
        : undefined,
    download: true,
    disabled:
      !resource ||
      !downloadCommit ||
      !filesLength ||
      filesLoading ||
      commit !== (version?.commit ?? resource?.currentCommit) ||
      Boolean(filesError) ||
      loading ||
      Boolean(libraryError) ||
      pending ||
      editorOpen ||
      requestReviewOpen ||
      historyOpen ||
      comparisonOpen ||
      environmentOpen,
  });
  items.push({ separator: true });
  if (isAdmin && resource && !resource.immutable) {
    items.push(
      {
        label: 'Environment…',
        disabled: requestReviewOpen,
        action: onOpenEnvironment,
      },
      { separator: true },
    );
  }
  items.push({ label: 'Refresh', action: onRefresh });
  return items;
}
