import type {
  GitHubDelivery,
  GitHubDeliverySpec,
} from '../github-delivery/api';
import { request } from '../../shared/api/http';
import type { FileVersion } from '../../shared/content/fileVersion';

export interface WorkBudget {
  maxEvaluations: number;
  maxTasks: number;
  maxModelRequests: number;
  maxActions: number;
  maxFollowUps: number;
}

export interface WorkRecovery {
  kind:
    | 'review_rule'
    | 'increase_allowance'
    | 'daily_limit'
    | 'renew_authorization'
    | 'review_activity'
    | 'review_execution'
    | 'reminder';
  message: string;
  sourceId?: string;
  taskId?: string;
}

export type CurrentWorkDecision =
  | {
      kind: 'question';
      id: string;
      text: string;
      options: string[];
    }
  | { kind: 'judgment' | 'completion'; text: string };

export interface WorkFilePage {
  manualFiles?: (FileVersion & {
    attachedByUserId: string;
    attachedByName: string;
    createdAt: string;
  })[];
  manualFilesBefore?: number;
}

export interface ScheduleInput {
  agentId: string;
  repeat: 'hourly' | 'daily' | 'weekly' | 'interval';
  intervalMinutes?: number;
  resumeAt: string;
  timeZone: string;
  runs: number;
  requestsPerRun: number;
}

export interface SchedulePreview {
  dates: string[];
  grant: string;
  agentName: string;
  access: 'read' | 'write';
  runnerName: string;
  model: string;
  expiresAt: string;
  maxTurns: number;
}

export interface WorkSchedule
  extends ScheduleInput, Omit<SchedulePreview, 'grant'> {
  waitingForFiles?: boolean;
  storageHold?: 'server' | 'runner';
  runnerId?: string;
  started: number;
  skipped: number;
  paused?: boolean;
  lastDueAt?: string;
  lastOutcome?: string;
}

export interface WorkItem extends WorkFilePage {
  archivedAt?: string;
  relatedWorkId?: string;
  schedule?: WorkSchedule;
  reminder?: {
    repeat: 'daily' | 'weekly';
    timeZone: string;
    dueAt: string;
    condition: string;
    paused?: boolean;
  };
  dispatchPaused?: boolean;
  completionWait?: 'work_result' | 'delivery';
  projectRevision?: number;
  githubDelivery?: GitHubDelivery;
  seq: number;
  id: string;
  roomId: string;
  ownerUserId: string;
  policyId?: string;
  goal: string;
  completionCriteria: string;
  completionMode: 'automatic' | 'human';
  status: string;
  workRecovery?: WorkRecovery;
  revision: number;
  activeTaskId?: string;
  currentDecision: CurrentWorkDecision | null;
  waitCondition?: string;
  expiresAt: string;
  dueAt?: string;
  execution?: {
    inputFiles?: FileVersion[];
    checkpoint?: {
      commit: string;
      acceptedAt: string;
      runId: string;
      runStatus: string;
      editCalls: number;
      commandCalls: number;
    };
    baselineCommit?: string;
    taskId: string;
    status: string;
    revision: number;
    summary: string;
    error: string;
    currentAgentName: string;
    activeRunId: string;
    waitingReason?: string;
    updatedAt: string;
  };
  result?: {
    taskId: string;
    summary: string;
    resourceId: string;
    commit: string;
    published: boolean;
    files: { path: string; status: string }[];
    filesLimited?: boolean;
  };
  budget: WorkBudget;
  usage: {
    evaluations: number;
    tasks: number;
    modelRequests: number;
    reservedModelRequests: number;
    actions: number;
    followUps: number;
    inputTokens?: number;
    outputTokens?: number;
    cacheReadTokens?: number;
    cacheCreationTokens?: number;
  };
  evidence: { eventId: string; kind: string; createdAt: string }[];
  decisions: {
    seq: number;
    id: string;
    kind: string;
    reason: string;
    reasonSource?: 'user' | 'system';
    actorKind: string;
    actorId: string;
    evaluationId?: string;
    policyRevision?: number;
    taskId?: string;
    evidenceIds: string[];
    createdAt: string;
  }[];
  tasks: {
    id: string;
    status: string;
    summary: string;
    createdAt: string;
  }[];
  timers: {
    id: string;
    dueAt: string;
    condition: string;
    status: string;
    eventId?: string;
  }[];
  actions: {
    id: string;
    kind: string;
    status: string;
    taskId?: string;
    deliveryId?: string;
    body: string;
    createdAt: string;
  }[];
  watches: { sourceId: string; threadKey: string; enabled: boolean }[];
  historyLimited?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface WorkItemInput {
  relatedWorkId?: string;
  references?: (FileVersion & { kind: 'file' })[];
  maxTurns?: number;
  readOnly?: boolean;
  projectRevision?: number;
  githubDelivery?: GitHubDeliverySpec;
  completionMode?: 'automatic' | 'human';
  requestId: string;
  goal: string;
  completionCriteria?: string;
  policyId?: string;
  policyRevision?: number;
  evidenceIds?: string[];
  expiresAt?: string;
  dueAt?: string;
  budget?: WorkBudget;
  start?: boolean;
  githubEventId?: string;
  follow?: boolean;
  sourceEventId?: string;
  messageId?: string;
  participantAgentIds?: string[];
  firstAgentId?: string;
}

export interface WorkItemDefaults {
  project?: ProjectSettings;
  budget: WorkBudget;
  expiresAt: string;
  participantAgentIds: string[];
  firstAgentId: string;
  execution: { maxTurns: number; maxModelRequests: number };
}

export interface ProjectSettings {
  roomId: string;
  revision: number;
  enabled: boolean;
  participantAgentIds: string[];
  firstAgentId: string;
  budget: WorkBudget;
  completionMode: 'automatic' | 'human';
  githubDelivery?: GitHubDeliverySpec;
  ruleId?: string;
  ruleRevision?: number;
}

export type WorkActionName =
  | 'archive'
  | 'unarchive'
  | 'schedule'
  | 'pause_schedule'
  | 'resume_schedule'
  | 'end_schedule'
  | 'pause_reminder'
  | 'resume_reminder'
  | 'next_reminder'
  | 'end_reminder'
  | 'pause'
  | 'resume'
  | 'input'
  | 'repair_delivery'
  | 'retry_delivery'
  | 'completion'
  | 'start'
  | 'answer'
  | 'answer_continue'
  | 'wait'
  | 'complete'
  | 'stop'
  | 'delegate'
  | 'attach'
  | 'attach_file'
  | 'follow'
  | 'unfollow'
  | 'authorize';

export interface WorkActionInput {
  schedule?: ScheduleInput & { grant: string };
  inputFiles?: FileVersion[];
  baselineCommit?: string;
  file?: FileVersion;
  deliveryRevision?: number;
  completionMode?: 'automatic' | 'human';
  completionCriteria?: string;
  requestId: string;
  revision: number;
  comment?: string;
  content?: string;
  questionId?: string;
  participantAgentIds?: string[];
  firstAgentId?: string;
  evidenceIds?: string[];
  sourceEventId?: string;
  sourceId?: string;
  threadKey?: string;
  follow?: boolean;
  waitCondition?: string;
  resumeAt?: string;
  repeat?: 'daily' | 'weekly';
  timeZone?: string;
  policyId?: string;
  policyRevision?: number;
  budget?: WorkBudget;
  expiresAt?: string;
  dueAt?: string;
}

export type WorkItemSummary = Pick<
  WorkItem,
  | 'id'
  | 'goal'
  | 'completionCriteria'
  | 'status'
  | 'revision'
  | 'activeTaskId'
  | 'waitCondition'
  | 'currentDecision'
  | 'budget'
  | 'usage'
  | 'expiresAt'
> & {
  recentTasks?: WorkItem['tasks'];
  recentDecisions?: WorkItem['decisions'];
  actions?: WorkItem['actions'];
  contextLimited?: boolean;
  actionsLimited?: boolean;
};

export type WorkListItem = Pick<
  WorkItem,
  | 'archivedAt'
  | 'schedule'
  | 'completionWait'
  | 'currentDecision'
  | 'githubDelivery'
  | 'workRecovery'
  | 'seq'
  | 'id'
  | 'roomId'
  | 'ownerUserId'
  | 'goal'
  | 'status'
  | 'revision'
  | 'dueAt'
  | 'activeTaskId'
  | 'dispatchPaused'
  | 'execution'
  | 'result'
  | 'createdAt'
  | 'updatedAt'
> & { roomName: string; needsYou: boolean };

export interface WorkListPage {
  items: WorkListItem[];
  nextCursor: string;
  hasMore: boolean;
}

export interface WorkListQuery {
  view:
    | 'active'
    | 'scheduled'
    | 'needs_you'
    | 'done'
    | 'archived'
    | 'all'
    | 'followable';
  scope: 'mine' | 'team';
  roomId: string;
  cursor: string;
}

const id = encodeURIComponent;

export const workItemDetailPath = (itemId: string) =>
  `/work-items/${id(itemId)}?view=current`;

export const workItemsApi = {
  previewSchedule: (item: WorkItem, input: ScheduleInput) => {
    const query = new URLSearchParams({ revision: String(item.revision) });
    for (const [name, value] of Object.entries(input))
      if (value !== undefined) query.set(name, String(value));
    return request<SchedulePreview>(
      `/work-items/${id(item.id)}/schedule-preview?${query}`,
    );
  },
  create: (roomId: string, value: WorkItemInput) =>
    request<{ item: WorkItem }>(`/rooms/${id(roomId)}/work-items`, {
      method: 'POST',
      json: value,
    }),
  act: (itemId: string, action: WorkActionName, value: WorkActionInput) =>
    request<{ item: WorkItem }>(
      `/work-items/${id(itemId)}/actions/${id(action)}`,
      { method: 'POST', json: value },
    ),
  receipt: (requestId: string) =>
    request<{ item: WorkItem }>(`/work-item-requests/${id(requestId)}`),
  cancelReceipt: (requestId: string) =>
    request<{ cancelled: boolean }>(
      `/work-item-requests/${id(requestId)}/cancel`,
      { method: 'POST', json: {} },
    ),
};

export const workStatus: Record<string, string> = {
  open: 'Open',
  running: 'Working',
  waiting: 'Waiting',
  waiting_for_person: 'Needs your judgment',
  needs_attention: 'Needs attention',
  completed: 'Completed',
  cancelled: 'Cancelled',
  stopping: 'Stopping',
};

export const decisionLabel: Record<string, string> = {
  create: 'Work item created',
  execute: 'Delegate to AI',
  wait: 'Wait for evidence',
  request_judgment: 'Request judgment',
  ignore: 'Ignore evidence',
  complete: 'Complete work item',
  cancel: 'Cancel work item',
  evidence: 'Add evidence',
  attach_file: 'Attach shared file',
  answer: 'Record judgment',
  follow: 'Follow conversation',
  unfollow: 'Stop following conversation',
  authorize: 'Change allowance',
  allowance_released: 'Release unused allowance',
};

export interface WorkActivity {
  seq: number;
  id: string;
  kind: string;
  content: string;
  taskId: string;
  createdAt: string;
}
