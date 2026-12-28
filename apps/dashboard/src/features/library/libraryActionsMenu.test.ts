import { describe, expect, it, vi } from 'vitest';
import type { Room } from '../workspace/api';
import { libraryApi, type LibraryResource } from './api';
import {
  buildLibraryActionsMenu,
  type LibraryActionsMenuOptions,
  type LibraryFileReference,
} from './libraryActionsMenu';

const room: Room = {
  id: 'room-1',
  name: 'General',
  description: '',
  resourceId: 'res-1',
  defaultAgentId: 'agent-1',
  activitySeq: 1,
  lastMessageSeq: 1,
  createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-01T00:00:00Z',
};

const writableResource: LibraryResource = {
  id: 'res-1',
  name: 'General files',
  sourcePath: '',
  currentCommit: 'commit-latest',
  environment: null,
  revision: 1,
  createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-01T00:00:00Z',
  immutable: false,
  source: null,
};

const immutableResource: LibraryResource = {
  ...writableResource,
  id: 'res-original',
  name: 'Uploaded archive',
  immutable: true,
  uploadRoomId: room.id,
};

const fileReference: LibraryFileReference = {
  kind: 'file',
  resourceId: 'res-1',
  path: 'notes/plan.md',
  commit: 'commit-latest',
  title: 'plan.md',
};

function makeOptions(
  overrides: Partial<LibraryActionsMenuOptions> = {},
): LibraryActionsMenuOptions {
  return {
    browsing: true,
    reference: fileReference,
    resource: writableResource,
    rooms: [room],
    reviewRoom: room,
    copyAvailable: true,
    version: null,
    commit: 'commit-latest',
    filesLength: 2,
    filesLoading: false,
    filesError: '',
    loading: false,
    libraryError: '',
    pending: false,
    editorOpen: false,
    requestReviewOpen: false,
    historyOpen: false,
    comparisonOpen: false,
    environmentOpen: false,
    isAdmin: true,
    onHandoff: vi.fn(),
    onRequestReview: vi.fn(),
    onOpenFileReviews: vi.fn(),
    onOpenEnvironment: vi.fn(),
    onRefresh: vi.fn(),
    ...overrides,
  };
}

describe('buildLibraryActionsMenu', () => {
  it('builds writable admin browsing actions and dispatches exact callbacks', () => {
    const options = makeOptions();
    const items = buildLibraryActionsMenu(options);

    expect(items.map((item) => item.label ?? '---')).toEqual([
      'Add to Message…',
      'Human approval',
      '---',
      'Download Files',
      '---',
      'Environment…',
      '---',
      'Refresh',
    ]);

    const addToMessage = items[0];
    const humanApproval = items[1];
    const download = items[3];
    const environment = items[5];
    const refresh = items[7];

    expect(addToMessage.disabled).toBe(false);
    expect(download.disabled).toBe(false);
    expect(download.download).toBe(true);
    expect(download.href).toBe(
      libraryApi.archiveURL(writableResource.id, 'commit-latest'),
    );
    expect(environment.disabled).toBe(false);

    expect(humanApproval.children).toHaveLength(2);
    const [requestReview, reviewHistory] = humanApproval.children!;
    expect(requestReview.label).toBe('Request Review…');
    expect(requestReview.disabled).toBe(false);
    expect(reviewHistory.label).toBe('Review history…');

    addToMessage.action?.();
    requestReview.action?.();
    reviewHistory.action?.();
    environment.action?.();
    refresh.action?.();

    expect(options.onHandoff).toHaveBeenCalledWith(fileReference);
    expect(options.onRequestReview).toHaveBeenCalledWith(fileReference, room);
    expect(options.onOpenFileReviews).toHaveBeenCalledWith(
      writableResource.id,
      fileReference.path,
      fileReference,
    );
    expect(options.onOpenEnvironment).toHaveBeenCalledTimes(1);
    expect(options.onRefresh).toHaveBeenCalledTimes(1);
  });

  it('omits Environment for non-admins and disables Request Review on historical versions or without a review room', () => {
    const nonAdminItems = buildLibraryActionsMenu(
      makeOptions({
        isAdmin: false,
        version: { commit: 'commit-older' },
        commit: 'commit-older',
        reference: { ...fileReference, commit: 'commit-older' },
      }),
    );

    expect(nonAdminItems.some((item) => item.label === 'Environment…')).toBe(
      false,
    );
    const download = nonAdminItems.find(
      (item) => item.label === 'Download Files',
    );
    expect(download?.href).toBe(
      libraryApi.archiveURL(writableResource.id, 'commit-older'),
    );
    const reviewItem = nonAdminItems
      .find((item) => item.label === 'Human approval')
      ?.children?.find((child) => child.label === 'Request Review…');
    expect(reviewItem?.disabled).toBe(true);

    const noRoomItems = buildLibraryActionsMenu(
      makeOptions({ reviewRoom: undefined }),
    );
    const noRoomReview = noRoomItems
      .find((item) => item.label === 'Human approval')
      ?.children?.find((child) => child.label === 'Request Review…');
    expect(noRoomReview?.disabled).toBe(true);
  });

  it('offers Create Working Copy for immutable originals and omits approval and environment items', () => {
    const onHandoff = vi.fn();
    const reference: LibraryFileReference = {
      ...fileReference,
      resourceId: immutableResource.id,
    };
    const items = buildLibraryActionsMenu(
      makeOptions({
        resource: immutableResource,
        reference,
        copyAvailable: false,
        onHandoff,
      }),
    );

    expect(items.some((item) => item.label === 'Human approval')).toBe(false);
    expect(items.some((item) => item.label === 'Environment…')).toBe(false);

    const copyItem = items.find(
      (item) => item.label === 'Create Working Copy…',
    );
    expect(copyItem?.disabled).toBe(true);
    copyItem?.action?.();
    expect(onHandoff).toHaveBeenCalledWith(reference, true);
  });

  it('omits file actions when not browsing and disables Download Files on loading or error states', () => {
    const notBrowsing = buildLibraryActionsMenu(
      makeOptions({ browsing: false, filesError: 'failed' }),
    );
    expect(notBrowsing.some((item) => item.label === 'Add to Message…')).toBe(
      false,
    );
    expect(notBrowsing.some((item) => item.label === 'Human approval')).toBe(
      false,
    );
    expect(
      notBrowsing.find((item) => item.label === 'Download Files')?.disabled,
    ).toBe(true);

    const mismatch = buildLibraryActionsMenu(
      makeOptions({ commit: 'other-commit', editorOpen: true }),
    );
    expect(
      mismatch.find((item) => item.label === 'Download Files')?.disabled,
    ).toBe(true);
  });
});
