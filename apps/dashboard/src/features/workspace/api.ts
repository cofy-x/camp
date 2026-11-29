import { request } from '../../shared/api/http';

export type RunStatus =
  | 'queued'
  | 'preparing'
  | 'running'
  | 'checking'
  | 'cancelling'
  | 'succeeded'
  | 'failed'
  | 'cancelled'
  | 'interrupted';

export interface Agent {
  ownerUserId?: string;
  preferredRunnerId?: string;
  id: string;
  name: string;
  handle: string;
  icon: string;
  avatar: string;
  instructions: string;
  access: 'read' | 'write';
  enabled: boolean;
  revision: number;
  createdAt: string;
  updatedAt: string;
}

// Existing frozen execution records predate the avatar catalog.
export type AgentSnapshot = Omit<Agent, 'avatar'> & { avatar?: string };

export interface Room {
  id: string;
  name: string;
  description: string;
  resourceId: string;
  defaultAgentId: string;
  runnerId?: string;
  runnerRevision?: number;
  activitySeq: number;
  lastMessageSeq: number;
  createdAt: string;
  updatedAt: string;
}

export interface EnvironmentCheck {
  name: string;
  script?: string;
  arguments?: string[];
  directory?: string;
}

export interface Environment {
  kind?: 'node' | 'command';
  nodeVersion?: string;
  packageManager?: string;
  checks?: EnvironmentCheck[] | null;
}

export interface Resource {
  id: string;
  name: string;
  sourcePath: string;
  currentCommit: string;
  environment: Environment | null;
  revision: number;
  createdAt: string;
  updatedAt: string;
}

export interface ReferenceInput {
  kind: 'message' | 'file';
  messageId?: string;
  resourceId?: string;
  commit?: string;
  path?: string;
}

export interface Reference extends ReferenceInput {
  title: string;
  origin?: 'upload' | 'runner';
  author?: string;
  content?: string;
  createdAt?: string;
  threadRootId?: string;
  truncated?: boolean;
  size?: number;
  sourceRunId?: string;
  sourceRunnerId?: string;
  sourceImportId?: string;
  sourceStatus?: string;
  published?: boolean;
  resultCommit?: string;
  checks?: string;
}

export interface Message {
  workOrigin?: { workItemId: string };
  taskId?: string;
  reviewId?: string;
  id: string;
  roomId: string;
  threadRootId: string;
  authorKind: 'user' | 'agent' | 'system';
  authorUserId: string;
  authorName: string;
  agentId: string;
  runId: string;
  content: string;
  requestId: string;
  references: Reference[];
  seq: number;
  createdAt: string;
  updatedAt: string;
}

export interface CheckResult {
  name: string;
  command: string;
  status: string;
  exitCode: number | null;
  output: string;
  startedAt: string;
  finishedAt: string;
}

export interface Run {
  taskId?: string;
  inputCommit?: string;
  checksDeferred?: boolean;
  id: string;
  roomId: string;
  threadRootId: string;
  originMessageId: string;
  agentId: string;
  resourceId: string;
  runnerId?: string;
  runnerName?: string;
  attemptId?: string;
  waitingReason?: string;
  prompt: string;
  references: Reference[];
  status: RunStatus;
  createdAt: string;
  updatedAt: string;
  finishedAt: string;
  error: string;
  output: string;
  sessionId: string;
  sessionMode: string;
  baselineCommit: string;
  resultCommit: string;
  agentSnapshot: AgentSnapshot;
  environment: Environment | null;
  checks: CheckResult[] | null;
  files: {
    path: string;
    status: 'added' | 'modified' | 'deleted';
    before: string;
    after: string;
  }[];
  exitCode: number | null;
  testExitCode: number | null;
  maxTokens: number;
  maxSteps: number;
  timeoutSeconds: number;
  sessionGeneration: number;
  published: boolean;
}

// Discussion uses metadata only. Execution output, frozen inputs and complete
// file contents remain behind the explicit Run details read.
export type RunTimeline = Pick<
  Run,
  | 'id'
  | 'roomId'
  | 'threadRootId'
  | 'originMessageId'
  | 'agentId'
  | 'resourceId'
  | 'runnerId'
  | 'runnerName'
  | 'taskId'
  | 'status'
  | 'createdAt'
  | 'updatedAt'
  | 'finishedAt'
  | 'waitingReason'
  | 'error'
  | 'resultCommit'
  | 'published'
  | 'checksDeferred'
  | 'testExitCode'
  | 'sessionMode'
  | 'sessionGeneration'
> & {
  agentSnapshot: Pick<AgentSnapshot, 'id' | 'name' | 'avatar' | 'access'>;
  environment: { checks?: Pick<EnvironmentCheck, 'name'>[] | null } | null;
  checks: Pick<CheckResult, 'name' | 'status' | 'exitCode'>[] | null;
  files: Pick<Run['files'][number], 'path' | 'status'>[];
  fileCount?: number;
  filesLimited?: boolean;
};

export interface RunEvent {
  runId: string;
  seq: number;
  type: string;
  text: string;
  createdAt: string;
}

export interface RunActivityItem {
  seq: number;
  type: string;
  name: string;
  detail: string;
  createdAt: string;
}

export interface RunActivityWindow {
  items: RunActivityItem[];
  through: number;
  hasOlder: boolean;
  hasNewer: boolean;
}

export interface WorkspaceEvent {
  id: number;
  type: string;
  roomId: string;
  entityId: string;
  workItemId?: string;
  createdAt: string;
}

export interface WorkspaceStatus {
  agentStates?: Record<string, RunStatus>;
  available: boolean;
  reason: string;
  budget: { maxTokens: number; maxSteps: number; timeoutSeconds: number };
  maxConcurrent: number;
}

export interface SendInput {
  requestId: string;
  runnerRevision?: number;
  content: string;
  threadRootId?: string;
  recipientAgentIds?: string[];
  postOnly?: boolean;
  references?: ReferenceInput[];
}

export const statusLabel: Record<RunStatus, string> = {
  queued: 'Queued',
  preparing: 'Preparing',
  running: 'Working',
  checking: 'Checking',
  cancelling: 'Stopping',
  succeeded: 'Completed',
  failed: 'Failed',
  cancelled: 'Cancelled',
  interrupted: 'Interrupted',
};

export function isActiveRun(run: Pick<Run, 'status'>) {
  return ['queued', 'preparing', 'running', 'checking', 'cancelling'].includes(
    run.status,
  );
}

const id = encodeURIComponent;

export const workspaceApi = {
  rooms: (signal?: AbortSignal) =>
    request<{ rooms: Room[] }>('/rooms', { signal }),
  agents: (signal?: AbortSignal) =>
    request<{ agents: Agent[] }>('/agents', { signal }),
  createRoom: (name: string, requestId: string) =>
    request<{ room: Room }>('/rooms', {
      method: 'POST',
      json: { name, description: '', requestId },
    }),
  renameRoom: (
    roomId: string,
    name: string,
    expectedUpdatedAt: string,
    requestId: string,
  ) =>
    request<{ room: Room }>(`/rooms/${id(roomId)}`, {
      method: 'PATCH',
      json: { name, expectedUpdatedAt, requestId },
    }),
  roomNameReceipt: (requestId: string) =>
    request<{ room: Room }>(`/room-requests/${id(requestId)}`),
  membership: (roomId: string, agentId: string, join: boolean) =>
    request<{ ok: boolean }>(
      `/rooms/${id(roomId)}/members/${id(agentId)}`,
      join ? { method: 'PUT', json: {} } : { method: 'DELETE' },
    ),
  createRoomAgent: (roomId: string, agent: Partial<Agent>) =>
    request<{ agent: Agent }>(`/rooms/${id(roomId)}/agents`, {
      method: 'POST',
      json: {
        name: agent.name,
        handle: agent.handle,
        icon: agent.icon,
        avatar: agent.avatar,
        instructions: agent.instructions,
        access: agent.access,
        enabled: agent.enabled,
        preferredRunnerId: agent.preferredRunnerId,
      },
    }),
  saveAgent: (agent: Partial<Agent>) =>
    request<{ agent: Agent }>(
      agent.id ? `/agents/${id(agent.id)}` : '/agents',
      {
        method: agent.id ? 'PATCH' : 'POST',
        json: {
          name: agent.name,
          handle: agent.handle,
          icon: agent.icon,
          avatar: agent.avatar,
          instructions: agent.instructions,
          access: agent.access,
          enabled: agent.enabled,
          preferredRunnerId: agent.preferredRunnerId,
          revision: agent.id ? agent.revision : undefined,
        },
      },
    ),
  messages: (
    roomId: string,
    threadRootId: string,
    after: number,
    signal?: AbortSignal,
  ) =>
    request<{ messages: Message[] }>(
      `/rooms/${id(roomId)}/messages?threadRootId=${id(threadRootId)}&after=${after}`,
      { signal },
    ),
  message: (roomId: string, messageId: string, signal?: AbortSignal) =>
    request<{ message: Message }>(
      `/rooms/${id(roomId)}/messages/${id(messageId)}`,
      { signal },
    ),
  send: (roomId: string, input: SendInput) =>
    request<{ message: Message; runs: Run[]; replayed: boolean }>(
      `/rooms/${id(roomId)}/messages`,
      { method: 'POST', json: input },
    ),
  upload: (
    roomId: string,
    requestId: string,
    file: File,
    signal?: AbortSignal,
  ) => {
    const body = new FormData();
    body.append('requestId', requestId);
    body.append('file', file);
    return request<{ reference: Reference }>(`/rooms/${id(roomId)}/uploads`, {
      method: 'POST',
      body,
      signal,
    });
  },
  uploadReceipt: (roomId: string, requestId: string, signal?: AbortSignal) =>
    request<{ reference: Reference }>(
      `/rooms/${id(roomId)}/uploads/${id(requestId)}`,
      { signal },
    ),
  run: (runId: string, signal?: AbortSignal) =>
    request<{ run: Run }>(`/runs/${id(runId)}`, { signal }),
  runSummary: (runId: string, signal?: AbortSignal) =>
    request<{ run: RunTimeline }>(`/runs/${id(runId)}?view=summary`, {
      signal,
    }),
  runReply: (runId: string, signal?: AbortSignal) =>
    request<{ message: Message | null }>(`/runs/${id(runId)}/reply`, {
      signal,
    }),
  events: (runId: string, after: number, signal?: AbortSignal) =>
    request<{ events: RunEvent[] }>(
      `/runs/${id(runId)}/events?after=${after}`,
      { signal },
    ),
  cancel: (runId: string) =>
    request<{ run: Run }>(`/runs/${id(runId)}/cancel`, {
      method: 'POST',
      json: {},
    }),
  importResource: (name: string, path: string) =>
    request<{ resource: Resource }>('/resources', {
      method: 'POST',
      json: { name, path },
    }),
  resource: (resourceId: string, signal?: AbortSignal) =>
    request<{ resource: Resource }>(`/resources/${id(resourceId)}`, { signal }),
  saveResource: (
    resourceId: string,
    value: {
      expectedRevision: number;
      name?: string;
      environment?: Environment | null;
    },
  ) =>
    request<{ resource: Resource }>(`/resources/${id(resourceId)}`, {
      method: 'PATCH',
      json: value,
    }),
  fileURL: (resourceId: string, path: string, commit: string) =>
    `/api/resources/${id(resourceId)}/file?path=${id(path)}&commit=${id(commit)}`,
  patchURL: (runId: string) => `/api/runs/${id(runId)}/patch`,
};
