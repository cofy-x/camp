import { useState } from 'react';
import { useReadPage } from '../../shared/reads/useRead';
import type { TaskListItem } from './api';

export function useTasks(roomId: string, enabled: boolean, attention = false) {
  const [positions, setPositions] = useState<Record<string, string[]>>({});
  const cursors = positions[roomId] ?? [''];
  const query = useReadPage<{ tasks: TaskListItem[]; nextCursor: string }>(
    roomId
      ? `/rooms/${encodeURIComponent(roomId)}/tasks?${new URLSearchParams({ view: 'page', cursor: cursors.at(-1) ?? '', ...(attention ? { attention: '1' } : {}) })}`
      : null,
    `${roomId}:${attention}`,
    { enabled },
  );
  return {
    tasks: query.displayed?.data.tasks ?? [],
    error: query.error,
    loading: query.loading,
    refresh: query.refresh,
    hasOlder: Boolean(query.data?.nextCursor),
    hasNewer: Boolean(query.displayed && cursors.length > 1),
    older: () => {
      if (query.data?.nextCursor)
        setPositions((current) => ({
          ...current,
          [roomId]: [...cursors, query.data!.nextCursor],
        }));
    },
    newer: () =>
      setPositions((current) => ({
        ...current,
        [roomId]: cursors.slice(0, -1),
      })),
    latest: () => {
      setPositions((current) => ({ ...current, [roomId]: [''] }));
    },
  };
}
