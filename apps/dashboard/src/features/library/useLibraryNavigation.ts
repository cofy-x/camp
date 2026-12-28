import { useEffect, useEffectEvent, useRef, useState } from 'react';
import type { DesktopAPI } from '@cofy-x/camp-platinum';
import { flushPrivateDrafts } from '../../team/draftRegistry';
import type { useTeam } from '../../team/TeamContext';
import type { Room } from '../workspace/api';
import type { LibraryResource, Publication } from './api';
import type { useLibraryView } from './useLibraryView';

type LibraryViewState = ReturnType<typeof useLibraryView>;

interface WorkOrigin {
  workId: string;
  resourceId: string;
  roomId: string;
  create: boolean;
  revision: number;
}

export function useLibraryNavigation({
  desktop,
  windowId,
  team,
  rooms,
  resourceId,
  resource,
  location,
  version,
  commit,
  editor,
  importOpen,
  requestReview,
  environmentOpen,
  history,
  comparison,
  historyPublications,
  historyLoading,
  historyRefreshing,
  pendingCompareCommit,
  setPendingCompareCommit,
  setTargetRoom,
  setSourcesPane,
  setRequestReview,
  setImportOpen,
  setEnvironmentOpen,
  setVersion,
  setComparison,
  setResourceId,
  setEditor,
  setHistory,
  setPath,
  invalidateEditorRequest,
  onStartDocument,
}: {
  desktop: DesktopAPI;
  windowId: string;
  team: ReturnType<typeof useTeam>;
  rooms: Room[];
  resourceId: string;
  resource?: LibraryResource;
  location?: string;
  version: { commit: string; createdAt?: string } | null;
  commit: string;
  editor: LibraryViewState['editor'];
  importOpen: boolean;
  requestReview: LibraryViewState['requestReview'];
  environmentOpen: boolean;
  history: boolean;
  comparison: Publication | null;
  historyPublications?: Publication[];
  historyLoading: boolean;
  historyRefreshing: boolean;
  pendingCompareCommit: string;
  setPendingCompareCommit: (value: string) => void;
  setTargetRoom: (value: string) => void;
  setSourcesPane: (value: 'folders' | 'drafts' | null) => void;
  setRequestReview: LibraryViewState['setRequestReview'];
  setImportOpen: (value: boolean) => void;
  setEnvironmentOpen: (value: boolean) => void;
  setVersion: (value: { commit: string; createdAt?: string } | null) => void;
  setComparison: (value: Publication | null) => void;
  setResourceId: (value: string) => void;
  setEditor: LibraryViewState['setEditor'];
  setHistory: (value: boolean) => void;
  setPath: (value: string) => void;
  invalidateEditorRequest: () => void;
  onStartDocument: () => void;
}) {
  const { releaseNavigation } = team;
  const [origin, setOrigin] = useState<WorkOrigin>();
  const appliedNavigation = useRef(0);

  useEffect(
    () =>
      desktop.beforeClose(windowId, async () => {
        const revision = appliedNavigation.current;
        if (!(await flushPrivateDrafts())) return false;
        releaseNavigation(revision);
        return true;
      }),
    [desktop, windowId, releaseNavigation],
  );

  useEffect(() => {
    const intent = team.navigation;
    if (
      intent?.app !== 'library' ||
      appliedNavigation.current === intent.revision
    )
      return;
    // Navigation owns interaction state; list completion must not replay it
    // over actions taken while the initial read or its retry was pending.
    appliedNavigation.current = intent.revision;
    setOrigin(
      intent.fromWorkId && intent.resourceId && intent.contextRoomId
        ? {
            workId: intent.fromWorkId,
            resourceId: intent.resourceId,
            roomId: intent.contextRoomId,
            create: !!intent.createDocument,
            revision: intent.revision,
          }
        : undefined,
    );
    invalidateEditorRequest();
    const context =
      rooms.find((room) => room.id === intent.contextRoomId) ??
      rooms.find((room) => room.resourceId === intent.resourceId);
    if (intent.contextRoomId) setTargetRoom(intent.contextRoomId);
    else if (context) setTargetRoom(context.id);
    setSourcesPane(null);
    setRequestReview(null);
    setImportOpen(false);
    setEnvironmentOpen(false);
    setVersion(intent.commit ? { commit: intent.commit } : null);
    setComparison(null);
    if (intent.resourceId) {
      setResourceId(intent.resourceId);
      setEditor(null);
      setHistory(Boolean(intent.compareCommit));
      setPendingCompareCommit(intent.compareCommit ?? '');
    } else {
      setPendingCompareCommit('');
    }
    if (intent.path) setPath(intent.path);
    if (
      intent.requestReview &&
      intent.contextRoomId &&
      intent.resourceId &&
      intent.path &&
      intent.commit
    ) {
      setRequestReview({
        roomId: intent.contextRoomId,
        resourceId: intent.resourceId,
        path: intent.path,
        commit: intent.commit,
      });
    }
  }, [
    team.navigation,
    rooms,
    invalidateEditorRequest,
    setComparison,
    setEditor,
    setEnvironmentOpen,
    setHistory,
    setImportOpen,
    setPendingCompareCommit,
    setPath,
    setRequestReview,
    setResourceId,
    setSourcesPane,
    setTargetRoom,
    setVersion,
  ]);

  useEffect(() => {
    desktop.setTitle(
      windowId,
      importOpen
        ? 'Import from Runner — Files'
        : requestReview
          ? ['Request Review', location, 'Files'].filter(Boolean).join(' — ')
          : location
            ? `${location} — ${environmentOpen ? 'Environment' : 'Files'}`
            : 'Files',
    );
  }, [desktop, windowId, location, importOpen, requestReview, environmentOpen]);

  useEffect(() => {
    if (!pendingCompareCommit || !history || comparison) return;
    if (!historyPublications) return;
    const match = historyPublications.find(
      (item) =>
        item.resourceId === resourceId &&
        item.commit === pendingCompareCommit &&
        item.previousCommit,
    );
    if (match) {
      setPendingCompareCommit('');
      setComparison(match);
      return;
    }
    if (!historyLoading && !historyRefreshing) setPendingCompareCommit('');
  }, [
    pendingCompareCommit,
    history,
    comparison,
    historyPublications,
    historyLoading,
    historyRefreshing,
    resourceId,
    setComparison,
    setPendingCompareCommit,
  ]);

  useEffect(() => {
    if (!history) setPendingCompareCommit('');
  }, [history, setPendingCompareCommit]);

  const startDocument = useEffectEvent(onStartDocument);
  const workOrigin = origin?.resourceId === resourceId ? origin : undefined;
  const readyToCreate =
    workOrigin?.create &&
    team.navigation?.revision === workOrigin.revision &&
    desktop.activeWindowId === windowId &&
    resource &&
    !resource.immutable &&
    !version &&
    commit === resource.currentCommit;
  useEffect(() => {
    if (!readyToCreate || !workOrigin) return;
    setOrigin({ ...workOrigin, create: false });
    startDocument();
  }, [readyToCreate, workOrigin]);

  async function backToWork(published?: string) {
    if (!workOrigin) return;
    const suggestedFile =
      published && editor
        ? { resourceId, commit: published, path: editor.path }
        : undefined;
    if (
      !(await team.navigate({
        app: 'work',
        roomId: workOrigin.roomId,
        workItemId: workOrigin.workId,
        suggestedFile,
      }))
    )
      return;
    if (suggestedFile) setPath(suggestedFile.path);
    setEditor(null);
    setOrigin(undefined);
  }

  return {
    workOrigin,
    clearOrigin: () => setOrigin(undefined),
    backToWork,
  };
}
