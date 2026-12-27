import type { DesktopLayout } from '@cofy-x/camp-platinum';
import type { FileVersion } from '../shared/content/fileVersion';
import type { Preferences } from '../features/appearance/preferences';
import { request } from '../shared/api/http';

export interface Bootstrap {
  workspaceEventCursor: number;
  preferences: Preferences;
  layout: DesktopLayout | null;
}

interface DesktopWork {
  roomId: string;
  roomName: string;
  goal: string;
}

export type DesktopResult = DesktopWork & {
  workItemId: string;
  createdAt: string;
} & (
    | { source: 'report'; summary: string }
    | ({ source: 'attachment' | 'agent' } & FileVersion)
  );

export interface DesktopOverview {
  runningCount: number;
  running: (DesktopWork & {
    id: string;
    status: 'queued' | 'running' | 'publishing' | 'paused' | 'pausing';
    agentName?: string;
    updatedAt: string;
  })[];
  recentResults: DesktopResult[];
}

let browserId: string | undefined;

function getClientId(): string {
  if (browserId) return browserId;
  try {
    const key = 'platinum-browser-id';
    browserId = localStorage.getItem(key) || crypto.randomUUID();
    localStorage.setItem(key, browserId);
  } catch {
    browserId = crypto.randomUUID();
  }
  return browserId;
}

export const desktopApi = {
  bootstrap: () =>
    request<Bootstrap>(
      `/bootstrap?clientId=${encodeURIComponent(getClientId())}`,
    ),
  health: () => request('/health'),
  layout: (layout: DesktopLayout) =>
    request<{ ok: boolean }>('/layout', {
      method: 'PUT',
      json: { clientId: getClientId(), layout },
      keepalive: true,
    }),
};
