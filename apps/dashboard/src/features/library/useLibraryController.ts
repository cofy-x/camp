import {
  createElement,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import {
  Select,
  type AppWindowProps,
  type MenuItem,
} from '@cofy-x/camp-platinum';
import {
  libraryApi,
  type LibraryListing,
  type LibraryResource,
  type Publication,
} from './api';
import type { Reference } from '../workspace/api';
import type { FileVersion } from '../../shared/content/fileVersion';
import { useTeam } from '../../team/TeamContext';
import { useRead } from '../../shared/reads/useRead';
import { useAccount } from '../../team/AuthContext';
import { flushPrivateDrafts } from '../../team/draftRegistry';
import type { PrivateDraftSummary } from '../../team/api';
import { readTextFile } from './textFile';
import { useLibraryPublication } from './useLibraryPublication';
import { useLibraryView } from './useLibraryView';

const emptyListing: LibraryListing = { rooms: [], resources: [] };

// Owns reads, mutations and recovery for this mounted view.
export function useLibraryController({ desktop, window }: AppWindowProps) {
  const team = useTeam();
  const [sourcesOpen, setSourcesOpen] = useState(false);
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
  const importLauncher = useRef<HTMLButtonElement>(null);
  const libraryActions = useRef<HTMLButtonElement>(null);
  const fileSelection = useRef<HTMLDivElement>(null);
  const previewPosition = useRef<{ file: FileVersion; top: number } | null>(
    null,
  );
  const sourcesPanel = useRef<HTMLElement>(null);
  const closeSources = () => {
    setSourcesOpen(false);
    if (
      sourcesPanel.current?.contains(document.activeElement) &&
      sourcesToggle.current?.getClientRects().length
    )
      sourcesToggle.current.focus({ preventScroll: true });
  };
  useEffect(() => {
    if (!sourcesOpen) return;
    const selected = sourcesPanel.current?.querySelector<HTMLButtonElement>(
      '[aria-current="true"]',
    );
    const target = selected ?? sourcesPanel.current?.querySelector('button');
    target?.focus({ preventScroll: true });
    selected?.scrollIntoView({ block: 'nearest' });
  }, [sourcesOpen]);
  const appliedNavigation = useRef(0);
  const selectedResource = useRef(window.params.resourceId ?? '');
  const { user } = useAccount();
  const [resourceId, setResourceId] = useState(window.params.resourceId ?? '');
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
  const editorRequest = useRef(0);
  const editorController = useRef<AbortController | null>(null);
  const invalidateEditorRequest = useCallback(() => {
    editorRequest.current += 1;
    if (editorController.current) {
      editorController.current.abort();
      editorController.current = null;
      setPending(false);
    }
  }, []);
  useEffect(
    () => () => {
      editorRequest.current += 1;
      editorController.current?.abort();
    },
    [],
  );
  const refresh = team.refresh;
  const publicationOperation = useLibraryPublication(user.id, refresh);

  async function flushTransition() {
    team.cancelNavigation();
    const teamRequest = team.getNavigationRevision();
    invalidateEditorRequest();
    const request = editorRequest.current;
    const activation = desktop.getActivationRevision();
    const saved = await flushPrivateDrafts();
    return (
      saved &&
      request === editorRequest.current &&
      teamRequest === team.getNavigationRevision() &&
      activation === desktop.getActivationRevision()
    );
  }

  const openLibraryActions = (button: HTMLButtonElement) => {
    const items: MenuItem[] = [];
    const downloadCommit = version?.commit ?? commit;
    const browsing =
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
      commit === (version?.commit ?? resource?.currentCommit);
    if (browsing && reference && resource) {
      // Commands retain the exact selected version while the menu is open.
      const selected = { ...reference };
      items.push({
        label: 'Add to Message…',
        disabled: !rooms.length,
        action: () => void handoff(selected),
      });
      if (resource.immutable) {
        items.push({
          label: 'Create Working Copy…',
          disabled: !rooms.length || Boolean(publicationOperation.pending),
          action: () => void handoff(selected, true),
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
                if (!room) return;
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
            },
            {
              label: 'Review history…',
              action: () => {
                // Short windows share the outer scroller between the preview and history.
                previewPosition.current ??= {
                  file: selected,
                  top: fileSelection.current?.scrollTop ?? 0,
                };
                setReviewScope({
                  resourceId: resource.id,
                  path: selected.path,
                });
              },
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
        !files.length ||
        filesLoading ||
        commit !== (version?.commit ?? resource?.currentCommit) ||
        Boolean(filesError) ||
        loading ||
        Boolean(libraryError) ||
        pending ||
        Boolean(editor) ||
        Boolean(requestReview) ||
        history ||
        Boolean(comparison) ||
        environmentOpen,
    });
    items.push({ separator: true });
    if (user.role === 'admin' && resource && !resource.immutable) {
      items.push(
        {
          label: 'Environment…',
          disabled: Boolean(requestReview),
          action: () =>
            void flushTransition().then((saved) => {
              if (!saved) return;
              setSourcesOpen(false);
              setEnvironmentOpen(true);
            }),
        },
        { separator: true },
      );
    }
    items.push({ label: 'Refresh', action: refresh });
    const rect = button.getBoundingClientRect();
    desktop.contextMenu(items, { x: rect.left, y: rect.bottom });
  };
  useEffect(
    () => desktop.beforeClose(window.id, flushPrivateDrafts),
    [desktop, window.id],
  );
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
    invalidateEditorRequest();
    const context =
      rooms.find((room) => room.id === intent.contextRoomId) ??
      rooms.find((room) => room.resourceId === intent.resourceId);
    if (intent.contextRoomId) setTargetRoom(intent.contextRoomId);
    else if (context) setTargetRoom(context.id);
    setSourcesOpen(false);
    setRequestReview(null);
    setImportOpen(false);
    setEnvironmentOpen(false);
    setVersion(intent.commit ? { commit: intent.commit } : null);
    setComparison(null);
    if (intent.resourceId) {
      setResourceId(intent.resourceId);
      setEditor(null);
      setHistory(false);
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
    setRequestReview,
  ]);
  const resource = resources.find((item) => item.id === resourceId);
  const libraryError =
    libraryRead.error ||
    (editingResource && libraryRead.data && !resource
      ? 'This resource is no longer listed in Library.'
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
  useEffect(() => {
    desktop.setTitle(
      window.id,
      importOpen
        ? 'Import from Runner — Library'
        : requestReview
          ? ['Request Review', location, 'Library'].filter(Boolean).join(' — ')
          : location
            ? `${location} — ${environmentOpen ? 'Environment' : 'Library'}`
            : 'Library',
    );
  }, [
    desktop,
    window.id,
    location,
    importOpen,
    requestReview,
    environmentOpen,
  ]);
  useEffect(() => {
    selectedResource.current = resourceId;
  }, [resourceId]);
  const reviewRoom =
    rooms.find(
      (item) => item.resourceId === resourceId && item.id === targetRoom,
    ) ?? rooms.find((item) => item.resourceId === resourceId);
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

  async function selectResource(id: string) {
    if (!(await flushTransition())) return;
    closeSources();
    setRequestReview(null);
    setImportOpen(false);
    setEnvironmentOpen(false);
    setVersion(null);
    setComparison(null);
    if (id === resourceId) {
      setEditor(null);
      setHistory(false);
      return;
    }
    setResourceId(id);
    const owner = rooms.find((room) => room.resourceId === id);
    if (owner) setTargetRoom(owner.id);
    setEditor(null);
    setPath('');
    setError('');
    setHistory(false);
  }

  async function edit(newFile = false) {
    team.cancelNavigation();
    const teamRequest = team.getNavigationRevision();
    invalidateEditorRequest();
    const request = editorRequest.current;
    const activation = desktop.getActivationRevision();
    if (!(await flushPrivateDrafts())) return;
    if (
      request !== editorRequest.current ||
      teamRequest !== team.getNavigationRevision() ||
      activation !== desktop.getActivationRevision()
    )
      return;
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
      if (
        request !== editorRequest.current ||
        teamRequest !== team.getNavigationRevision() ||
        activation !== desktop.getActivationRevision()
      )
        return;
      if (result?.button !== 'create' || !result.value.trim()) return;
      file = result.value.trim();
    }
    setPending(true);
    setError('');
    const controller = new AbortController();
    editorController.current = controller;
    try {
      const content = await readTextFile(
        resource.id,
        file,
        baseline,
        newFile,
        controller.signal,
      );
      if (
        request !== editorRequest.current ||
        teamRequest !== team.getNavigationRevision() ||
        activation !== desktop.getActivationRevision()
      )
        return;
      setEnvironmentOpen(false);
      setHistory(false);
      setEditor({
        resourceId: resource.id,
        path: file,
        content,
        baseCommit: baseline,
      });
    } catch (error) {
      if (
        request !== editorRequest.current ||
        teamRequest !== team.getNavigationRevision() ||
        activation !== desktop.getActivationRevision()
      )
        return;
      setError(
        error instanceof Error ? error.message : 'Could not open the editor.',
      );
    } finally {
      if (request === editorRequest.current) {
        editorController.current = null;
        setPending(false);
      }
    }
  }

  async function handoff(source: Reference, copying = false) {
    if (!source.resourceId || !source.path || !source.commit || !rooms.length)
      return;
    let roomId = rooms.some((room) => room.id === targetRoom)
      ? targetRoom
      : rooms[0].id;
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
          rooms.map((room) =>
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
      requestAnimationFrame(() =>
        libraryActions.current?.focus({ preventScroll: true }),
      );
      return;
    }
    if (!copying) {
      await team.navigate({ roomId, reference: source });
      return;
    }
    const room = rooms.find((item) => item.id === roomId);
    const target = resources.find((item) => item.id === room?.resourceId);
    const targetPath = result.value.trim();
    if (!target || !targetPath) return;
    setError('');
    const navigation = team.getNavigationRevision();
    const interaction = editorRequest.current;
    const activation = desktop.getActivationRevision();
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
    if (
      saved &&
      navigation === team.getNavigationRevision() &&
      interaction === editorRequest.current &&
      activation === desktop.getActivationRevision()
    )
      await selectResource(target.id);
  }

  function viewVersion(publication: Publication, sourceId: string) {
    if (selectedResource.current !== sourceId) return;
    setVersion({
      commit: publication.commit,
      createdAt: publication.createdAt,
    });
    setHistory(false);
    setComparison(null);
    setPath('');
  }

  function compareVersion(publication: Publication, sourceId: string) {
    if (selectedResource.current !== sourceId) return;
    setComparison(publication);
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

  async function openDraft(item: (typeof drafts)[number]) {
    if (!(await flushTransition())) return;
    const resource = resources.find(
      (resource) => resource.id === item.resourceId,
    );
    if (!resource) return;
    closeSources();
    setEnvironmentOpen(false);
    setRequestReview(null);
    setVersion(null);
    setComparison(null);
    setResourceId(resource.id);
    setHistory(false);
    setEditor({
      resourceId: resource.id,
      path: item.path,
      content: '',
      baseCommit: resource.currentCommit,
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

  async function closeEditor() {
    if (!(await flushTransition())) return;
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
    team,
    sourcesOpen,
    setSourcesOpen,
    importOpen,
    setImportOpen,
    sourcesId,
    sourcesToggle,
    importLauncher,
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
    reference,
    selectResource,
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
