import { useLayoutEffect, useState } from 'react';
import { useTeam } from '../../team/TeamContext';
import { useRead, useReadPage } from '../../shared/reads/useRead';
import type { Resource } from '../library/resource';
import type { Agent, Message, Room, RunTimeline, WorkspaceStatus } from './api';
import { readStored, writeStored } from '../../shared/tabState';

interface MessageWindow {
  messages: Message[];
  through: number;
  hasOlder: boolean;
  hasNewer: boolean;
}

export interface ConversationTask {
  id: string;
  roomId: string;
  originMessageId: string;
  workItemId: string;
  status: string;
}

export function useWorkspace(onCatalogFallback: () => void) {
  const [roomId, setRoomId] = useState(() => readStored('room'));
  const [threadId, setThreadId] = useState(() => readStored('thread'));
  const { connection, refresh } = useTeam();
  const [pendingCatalog, setPendingCatalog] = useState('');
  const roomsRead = useRead<{ rooms: Room[] }>('/rooms');
  const agentsRead = useRead<{ agents: Agent[] }>('/agents');
  const resourcesRead = useRead<{ resources: Resource[] }>('/resources');
  const statusRead = useRead<WorkspaceStatus>('/workspace/status');
  const roomsDenied = Boolean(roomsRead.accessDenied);
  const rooms = roomsRead.data?.rooms ?? [];
  const room = rooms.find((item) => item.id === roomId);
  const roomReadsEnabled =
    !roomsDenied &&
    (!roomsRead.data || Boolean(room) || pendingCatalog === roomId);
  const membersRead = useRead<{ members: Agent[] }>(
    roomId ? `/rooms/${encodeURIComponent(roomId)}/members` : null,
    { enabled: roomReadsEnabled },
  );
  const resources = resourcesRead.data?.resources ?? [];
  const historyKey = `${roomId}:${threadId}`;
  const [positions, setPositions] = useState<Record<string, string>>({});
  const position = positions[historyKey] ?? readStored(`window:${historyKey}`);
  const path = roomId
    ? `/rooms/${encodeURIComponent(roomId)}/messages?${new URLSearchParams({ view: 'window', threadRootId: threadId })}${position ? `&${position}` : ''}`
    : null;
  const messagesRead = useReadPage<MessageWindow>(path, historyKey, {
    enabled: roomReadsEnabled,
  });
  const displayed = messagesRead.displayed;
  const page = displayed?.data;
  const messages = page?.messages ?? [];
  const messageIds = messages.map((message) => message.id).join(',');
  const activityRead = useRead<{
    items: RunTimeline[];
    tasks: ConversationTask[];
  }>(
    roomId && messageIds
      ? `/rooms/${encodeURIComponent(roomId)}/runs?${new URLSearchParams({ view: 'conversation', messageIds })}`
      : null,
    { enabled: roomReadsEnabled },
  );
  const runs = activityRead.data?.items ?? [];

  function selectWindow(value: string, key = historyKey) {
    setPositions((current) => ({ ...current, [key]: value }));
    writeStored(`window:${key}`, value);
  }

  function latest() {
    selectWindow('');
    if (!position) void messagesRead.refresh();
  }

  function pinWindow() {
    const last = messages.filter((message) => message.id !== threadId).at(-1);
    if (!position && last) selectWindow(`before=${last.seq + 1}`);
  }

  function historyPage(direction: 'earlier' | 'later') {
    const rows = messages.filter((message) => message.id !== threadId);
    const edge = direction === 'earlier' ? rows[0] : rows.at(-1);
    if (edge)
      selectWindow(
        `${direction === 'earlier' ? 'before' : 'after'}=${edge.seq}`,
      );
  }

  useLayoutEffect(() => {
    const page = roomsRead.data;
    if (!page) return;
    if (page.rooms.some((room) => room.id === roomId)) {
      setPendingCatalog('');
      return;
    }
    if (roomId && pendingCatalog === roomId) return;
    const selected = page.rooms[0]?.id ?? '';
    // Discard Room-specific views in the same update that selects the fallback.
    if (roomId) onCatalogFallback();
    setRoomId(selected);
    setThreadId('');
    writeStored('room', selected);
    writeStored('thread', '');
  }, [roomsRead.data, roomId, pendingCatalog, onCatalogFallback]);

  function selectConversation(nextRoom: string, nextThread = '', around = '') {
    if (around)
      selectWindow(
        new URLSearchParams({ around }).toString(),
        `${nextRoom}:${nextThread}`,
      );
    if (nextRoom === roomId && nextThread === threadId) return;
    setPendingCatalog(
      rooms.some((room) => room.id === nextRoom) ? '' : nextRoom,
    );
    setRoomId(nextRoom);
    setThreadId(nextThread);
    writeStored('room', nextRoom);
    writeStored('thread', nextThread);
  }

  function selectRoom(next: string) {
    selectConversation(next);
  }

  function selectThread(next: string) {
    selectConversation(roomId, next);
  }

  return {
    rooms,
    roomsDenied,
    roomReadsEnabled,
    agents: agentsRead.data?.agents ?? [],
    agentsDenied: Boolean(agentsRead.accessDenied),
    resources,
    status: statusRead.data ?? null,
    roomId,
    threadId,
    members: membersRead.data?.members ?? [],
    messages,
    runs,
    room,
    resource: resources.find((item) => item.id === room?.resourceId),
    error:
      messagesRead.error ||
      membersRead.error ||
      activityRead.error ||
      roomsRead.error ||
      agentsRead.error ||
      resourcesRead.error ||
      statusRead.error,
    connection,
    loading: roomsRead.loading,
    membersReady: Boolean(membersRead.data),
    membersFailed: Boolean(membersRead.error),
    conversationComplete: Boolean(
      page && displayed?.path === path && !page.hasNewer && !messagesRead.error,
    ),
    conversationReadSeq: page?.through ?? 0,
    conversationReady: Boolean(page),
    conversationFailed: Boolean(messagesRead.error),
    conversationTasks: activityRead.data?.tasks ?? [],
    history: {
      hasOlder: page?.hasOlder ?? false,
      hasNewer: page?.hasNewer ?? false,
      loading: messagesRead.loading || messagesRead.refreshing,
      anchored: Boolean(position),
      position: displayed?.path ?? '',
      earlier: () => historyPage('earlier'),
      later: () => historyPage('later'),
      latest,
      pin: pinWindow,
    },
    refresh,
    selectConversation,
    selectRoom,
    selectThread,
  };
}
