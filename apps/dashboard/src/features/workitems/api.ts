import type {
  GitHubDelivery,
  GitHubDeliverySpec,
} from '../github-delivery/api';
import { request } from '../../shared/api/http';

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
      kind: 'task';
      id: string;
      text: string;
      options: string[];
      taskId: string;
      taskRevision: number;
    }
  | { kind: 'judgment' | 'completion'; text: string };

export interface WorkItem {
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
  completionMode?: 'automatic' | 'human' | 'criteria';
  status: string;
  workRecovery?: WorkRecovery;
  revision: number;
  activeTaskId?: string;
  question?: string;
  questionKind?: string;
  currentDecision?: CurrentWorkDecision | null;
  waitCondition?: string;
  deadline: string;
  expiresAt?: string;
  dueAt?: string;
  execution?: {
    taskId: string;
    status: string;
    revision: number;
    summary: string;
    error: string;
    question?: { id: string; text: string; options: string[]; answer: string };
    currentAgentName: string;
    activeRunId: string;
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
  projectRevision?: number;
  githubDelivery?: GitHubDeliverySpec;
  completionMode?: 'automatic' | 'human';
  requestId: string;
  goal: string;
  completionCriteria?: string;
  policyId?: string;
  policyRevision?: number;
  evidenceIds?: string[];
  deadline?: string;
  expiresAt?: string;
  dueAt?: string;
  budget?: WorkBudget;
  start?: boolean;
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
  | 'follow'
  | 'unfollow'
  | 'authorize';

export interface WorkActionInput {
  deliveryRevision?: number;
  completionMode?: 'automatic' | 'human';
  completionCriteria?: string;
  requestId: string;
  revision: number;
  comment?: string;
  content?: string;
  taskId?: string;
  taskRevision?: number;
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
  | 'question'
  | 'currentDecision'
  | 'budget'
  | 'usage'
  | 'deadline'
> & {
  recentTasks?: WorkItem['tasks'];
  recentDecisions?: WorkItem['decisions'];
  actions?: WorkItem['actions'];
  contextLimited?: boolean;
  actionsLimited?: boolean;
};

export interface WorkItemOperation {
  budget?: WorkBudget;
  deadline?: string;
  requestId: string;
  revision: number;
  kind: string;
  reason: string;
  evidenceIds?: string[];
  waitCondition?: string;
  resumeAt?: string;
  question?: string;
  sourceId?: string;
  threadKey?: string;
  participantAgentIds?: string[];
  firstAgentId?: string;
}

export type WorkListItem = Pick<
  WorkItem,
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
  | 'question'
  | 'questionKind'
  | 'activeTaskId'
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
  view: 'active' | 'needs_you' | 'done' | 'all';
  scope: 'mine' | 'team';
  roomId: string;
  cursor: string;
}

const id = encodeURIComponent;

export const workItemDetailPath = (itemId: string) =>
  `/work-items/${id(itemId)}?view=current`;

export const workItemsApi = {
  create: (roomId: string, value: WorkItemInput) =>
    request<{ item: WorkItem }>(`/rooms/${id(roomId)}/work-items`, {
      method: 'POST',
      json: value,
    }),
  decide: (itemId: string, value: WorkItemOperation) =>
    request<{ item: WorkItem }>(`/work-items/${id(itemId)}/decisions`, {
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
  execute: 'Start collaboration',
  wait: 'Wait for evidence',
  request_judgment: 'Request judgment',
  ignore: 'Ignore evidence',
  complete: 'Complete work item',
  cancel: 'Cancel work item',
  evidence: 'Add evidence',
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
