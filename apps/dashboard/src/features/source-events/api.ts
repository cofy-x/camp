import { useRead } from '../../shared/reads/useRead';

export interface SourceEvent {
  seq: number;
  id: string;
  roomId: string;
  sourceId: string;
  threadKey: string;
  kind: string;
  actorId: string;
  actorLogin: string;
  actorKind: string;
  messageId?: string;
  externalEventId?: string;
  repository?: string;
  repositoryId?: number;
  number?: number;
  content: string;
  occurredAt: string;
  status: string;
  reason?: string;
  evaluationId?: string;
  taskId?: string;
  workItemId?: string;
  feishu?: {
    eventId: string;
    appId: string;
    tenantKey: string;
    chatId: string;
    messageId: string;
    threadId: string;
    actorOpenId: string;
  };
  policyRevision?: number;
  preview?: string;
  assessmentOutcome?: AssessmentOutcome;
  assessmentReason?: string;
}

export type WorkSource = Pick<
  SourceEvent,
  'id' | 'roomId' | 'preview' | 'content' | 'sourceId' | 'threadKey'
> & {
  githubEventId?: string;
};

export type AssessmentOutcome =
  | 'execute'
  | 'wait'
  | 'request_judgment'
  | 'complete'
  | 'ignore'
  | 'unavailable';

export interface SourceEventPage {
  items: AutomationActivityItem[];
  through: number;
  nextAfter: number | null;
  nextBefore?: number | null;
  hasMore: boolean;
}

export interface AutomationActivityItem extends SourceEvent {
  relatedWorkItemId?: string;
}

export interface ActivityCursor {
  before?: number;
  through?: number;
}

export function roomActivityPath(
  roomId: string,
  cursor: ActivityCursor,
  sourceId = '',
) {
  const query = new URLSearchParams({ direction: 'desc', limit: '20' });
  if (cursor.before !== undefined) query.set('before', String(cursor.before));
  if (cursor.through !== undefined)
    query.set('through', String(cursor.through));
  if (sourceId) query.set('sourceId', sourceId);
  return `/rooms/${encodeURIComponent(roomId)}/automation-events?${query}`;
}

export function useSourceEvent(id: string, enabled: boolean) {
  return useRead<{ event: SourceEvent }>(
    `/automation-events/${encodeURIComponent(id)}`,
    { enabled },
  );
}
