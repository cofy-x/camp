import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { request as readApi } from '../shared/api/http';
import {
  taskSummaryPath,
  type TaskSummary,
} from '../features/collaboration/api';
import { teamApi, type User } from './api';
import { useAccount } from './AuthContext';
import { flushPrivateDrafts } from './draftRegistry';
import { useRead, useReadStore } from '../shared/reads/useRead';
import type { Message, Reference, Run } from '../features/workspace/api';
import type { WorkspaceEvent } from '../shared/reads/invalidation';
import type { WorkSource } from '../features/source-events/api';
import type { FileVersion } from '../shared/content/fileVersion';
import type { AttentionPage } from '../features/attention/api';

export type WorkReturn = 'inbox' | 'desktop';

export type NavigationTarget =
  | {
      app?: 'workspace';
      roomId: string;
      messageId?: string;
      runId?: string;
      taskId?: string;
      workItemId?: string;
      reviewId?: string;
      reviewRevision?: number;
      reviewCommit?: string;
      threadId?: string;
      ruleSourceId?: string;
      reference?: Reference;
      handoff?: { message: Message; run?: Run };
    }
  | {
      app: 'work';
      roomId?: string;
      workItemId?: string;
      sourceMessage?: Message;
      sourceEvent?: WorkSource;
      newWork?: true;
      agentId?: string;
      returnTo?: WorkReturn;
      suggestedFile?: FileVersion;
    }
  | { app: 'inbox'; activity?: true }
  | {
      app: 'library';
      resourceId?: string;
      path?: string;
      contextRoomId?: string;
      commit?: string;
      compareCommit?: string;
      requestReview?: true;
      fromWorkId?: string;
      createDocument?: true;
    }
  | { app: 'agents'; agentId?: string }
  | { app: 'runners'; runnerId?: string; connect?: boolean; fromDesktop?: true }
  | {
      app: 'settings';
      section?: string;
      roomId?: string;
      fromDiscussion?: true;
    };

export type NavigationIntent = NavigationTarget & { revision: number };

interface TeamState {
  name: string;
  members: User[];
  unreadActivity: number | undefined;
  attention: AttentionPage | undefined;
  attentionError: string;
  retryAttention: () => void;
  reads: Record<string, number>;
  connection: 'connecting' | 'connected' | 'offline';
  navigation: NavigationIntent | null;
  navigate: (value: NavigationTarget) => Promise<boolean>;
  cancelNavigation: () => void;
  releaseNavigation: (revision: number) => void;
  getNavigationRevision: () => number;
  navigationError: string;
  refresh: () => void;
  readRoom: (roomId: string, seq: number) => void;
  readInbox: (id: string) => Promise<void>;
}

const TeamContext = createContext<TeamState | null>(null);

export function useTeam() {
  const state = useContext(TeamContext);
  if (!state) throw new Error('Team state is unavailable.');
  return state;
}

export function TeamProvider({
  children,
  openApp,
  getActivationRevision,
  initialCursor,
}: {
  children: ReactNode;
  openApp: (appId: string) => void;
  getActivationRevision: () => number;
  initialCursor: number;
}) {
  const { user, updateMemberRole } = useAccount();
  const store = useReadStore();
  const people = useRead<{ members: User[] }>('/team/members');
  const team = useRead<{ team: { name: string } }>('/team');
  const unread = useRead<{ unread: number }>('/me/inbox/unread');
  const responsibility = useRead<AttentionPage>('/attention?limit=20');
  const reading = useRead<{ reads: { roomId: string; seq: number }[] }>(
    '/me/room-reads',
  );
  const name = team.data?.team.name ?? 'Camp';
  const members = useMemo(() => people.data?.members ?? [], [people.data]);
  useEffect(() => {
    const current = members.find((member) => member.id === user.id);
    if (current) updateMemberRole(current);
  }, [members, user.id, updateMemberRole]);
  const unreadActivity = unread.data?.unread;
  const attention = responsibility.data;
  const attentionError = responsibility.error;
  const retryAttention = responsibility.refresh;
  const [reads, setReads] = useState<Record<string, number>>({});
  const [navigation, setNavigation] = useState<NavigationIntent | null>(null);
  const navigationRequest = useRef(0);
  const [navigationError, setNavigationError] = useState('');
  const [connection, setConnection] =
    useState<TeamState['connection']>('connecting');
  const cursor = useRef(initialCursor);
  const readPending = useRef(new Map<string, number>());
  const refresh = useCallback(() => store.invalidateAll(), [store]);
  const cancelNavigation = useCallback(() => {
    navigationRequest.current++;
  }, []);
  // A fresh window must not repeat a command from a window that was closed.
  const releaseNavigation = useCallback((revision: number) => {
    setNavigation((current) =>
      current?.revision === revision ? null : current,
    );
  }, []);
  const getNavigationRevision = useCallback(
    () => navigationRequest.current,
    [],
  );
  useEffect(() => {
    const page = reading.data;
    if (!page) return;
    setReads((current) =>
      Object.fromEntries(
        page.reads.map((item) => [
          item.roomId,
          Math.max(item.seq, current[item.roomId] ?? 0),
        ]),
      ),
    );
  }, [reading.data]);
  useEffect(() => {
    const source = new EventSource(
      `/api/workspace/events?after=${cursor.current}`,
    );
    let opened = false;
    let batch: WorkspaceEvent[] = [];
    let timer: ReturnType<typeof setTimeout> | undefined;
    let fallback: ReturnType<typeof setTimeout> | undefined;
    let delay = 5000;
    const recover = () => {
      store.invalidateAll();
      delay = Math.min(delay * 2, 60000);
      fallback = setTimeout(recover, delay);
    };
    source.onopen = () => {
      setConnection('connected');
      clearTimeout(fallback);
      fallback = undefined;
      delay = 5000;
      if (opened) store.invalidateAll();
      opened = true;
    };
    source.onerror = () => {
      setConnection('offline');
      if (!fallback) fallback = setTimeout(recover, delay);
    };
    source.addEventListener('workspace', (message: MessageEvent<string>) => {
      const next = JSON.parse(message.data) as WorkspaceEvent;
      if (next.id <= cursor.current) return;
      cursor.current = next.id;
      if (next.type === 'personal_read.updated' && next.entityId !== user.id)
        return;
      batch.push(next);
      if (!timer)
        timer = setTimeout(() => {
          timer = undefined;
          store.invalidate(batch);
          batch = [];
        }, 180);
    });
    return () => {
      source.close();
      clearTimeout(timer);
      clearTimeout(fallback);
    };
  }, [initialCursor, store, user.id]);
  const readRoom = useCallback((roomId: string, seq: number) => {
    if (seq <= (readPending.current.get(roomId) ?? 0)) return;
    readPending.current.set(roomId, seq);
    void teamApi
      .readRoom(roomId, seq)
      .then(() =>
        setReads((current) => ({
          ...current,
          [roomId]: Math.max(current[roomId] ?? 0, seq),
        })),
      )
      .catch(() => readPending.current.delete(roomId));
  }, []);
  const readInbox = useCallback(
    async (id: string) => {
      await teamApi.readInbox(id);
      await store.refresh('/me/inbox/unread');
    },
    [store],
  );
  const navigate = useCallback(
    async (value: NavigationTarget): Promise<boolean> => {
      const request = ++navigationRequest.current;
      const activation = getActivationRevision();
      const saved = await flushPrivateDrafts();
      if (
        request !== navigationRequest.current ||
        activation !== getActivationRevision()
      )
        return false;
      if (!saved) {
        setNavigationError(
          'A private draft could not be saved. Resolve its error before switching documents.',
        );
        return false;
      }
      let target = value;
      if (
        (!value.app || value.app === 'workspace') &&
        (value.workItemId || value.taskId)
      ) {
        // Activity and notification links may only carry the execution ID.
        try {
          const workItemId =
            value.workItemId ||
            (await readApi<TaskSummary>(taskSummaryPath(value.taskId!))).task
              .workItemId;
          if (!workItemId) throw new Error('Missing Work');
          target = { app: 'work', roomId: value.roomId, workItemId };
        } catch {
          if (
            request === navigationRequest.current &&
            activation === getActivationRevision()
          )
            setNavigationError(
              'Could not open the work for this session. Try again.',
            );
          return false;
        }
        if (
          request !== navigationRequest.current ||
          activation !== getActivationRevision()
        )
          return false;
      }
      setNavigationError('');
      setNavigation({ ...target, revision: request });
      openApp(target.app ?? 'workspace');
      return true;
    },
    [openApp, getActivationRevision],
  );
  const state = useMemo(
    () => ({
      name,
      members,
      unreadActivity,
      attention,
      attentionError,
      retryAttention,
      reads,
      connection,
      navigation,
      navigationError,
      navigate,
      cancelNavigation,
      releaseNavigation,
      getNavigationRevision,
      refresh,
      readRoom,
      readInbox,
    }),
    [
      name,
      members,
      unreadActivity,
      attention,
      attentionError,
      retryAttention,
      reads,
      connection,
      navigation,
      navigationError,
      navigate,
      cancelNavigation,
      releaseNavigation,
      getNavigationRevision,
      refresh,
      readRoom,
      readInbox,
    ],
  );
  return <TeamContext.Provider value={state}>{children}</TeamContext.Provider>;
}
