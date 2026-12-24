import { useEffect, useRef, useState } from 'react';
import type { AppWindowProps } from '@cofy-x/camp-platinum';
import { useTeam, type WorkReturn } from '../../team/TeamContext';
import { flushPrivateDrafts } from '../../team/draftRegistry';
import { useRead, useReadStore } from '../../shared/reads/useRead';
import type { FileVersion } from '../../shared/content/fileVersion';
import {
  workspaceApi,
  type Agent,
  type Message,
  type Room,
  type Run,
  type RunTimeline,
  type WorkspaceStatus,
} from '../workspace/api';
import { findRunReply } from '../workspace/runMessages';
import { taskSummaryPath, type TaskSummary } from '../collaboration/api';
import type { SourceEvent } from '../source-events/api';
import { roomPoliciesPath, type RoomPolicies } from '../automation/api';
import {
  workItemDetailPath,
  type WorkItem,
  type WorkListItem,
  type WorkListPage,
  type WorkListQuery,
} from './api';

type Selection =
  | { kind: 'list' }
  | { kind: 'project'; roomId: string }
  | {
      kind: 'create';
      returnTo?: WorkReturn;
      roomId: string;
      globalDraft?: boolean;
      agentId?: string;
      request?: number;
      sourceMessage?: Message;
      sourceEvent?: SourceEvent;
    }
  | {
      kind: 'item';
      id: string;
      roomId: string;
      request?: number;
      returnTo?: WorkReturn;
      suggestedFile?: FileVersion;
    };

export type WorkView = 'mine' | 'completed' | 'all';

interface Inspection {
  taskId: string;
  runId: string;
  fromItem?: boolean;
}

const pageSize = 20;

const views: Record<WorkView, Pick<WorkListQuery, 'scope' | 'view'>> = {
  mine: { scope: 'mine', view: 'active' },
  completed: { scope: 'mine', view: 'done' },
  all: { scope: 'team', view: 'all' },
};

// The mounted Work window owns selection, context, paging and draft-safe moves.
export function useWorkController({ desktop, window }: AppWindowProps) {
  const team = useTeam();
  const reads = useReadStore();
  const [view, setView] = useState<WorkView>(
    window.params.roomId ? 'all' : 'mine',
  );
  const [search, setSearch] = useState('');
  const [roomFilter, setRoomFilter] = useState(window.params.roomId ?? '');
  const [selection, setSelection] = useState<Selection>(
    window.params.workItemId
      ? { kind: 'item', id: window.params.workItemId, roomId: '' }
      : { kind: 'list' },
  );
  const [inspection, setInspection] = useState<Inspection>({
    taskId: '',
    runId: '',
  });
  const [cursor, setCursor] = useState('');
  const [previous, setPrevious] = useState<string[]>([]);
  const [actionError, setActionError] = useState('');
  const request = useRef(0);
  const appliedNavigation = useRef(0);
  const roomsRead = useRead<{ rooms: Room[] }>('/rooms');
  const rooms = roomsRead.data?.rooms ?? [];
  const listVisible = selection.kind === 'list' && !inspection.taskId;
  const home = listVisible && view === 'mine' && !cursor && !search;
  const defaultRoomId =
    roomFilter ||
    rooms.find((room) => room.name === 'general')?.id ||
    rooms[0]?.id ||
    '';
  const statusRead = useRead<WorkspaceStatus>('/workspace/status', {
    enabled: !listVisible || home,
  });
  const availability = statusRead.error
    ? { available: false, reason: statusRead.error, retry: statusRead.refresh }
    : statusRead.data;
  const taskRead = useRead<TaskSummary>(
    inspection.taskId ? taskSummaryPath(inspection.taskId) : null,
  );
  const task = taskRead.data?.task;
  const activeRoomId =
    selection.kind === 'list'
      ? home
        ? defaultRoomId
        : (task?.roomId ?? '')
      : selection.roomId;
  const taskMismatch =
    task &&
    selection.kind === 'item' &&
    Boolean(
      (selection.roomId && task.roomId !== selection.roomId) ||
      (task.workItemId && task.workItemId !== selection.id),
    );
  const inspectionReady = Boolean(task && activeRoomId && !taskMismatch);
  const membersRead = useRead<{ members: Agent[] }>(
    activeRoomId ? `/rooms/${encodeURIComponent(activeRoomId)}/members` : null,
  );
  const policiesRead = useRead<RoomPolicies>(
    activeRoomId ? roomPoliciesPath(activeRoomId) : null,
  );
  const context =
    membersRead.data && policiesRead.data
      ? {
          roomId: activeRoomId,
          members: membersRead.data.members,
          policies: policiesRead.data.policies,
        }
      : undefined;
  const room = rooms.find((item) => item.id === activeRoomId);
  const query = {
    ...views[view],
    ...(search ? { q: search } : {}),
    roomId: roomFilter,
    cursor,
  };
  const listRead = useRead<WorkListPage>(
    `/work-items?${new URLSearchParams({ ...query, limit: String(pageSize) })}`,
    { enabled: listVisible },
  );
  const listing = listRead.data;
  const finished = useRead<WorkListPage>(
    '/work-items?' +
      new URLSearchParams({
        scope: 'mine',
        view: 'done',
        roomId: roomFilter,
        cursor: '',
        limit: '3',
      }),
    { enabled: home && !listing?.hasMore },
  );

  function resetPage() {
    setCursor('');
    setPrevious([]);
  }

  async function move(action: () => void) {
    team.cancelNavigation();
    const teamRequest = team.getNavigationRevision();
    const expected = ++request.current;
    const activation = desktop.getActivationRevision();
    const saved = await flushPrivateDrafts();
    if (
      expected !== request.current ||
      teamRequest !== team.getNavigationRevision() ||
      activation !== desktop.getActivationRevision()
    )
      return;
    if (!saved) {
      setActionError(
        'A private draft could not be saved. Resolve its error before leaving.',
      );
      return;
    }
    setActionError('');
    action();
  }

  useEffect(() => {
    const intent = team.navigation;
    if (!intent || appliedNavigation.current === intent.revision) return;
    request.current++;
    if (intent.app !== 'work') return;
    const useDefaultRoom =
      intent.newWork &&
      !intent.roomId &&
      !intent.sourceMessage &&
      !intent.sourceEvent;
    if (useDefaultRoom && !roomsRead.data && !roomsRead.error) return;
    appliedNavigation.current = intent.revision;
    setActionError('');
    const roomId =
      intent.sourceMessage?.roomId ??
      intent.sourceEvent?.roomId ??
      intent.roomId ??
      (useDefaultRoom ? defaultRoomId : '');
    if (
      !intent.newWork &&
      !intent.workItemId &&
      !intent.taskId &&
      !intent.sourceMessage &&
      !intent.sourceEvent
    ) {
      setRoomFilter(roomId);
      setSearch('');
      setView(roomId ? 'all' : 'mine');
      setCursor('');
      setPrevious([]);
    }
    setInspection({ taskId: intent.taskId ?? '', runId: '' });
    if (intent.newWork || intent.sourceMessage || intent.sourceEvent) {
      setSelection((current) => ({
        kind: 'create',
        roomId,
        agentId: intent.agentId,
        request: intent.revision,
        returnTo: intent.returnTo,
        globalDraft:
          useDefaultRoom ||
          (Boolean(intent.agentId) &&
            (current.kind === 'create'
              ? current.globalDraft
              : current.kind === 'list' && !roomFilter)),
        sourceMessage: intent.sourceMessage,
        sourceEvent: intent.sourceEvent,
      }));
    } else if (intent.workItemId) {
      // Resolve the owning Room from the item rather than trusting a hint.
      setSelection((current) => ({
        kind: 'item',
        id: intent.workItemId!,
        roomId:
          current.kind === 'item' && current.id === intent.workItemId
            ? current.roomId
            : '',
        request: intent.revision,
        returnTo:
          intent.returnTo ??
          (current.kind === 'item' && current.id === intent.workItemId
            ? current.returnTo
            : undefined),
        suggestedFile: intent.suggestedFile,
      }));
    } else setSelection({ kind: 'list' });
  }, [
    team.navigation,
    roomFilter,
    defaultRoomId,
    roomsRead.data,
    roomsRead.error,
  ]);

  const unresolvedItem =
    selection.kind === 'item' && !selection.roomId ? selection.id : '';
  const itemRead = useRead<{ item: WorkItem }>(
    unresolvedItem ? workItemDetailPath(unresolvedItem) : null,
  );
  useEffect(() => {
    const item = itemRead.data?.item;
    if (!item) return;
    setSelection((current) =>
      current.kind === 'item' && current.id === item.id && !current.roomId
        ? { ...current, roomId: item.roomId }
        : current,
    );
  }, [itemRead.data]);

  const location =
    (listVisible ? undefined : room?.name) ??
    rooms.find((item) => item.id === roomFilter)?.name;
  useEffect(() => {
    desktop.setTitle(
      window.id,
      selection.kind === 'create'
        ? 'New Work'
        : selection.kind === 'project'
          ? `${location ? location + ' — ' : ''}My Work defaults`
          : location
            ? `${location} — Work`
            : 'Work',
    );
  }, [desktop, window.id, location, selection.kind]);
  useEffect(
    () =>
      desktop.beforeClose(window.id, async () => {
        team.cancelNavigation();
        request.current++;
        const revision = appliedNavigation.current;
        if (!(await flushPrivateDrafts())) return false;
        team.releaseNavigation(revision);
        return true;
      }),
    [desktop, window.id, team],
  );
  useEffect(
    () => () => {
      request.current++;
    },
    [],
  );

  function showList() {
    void move(() => {
      setSelection({ kind: 'list' });
      setInspection({ taskId: '', runId: '' });
    });
  }

  function selectItem(item: WorkListItem) {
    void move(() => {
      setSelection({ kind: 'item', id: item.id, roomId: item.roomId });
      setInspection({ taskId: '', runId: '' });
    });
  }

  function created(item: WorkItem, source: string, fromRoom: string) {
    reads.seed(workItemDetailPath(item.id), { item });
    setSelection((current) =>
      (current.kind === 'list' && home && fromRoom === defaultRoomId) ||
      (current.kind === 'create' &&
        current.roomId === fromRoom &&
        (current.sourceMessage?.id ?? current.sourceEvent?.id ?? 'manual') ===
          source)
        ? {
            kind: 'item',
            id: item.id,
            roomId: item.roomId,
            returnTo: current.kind === 'create' ? current.returnTo : undefined,
          }
        : current,
    );
    resetPage();
    team.refresh();
  }

  async function ask(run: Run | RunTimeline) {
    team.cancelNavigation();
    const teamRequest = team.getNavigationRevision();
    const expected = ++request.current;
    const activation = desktop.getActivationRevision();
    const current = () =>
      expected === request.current &&
      teamRequest === team.getNavigationRevision() &&
      activation === desktop.getActivationRevision();
    try {
      const fullRun = (await workspaceApi.run(run.id)).run;
      if (!current()) return;
      const message = await findRunReply(fullRun);
      if (!current()) return;
      if (!message) throw new Error('The Agent reply is not available yet.');
      await team.navigate({
        roomId: message.roomId,
        threadId: message.threadRootId,
        handoff: { message, run: fullRun },
      });
    } catch (error) {
      if (current())
        setActionError(
          error instanceof Error
            ? error.message
            : 'Could not open the Agent reply.',
        );
    }
  }

  return {
    team,
    selection,
    inspection,
    inspectionReady,
    rooms,
    roomFilter,
    view,
    roomsError: roomsRead.error,
    availability,
    activeRoomId,
    room,
    context,
    home,
    defaultRoomId,
    finished: finished.data,
    listing,
    error: listRead.error,
    actionError,
    search,
    find: (term: string) =>
      void move(() => {
        setSearch(term.trim());
        resetPage();
      }),
    pageKey: JSON.stringify([view, roomFilter, search, cursor]),
    pageStart: previous.length * pageSize,
    itemError: itemRead.error,
    contextError: membersRead.error || policiesRead.error,
    retryContext: () => {
      void membersRead.refresh();
      void policiesRead.refresh();
    },
    taskError: taskMismatch
      ? 'This collaboration belongs to another work item.'
      : itemRead.error || taskRead.error,
    refresh: () => {
      resetPage();
      team.refresh();
    },
    back: () => {
      const target = 'returnTo' in selection && selection.returnTo;
      if (!target) return showList();
      void move(() => {
        setSelection({ kind: 'list' });
        if (target === 'desktop') desktop.showDesktop();
        else desktop.openApp('inbox');
      });
    },
    backLabel:
      'returnTo' in selection && selection.returnTo === 'desktop'
        ? 'Back to Desktop'
        : selection.kind === 'item' && selection.returnTo === 'inbox'
          ? 'Back to Inbox'
          : 'Back to Work',
    createDocument:
      selection.kind === 'item' && room?.resourceId
        ? () =>
            void team.navigate({
              app: 'library',
              resourceId: room.resourceId,
              contextRoomId: selection.roomId,
              fromWorkId: selection.id,
              createDocument: true,
            })
        : undefined,
    selectItem,
    created,
    ask,
    changeView: (next: WorkView) =>
      void move(() => {
        setView(next);
        resetPage();
      }),
    changeRoom: (roomId: string) =>
      void move(() => {
        setRoomFilter(roomId);
        resetPage();
      }),
    projectSettings: () =>
      void move(() => {
        setSelection({
          kind: 'project',
          roomId: activeRoomId || defaultRoomId,
        });
        setInspection({ taskId: '', runId: '' });
      }),
    newWork: () =>
      void move(() => {
        const roomId = defaultRoomId;
        setSelection({
          kind: 'create',
          roomId,
          globalDraft: !roomFilter,
        });
        setInspection({ taskId: '', runId: '' });
      }),
    creationRoom: (roomId: string) =>
      void move(() =>
        setSelection((current) =>
          current.kind === 'create'
            ? { ...current, roomId, agentId: undefined }
            : current.kind === 'project'
              ? { ...current, roomId }
              : current,
        ),
      ),
    openTask: (taskId: string) =>
      void move(() => setInspection({ taskId, runId: '' })),
    viewProgress: (taskId: string, runId: string) =>
      void move(() => setInspection({ taskId, runId, fromItem: true })),
    inspectRun: (runId: string) =>
      void move(() => setInspection((current) => ({ ...current, runId }))),
    closeRun: () =>
      void move(() =>
        setInspection((current) =>
          current.fromItem
            ? { taskId: '', runId: '' }
            : { ...current, runId: '' },
        ),
      ),
    closeTask: () => void move(() => setInspection({ taskId: '', runId: '' })),
    previousPage: () =>
      void move(() => {
        setCursor(previous.at(-1) ?? '');
        setPrevious(previous.slice(0, -1));
      }),
    nextPage: () =>
      void move(() => {
        if (!listing?.hasMore) return;
        setPrevious([...previous, cursor]);
        setCursor(listing.nextCursor);
      }),
  };
}
