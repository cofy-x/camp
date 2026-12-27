import type { SourceEvent, AssessmentOutcome } from '../source-events/api';
import { request } from '../../shared/api/http';
import type { WorkBudget, WorkItemSummary } from '../workitems/api';
import type { Memory } from '../memory/api';

export interface AutomationPolicy {
  id: string;
  roomId: string;
  sourceId: string;
  revision: number;
  ownerUserId: string;
  enabled: boolean;
  mode: 'observe' | 'auto';
  rules: string;
  roomPostPrefix?: string;
  allowedActorIds: string[];
  participantAgentIds: string[];
  firstAgentId: string;
  maxTurns: number;
  maxModelRequests: number;
  itemBudget?: WorkBudget;
  dailyEvaluations: number;
  dailyTasks: number;
  allowAnswers: boolean;
  allowComments: boolean;
  credentialConfigured: boolean;
  commentActorId?: number;
  startAfter: number;
}

export type PolicyValues = Pick<
  AutomationPolicy,
  | 'enabled'
  | 'mode'
  | 'rules'
  | 'roomPostPrefix'
  | 'allowedActorIds'
  | 'participantAgentIds'
  | 'firstAgentId'
  | 'maxTurns'
  | 'maxModelRequests'
  | 'itemBudget'
  | 'dailyEvaluations'
  | 'dailyTasks'
  | 'allowAnswers'
  | 'allowComments'
>;

export type ContextKind = 'work-items' | 'memories';

export interface EvaluationContextPage<K extends ContextKind> {
  items: (K extends 'work-items' ? WorkItemSummary : Memory)[];
  nextAfter: number;
  hasMore: boolean;
  total: number;
  contextLimited?: boolean;
}

export interface Evaluation {
  id: string;
  status: string;
  policy: AutomationPolicy;
  events: SourceEvent[];
  tasks: { id: string; goal: string; status: string; revision: number }[];
  workItems?: WorkItemSummary[];
  memories?: Memory[];
  workItemsOmitted?: boolean;
  memoriesOmitted?: boolean;
  totalWorkItems?: number;
  totalMemories?: number;
  contextLimited?: boolean;
  modelRevision: string;
  totalTasks: number;
  tasksOmitted: boolean;
  assessment?: {
    outcome: AssessmentOutcome;
    goal?: string;
    reason: string;
    workItemId?: string;
    completionCriteria?: string;
    waitCondition?: string;
    resumeAt?: string;
    question?: string;
  } | null;
  createdAt: string;
}

export interface Subscription {
  id: string;
  taskId: string;
  sourceId: string;
  threadKey: string;
  enabled: boolean;
  revision: number;
}

export interface Delivery {
  attempts?: {
    revision?: number;
    actorId: number;
    startedAt?: string;
    outcome?: 'sending' | 'sent' | 'failed' | 'unknown';
  }[];
  receipts?: { commentId: number; actorId: number; url: string }[];
  receiptScanLimited?: boolean;
  withdrawn?: boolean;
  id: string;
  taskId: string;
  sourceId: string;
  policyId: string;
  revision: number;
  repository: string;
  repositoryId: number;
  number: number;
  body: string;
  marker: string;
  questionId?: string;
  status: string;
  reason?: string;
  commentId?: number;
  url?: string;
  createdAt: string;
}

export interface AutomationReceipt {
  kind: string;
  policy?: AutomationPolicy;
  delivery?: Delivery;
  subscription?: Subscription;
  credentialConfigured?: boolean;
}

const id = encodeURIComponent;

export function evaluationContextPath(
  evaluationId: string,
  kind: ContextKind,
  after: number,
) {
  return `/automation-evaluations/${id(evaluationId)}/context/${kind}?after=${after}&limit=10`;
}

export interface RoomPolicies {
  policies: AutomationPolicy[];
}

export function roomPoliciesPath(roomId: string) {
  return `/rooms/${id(roomId)}/automation-policies`;
}

export const automationApi = {
  savePolicy: (
    room: string,
    source: string,
    value: PolicyValues & { requestId: string; revision: number },
  ) =>
    request<{ policy: AutomationPolicy }>(
      `${roomPoliciesPath(room)}/${id(source)}`,
      { method: 'PUT', json: value },
    ),
  receipt: (requestId: string) =>
    request<AutomationReceipt>(`/automation-requests/${id(requestId)}`),
  cancelReceipt: (requestId: string) =>
    request<AutomationReceipt>(`/automation-requests/${id(requestId)}/cancel`, {
      method: 'POST',
      json: {},
    }),
  saveSubscription: (
    task: string,
    value: Pick<
      Subscription,
      'sourceId' | 'threadKey' | 'revision' | 'enabled'
    > & {
      requestId: string;
    },
  ) =>
    request<AutomationReceipt>(`/tasks/${id(task)}/subscriptions`, {
      method: 'PUT',
      json: value,
    }),
  deliveryAction: (
    delivery: string,
    action: 'reconcile' | 'resend',
    value: { requestId: string; revision: number },
  ) =>
    request<AutomationReceipt>(
      `/automation-deliveries/${id(delivery)}/${action}`,
      { method: 'POST', json: value },
    ),
  credential: (
    source: string,
    value: {
      requestId: string;
      revision: number;
      token: string;
      actorId: number;
    },
  ) =>
    request<AutomationReceipt>(
      `/github-sources/${id(source)}/comment-credential`,
      { method: 'PUT', json: value },
    ),
};
