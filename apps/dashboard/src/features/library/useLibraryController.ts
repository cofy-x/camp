import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import type { AppWindowProps } from '@cofy-x/camp-platinum';
import type { FileVersion } from '../../shared/content/fileVersion';
import { useSafeTransition } from '../../shared/hooks/useSafeTransition';
import { useRead } from '../../shared/reads/useRead';
import type { PrivateDraftSummary } from '../../team/api';
import { useAccount } from '../../team/AuthContext';
import { useTeam } from '../../team/TeamContext';
import type { Reference } from '../workspace/api';
import type { LibraryListing, Publication } from './api';
import { buildLibraryActionsMenu } from './libraryActionsMenu';
import { readTextFile } from './textFile';
import { useLibraryHandoff } from './useLibraryHandoff';
import { useLibraryNavigation } from './useLibraryNavigation';
import { useLibraryPublication } from './useLibraryPublication';
import { useLibraryView } from './useLibraryView';

const emptyListing: LibraryListing = { rooms: [], resources: [] };

// Owns reads, mutations and recovery for this mounted view.
export function useLibraryController({ desktop, window }: AppWindowProps) {
  const team = useTeam();
  const [sourcesPane, setSourcesPane] = useState<'folders' | 'drafts' | null>(
    null,
  );
  const {
    importOpen,
    setImportOpen,
    environmentOpen,
    setEnvironmentOpen,
    history,
    setHistory,
    comparison,
    setComparison,
    editor,
    setEditor,
    requestReview,
    setRequestReview,
  } = useLibraryView();
  const sourcesId = useId();
  const sourcesToggle = useRef<HTMLButtonElement>(null);
  const draftsToggle = useRef<HTMLButtonElement>(null);
  const libraryActions = useRef<HTMLButtonElement>(null);
  const fileSelection = useRef<HTMLDivElement>(null);
  const returningFromEditor = useRef(false);
  useLayoutEffect(() => {
    if (editor || !returningFromEditor.current) return;
    returningFromEditor.current = false;
    // The listing may still be refreshing after a publication. Keep the next
    // Tab inside Library without moving focus again when the response arrives.
    (fileSelection.current ?? libraryActions.current)?.focus({
      preventScroll: true,
    });
  }, [editor]);
  const previewPosition = useRef<{ file: FileVersion; top: number } | null>(
    null,
  );
  const sourcesPanel = useRef<HTMLElement>(null);
  const closeSources = () => {
    setSourcesPane(null);
    if (!sourcesPanel.current?.contains(document.activeElement)) return;
    const target = sourcesPane === 'drafts' ? draftsToggle.current : null;
    (target ?? sourcesToggle.current)?.focus({ preventScroll: true });
  };
  const selectedResource = useRef(window.params.resourceId ?? '');
  const { user } = useAccount();
  const [resourceId, setResourceId] = useState(window.params.resourceId ?? '');
  useEffect(() => {
    if (!sourcesPane) return;
    const panel = sourcesPanel.current;
    const target =
      panel?.querySelector<HTMLButtonElement>(
        sourcesPane === 'drafts'
          ? '[data-drafts] button'
          : '[aria-current="true"]',
      ) ?? panel?.querySelector('button');
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: 'nearest' });
  }, [sourcesPane]);
  const [requestedPath, setPath] = useState('');
  const historyRead = useRead<{ publications: Publication[] }>(
    resourceId ? `/resources/${encodeURIComponent(resourceId)}/history` : null,
    { enabled: history && !comparison },
  );
  const publications = historyRead.data?.publications ?? [];
  const historyError = historyRead.error;
  const historyLoading = history && historyRead.loading;
  const [version, setVersion] = useState<{
    commit: string;
    createdAt?: string;
  } | null>(null);
  const [targetRoom, setTargetRoom] = useState('');
  const [reviewScope, setReviewScope] = useState<{
    resourceId: string;
    path: string;
  } | null>(null);
  const [pendingCompareCommit, setPendingCompareCommit] = useState('');
  const [error, setError] = useState('');
  const libraryRead = useRead<LibraryListing>('/library');
  const { resources, rooms } = libraryRead.data ?? emptyListing;
  const draftsRead = useRead<{ drafts: PrivateDraftSummary[] }>(
    '/me/drafts?kind=document',
    { enabled: Boolean(libraryRead.data) && !importOpen && !editor },
  );
  const drafts = draftsRead.data?.drafts ?? [];
  const loading = libraryRead.loading;
  const filesRead = useRead<{ files: string[]; commit: string }>(
    resourceId
      ? `/resources/${encodeURIComponent(resourceId)}/files${version ? `?commit=${encodeURIComponent(version.commit)}` : ''}`
      : null,
  );
  const filesError = filesRead.error;
  const filesLoading = filesRead.loading;
  const files = filesRead.data?.files ?? [];
  const commit = filesRead.data?.commit ?? '';
  const path = files.includes(requestedPath) ? requestedPath : (files[0] ?? '');
  useEffect(() => setReviewScope(null), [resourceId, path]);
  useLayoutEffect(() => {
    if (reviewScope) return;
    const position = previewPosition.current;
    previewPosition.current = null;
    if (
      fileSelection.current &&
      position?.file.resourceId === resourceId &&
      position.file.path === path &&
      position.file.commit === commit
    )
      fileSelection.current.scrollTop = position.top;
  }, [reviewScope, resourceId, path, commit]);
  const [pending, setPending] = useState(false);
  const editorController = useRef<AbortController | null>(null);
  const invalidateEditorRequest = useCallback(() => {
    if (editorController.current) {
      editorController.current.abort();
      editorController.current = null;
      setPending(false);
    }
  }, []);
  useEffect(
    () => () => {
      editorController.current?.abort();
    },
    [],
  );
  const transition = useSafeTransition(desktop, invalidateEditorRequest);
  const refresh = team.refresh;
  const publicationOperation = useLibraryPublication(user.id, refresh);

  async function flushTransition() {
    const { saved, current } = await transition.flush();
    return saved && current;
  }

  const editingResource = Boolean(editor || requestReview || environmentOpen);
  useEffect(() => {
    const result = libraryRead.data;
    if (!result) return;
    // A filtered catalog can omit the selected resource. Keep its mounted
    // form until the user navigates or its current resource returns.
    if (!editingResource)
      setResourceId((current) =>
        result.resources.some((item) => item.id === current)
          ? current
          : (result.resources.find((item) => !item.immutable)?.id ??
            result.resources[0]?.id ??
            ''),
      );
    setTargetRoom((current) =>
      result.rooms.some((item) => item.id === current)
        ? current
        : (result.rooms.find(
            (room) =>
              room.resourceId ===
              (selectedResource.current ||
                result.resources.find((item) => !item.immutable)?.id),
          )?.id ??
          result.rooms[0]?.id ??
          ''),
    );
  }, [libraryRead.data, editingResource]);

  const resource = resources.find((item) => item.id === resourceId);
  const libraryError =
    libraryRead.error ||
    (editingResource && libraryRead.data && !resource
      ? 'This resource is no longer listed in Files.'
      : '');
  const location =
    (resource &&
      !resource.immutable &&
      rooms.find(
        (room) =>
          room.resourceId === resource.id &&
          resource.name === `${room.name} files`,
      )?.name) ||
    resource?.name;

  const { workOrigin, clearOrigin, backToWork } = useLibraryNavigation({
    desktop,
    windowId: window.id,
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
    historyPublications: historyRead.data?.publications,
    historyLoading: historyRead.loading,
    historyRefreshing: historyRead.refreshing,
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
    invalidateEditorRequest: transition.invalidate,
    onStartDocument: () => void edit(true),
  });

  useEffect(() => {
    selectedResource.current = resourceId;
  }, [resourceId]);
  const reviewRoom =
    rooms.find(
      (item) => item.resourceId === resourceId && item.id === targetRoom,
    ) ?? rooms.find((item) => item.resourceId === resourceId);
  const sourceRoom = resource?.immutable
    ? rooms.find((room) => room.id === resource.uploadRoomId)
    : reviewRoom;
  const reference =
    resource && path && commit
      ? ({
          ...(resource.source ?? {}),
          kind: 'file',
          resourceId: resource.id,
          path,
          commit,
          title: path.split('/').at(-1) ?? path,
        } satisfies Reference)
      : null;

  const browsing = Boolean(
    reference?.commit &&
    !pending &&
    !editor &&
    !requestReview &&
    !history &&
    !comparison &&
    !environmentOpen &&
    !filesLoading &&
    !filesError &&
    !loading &&
    !libraryError &&
    commit === (version?.commit ?? resource?.currentCommit),
  );

  const writable = new Set(
    resources
      .filter((item) => !item.immutable && item.currentCommit)
      .map((item) => item.id),
  );
  const copyRooms = rooms.filter((room) => writable.has(room.resourceId));
  const copyAvailable = Boolean(
    browsing &&
    resource?.immutable &&
    copyRooms.length &&
    !publicationOperation.pending &&
    !publicationOperation.busy,
  );

  async function selectResource(
    id: string,
    copied?: { roomId: string; path: string },
  ) {
    if (!(await flushTransition())) return;
    closeSources();
    setRequestReview(null);
    setImportOpen(false);
    setEnvironmentOpen(false);
    setVersion(null);
    setComparison(null);
    setPendingCompareCommit('');
    if (id === resourceId) {
      setEditor(null);
      setHistory(false);
      return;
    }
    clearOrigin();
    setResourceId(id);
    const ownerId =
      copied?.roomId ?? rooms.find((room) => room.resourceId === id)?.id;
    if (ownerId) setTargetRoom(ownerId);
    setEditor(null);
    setPath(copied?.path ?? '');
    setError('');
    setHistory(false);
  }

  const { handoff, restore } = useLibraryHandoff({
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
    trackTransition: transition.track,
    setError,
    selectResource,
  });

  const openLibraryActions = (button: HTMLButtonElement) => {
    const items = buildLibraryActionsMenu({
      browsing,
      reference,
      resource,
      rooms,
      reviewRoom,
      copyAvailable,
      version,
      commit,
      filesLength: files.length,
      filesLoading,
      filesError,
      loading,
      libraryError,
      pending,
      editorOpen: Boolean(editor),
      requestReviewOpen: Boolean(requestReview),
      historyOpen: history,
      comparisonOpen: Boolean(comparison),
      environmentOpen,
      isAdmin: user.role === 'admin',
      onHandoff: (selected, copying) => void handoff(selected, copying),
      onRequestReview: (selected, room) => {
        void flushTransition().then((saved) => {
          if (saved)
            setRequestReview({
              roomId: room.id,
              resourceId: selected.resourceId,
              path: selected.path,
              commit: selected.commit,
            });
        });
      },
      onOpenFileReviews: (id, filePath, selected) => {
        // Short windows share the outer scroller between the preview and history.
        previewPosition.current ??= {
          file: selected,
          top: fileSelection.current?.scrollTop ?? 0,
        };
        setReviewScope({ resourceId: id, path: filePath });
      },
      onOpenEnvironment: () =>
        void flushTransition().then((saved) => {
          if (!saved) return;
          setSourcesPane(null);
          setEnvironmentOpen(true);
        }),
      onRefresh: refresh,
    });
    const rect = button.getBoundingClientRect();
    desktop.contextMenu(items, { x: rect.left, y: rect.bottom });
  };

  function createWorkingCopy(trigger: HTMLButtonElement) {
    if (copyAvailable && reference)
      void handoff({ ...reference }, true, trigger);
  }

  async function edit(newFile = false) {
    const { saved, current } = await transition.flush();
    if (!saved || !current) return;
    const isCurrent = transition.track();
    if (!resource || resource.immutable || version) return;
    const baseline = commit || resource.currentCommit;
    let file = path;
    if (newFile) {
      const result = await desktop.dialog({
        title: 'New Document',
        input: { label: 'File path', value: 'memo.md' },
        buttons: [
          { label: 'Cancel', value: 'cancel', cancel: true },
          { label: 'Create Draft', value: 'create', default: true },
        ],
      });
      if (!isCurrent()) return;
      if (result?.button !== 'create' || !result.value.trim()) return;
      file = result.value.trim();
    }
    setPending(true);
    setError('');
    const controller = new AbortController();
    editorController.current = controller;
    try {
      const knownMissing =
        newFile &&
        Boolean(filesRead.data) &&
        baseline === filesRead.data!.commit &&
        !files.includes(file);
      const content = knownMissing
        ? ''
        : await readTextFile(
            resource.id,
            file,
            baseline,
            newFile,
            controller.signal,
          );
      if (!isCurrent()) return;
      setEnvironmentOpen(false);
      setHistory(false);
      setEditor({
        resourceId: resource.id,
        path: file,
        content,
        baseCommit: baseline,
      });
    } catch (error) {
      if (!isCurrent()) return;
      setError(
        error instanceof Error ? error.message : 'Could not open the editor.',
      );
    } finally {
      if (editorController.current === controller) {
        editorController.current = null;
        setPending(false);
      }
    }
  }

  function viewVersion(publication: Publication, sourceId: string) {
    if (selectedResource.current !== sourceId) return;
    setVersion({
      commit: publication.commit,
      createdAt: publication.createdAt,
    });
    setHistory(false);
    setComparison(null);
    setPath(publication.path);
  }

  function compareVersion(publication: Publication, sourceId: string) {
    if (selectedResource.current !== sourceId) return;
    setComparison(publication);
  }

  async function openDraft(item: (typeof drafts)[number]) {
    if (!(await flushTransition())) return;
    const target = resources.find((entry) => entry.id === item.resourceId);
    if (!target || target.immutable) return;
    closeSources();
    setEnvironmentOpen(false);
    setRequestReview(null);
    setVersion(null);
    setComparison(null);
    setPendingCompareCommit('');
    setResourceId(target.id);
    setHistory(false);
    setEditor({
      resourceId: target.id,
      path: item.path,
      content: '',
      baseCommit: target.currentCommit,
    });
  }

  async function openImport() {
    if (!(await flushTransition())) return;
    setImportOpen(true);
    closeSources();
  }

  async function toggleHistory() {
    if (!(await flushTransition())) return;
    setEnvironmentOpen(false);
    setHistory(!history);
    setComparison(null);
    setEditor(null);
  }

  async function closeReview() {
    if (await flushTransition()) setRequestReview(null);
  }

  async function closeEditor(published: boolean) {
    if (!editor || !(await flushTransition())) return;
    // A new private document has no shared preview until its first publication.
    if (published || files.includes(editor.path)) setPath(editor.path);
    returningFromEditor.current = true;
    setEditor(null);
  }

  async function selectFile(file: string) {
    if (!(await flushTransition())) return;
    setPath(file);
    setRequestReview(null);
  }

  function returnToLatest() {
    setPath(path);
    setVersion(null);
  }

  return {
    onBackToWork: workOrigin ? backToWork : undefined,
    team,
    sourcesOpen: Boolean(sourcesPane),
    setSourcesPane,
    importOpen,
    setImportOpen,
    sourcesId,
    sourcesToggle,
    draftsToggle,
    libraryActions,
    fileSelection,
    sourcesPanel,
    closeSources,
    requestReview,
    setRequestReview,
    user,
    resources,
    drafts,
    draftsError: draftsRead.error,
    retryDrafts: draftsRead.refresh,
    rooms,
    resourceId,
    path,
    files,
    commit,
    publications,
    history,
    setHistory,
    environmentOpen,
    setEnvironmentOpen,
    version,
    returnToLatest,
    comparison,
    setComparison,
    editor,
    contextRoomId: targetRoom,
    reviewsOpen:
      reviewScope?.resourceId === resourceId && reviewScope.path === path,
    closeFileReviews: () => {
      setReviewScope(null);
      requestAnimationFrame(() =>
        libraryActions.current?.focus({ preventScroll: true }),
      );
    },
    error,
    libraryError,
    filesError,
    loading,
    filesLoading,
    historyLoading,
    historyError,
    retryHistory: () => void historyRead.refresh(),
    pending,
    publicationOperation,
    refresh,
    openLibraryActions,
    resource,
    sourceRoom,
    reference,
    selectResource,
    createWorkingCopy: copyAvailable ? createWorkingCopy : undefined,
    edit,
    openDraft,
    openImport,
    toggleHistory,
    closeReview,
    closeEditor,
    selectFile,
    viewVersion,
    compareVersion,
    restore,
  };
}
