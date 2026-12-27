import { useState } from 'react';
import { Button } from '@cofy-x/camp-platinum';
import { githubApi } from '../github/api';
import {
  useSourceEvent,
  type AutomationActivityItem,
  type SourceEvent,
} from '../source-events/api';
import { sourceEventLabels as eventLabels } from '../source-events/event-labels';
import { FollowEvent } from './FollowEvent';
import { EvaluationDecision } from './EvaluationDecision';

const statusLabels: Record<string, string> = {
  pending: 'Awaiting assessment',
  evaluating: 'Assessing',
  accepted: 'Collaboration started',
  observed: 'Observation recorded',
  would_accept: 'Would start a collaboration',
  ignored: 'Ignored',
  ignore: 'Ignored',
  unavailable: 'Assessment unavailable',
  needs_attention: 'Needs attention',
  context: 'Context recorded',
  answered: 'Question answered',
  stopped: 'Stopped',
  waiting: 'Waiting for evidence',
  wait: 'Waiting for evidence',
  waiting_for_person: 'Needs judgment',
  request_judgment: 'Needs judgment',
  completed: 'Work item completed',
  complete: 'Completion assessed',
};

const attentionReasons: Record<string, string> = {
  authorization_unavailable:
    'Review the policy’s members, Agents and Runner access.',
  daily_evaluation_limit: 'Daily assessment allowance reached.',
  daily_task_limit: 'Daily collaboration allowance reached.',
  stale_assessment:
    'The policy or collaboration changed during assessment. Review this event.',
};

export function eventStatus(event: AutomationActivityItem) {
  if (event.sourceId === 'task') return eventLabels[event.kind] ?? event.kind;
  if (event.reason === 'explicit_run') return 'Agent run started';
  if (event.reason === 'outside_trigger') return 'Outside rule trigger';
  if (event.reason === 'post_only') return 'Discussion only';
  if (event.reason === 'recovered_delivery') return 'Recovered event';
  if (event.reason === 'follow_up_replaced') return 'Follow-up replaced';
  if (event.reason === 'own_output')
    return event.kind.startsWith('pull_request.')
      ? 'Camp pull request'
      : 'Camp comment';
  if (event.status === 'accepted' && event.relatedWorkItemId)
    return 'Work started';
  if (event.status === 'observed') {
    if (event.assessmentOutcome === 'execute')
      return 'Would start a collaboration';
    if (event.assessmentOutcome === 'ignore') return 'No new work';
  }
  if (
    event.sourceId === 'room' &&
    event.kind === 'room.message' &&
    event.status === 'context' &&
    !event.assessmentOutcome &&
    (!event.reason || event.reason === 'no_enabled_policy')
  )
    return '';
  return statusLabels[event.status] ?? event.status;
}

function OriginalEvent({ event }: { event: SourceEvent }) {
  const read = useSourceEvent(event.id, !event.content);
  const content =
    event.content ||
    (read.data ? read.data.event.content || 'This event has no text.' : '');
  const error = read.error;
  return (
    <>
      {error && (
        <p className="app-error" role="alert">
          {error}{' '}
          <Button onClick={() => void read.refresh()}>Retry Original</Button>
        </p>
      )}
      {!content && !error && <p role="status">Loading original…</p>}
      {content && <pre className="automation-event-content">{content}</pre>}
    </>
  );
}

export function EventRecord({
  event,
  onOpenTask,
  onReviewGitHub,
  onTrackEvent,
  onOpenWorkItem,
}: {
  event: AutomationActivityItem;
  onOpenTask: (id: string) => void;
  onReviewGitHub: (id: string) => void;
  onTrackEvent: (event: SourceEvent) => void;
  onOpenWorkItem: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const command = event.sourceId === 'task';
  const ownOutput = event.reason === 'own_output';
  const workItemId = event.relatedWorkItemId ?? event.workItemId;
  const taskId = event.taskId;
  const kind = eventLabels[event.kind] ?? event.kind;
  const outcome = eventStatus(event);
  const attention =
    event.reason !== 'follow_up_replaced' &&
    (event.status === 'needs_attention' ||
      event.status === 'unavailable' ||
      event.assessmentOutcome === 'unavailable');
  const attentionReason =
    attention &&
    (attentionReasons[event.reason ?? ''] || event.assessmentReason);
  const metadata = (
    <span className="automation-event-meta p9-body-text">
      <span>
        {event.repository
          ? `${event.repository}${event.number ? ` #${event.number}` : ''}`
          : event.feishu
            ? `Feishu · ${event.feishu.chatId}`
            : command
              ? 'Collaboration'
              : 'Room discussion'}
      </span>
      <span>{event.actorLogin || event.actorId}</span>
      {event.occurredAt && (
        <time
          dateTime={event.occurredAt}
          title={new Date(event.occurredAt).toLocaleString()}
        >
          {new Date(event.occurredAt).toLocaleString(undefined, {
            dateStyle: 'short',
            timeStyle: 'short',
          })}
        </time>
      )}
    </span>
  );
  return (
    <li
      className={
        event.status === 'needs_attention' ? 'automation-event-attention' : ''
      }
    >
      {(!command || event.preview) && (
        <p className="automation-event-title">{event.preview || kind}</p>
      )}
      {(outcome || workItemId || taskId) && (
        <div className="automation-heading automation-event-outcome">
          {outcome && <strong>{outcome}</strong>}
          {workItemId ? (
            <Button onClick={() => onOpenWorkItem(workItemId)}>
              Open Work
            </Button>
          ) : (
            taskId && (
              <Button onClick={() => onOpenTask(taskId)}>Open work</Button>
            )
          )}
        </div>
      )}
      {attentionReason && <p>{attentionReason}</p>}
      {command ? (
        metadata
      ) : (
        <details
          className="automation-event-details"
          onToggle={(toggle) => setOpen(toggle.currentTarget.open)}
        >
          <summary>
            {metadata}
            <span className="automation-event-details-label">Details</span>
          </summary>
          {open && <OriginalEvent event={event} />}
          {open && event.evaluationId && (
            <EvaluationDecision
              key={event.evaluationId}
              id={event.evaluationId}
              onOpenTask={onOpenTask}
              onOpenWorkItem={onOpenWorkItem}
            />
          )}
          {open &&
            event.externalEventId &&
            !taskId &&
            !workItemId &&
            !ownOutput && (
              <Button onClick={() => onReviewGitHub(event.externalEventId!)}>
                Review GitHub Event
              </Button>
            )}
          <details>
            <summary>Event data</summary>
            <dl className="automation-facts">
              <dt>Event</dt>
              <dd>{kind}</dd>
              <dt>Thread</dt>
              <dd>{event.threadKey}</dd>
              <dt>Actor ID</dt>
              <dd>{event.actorId}</dd>
              {event.policyRevision !== undefined && (
                <>
                  <dt>Policy revision</dt>
                  <dd>{event.policyRevision}</dd>
                </>
              )}
              {event.reason && (
                <>
                  <dt>Decision</dt>
                  <dd>{event.reason}</dd>
                </>
              )}
            </dl>
            {event.externalEventId && (
              <a href={githubApi.payloadURL(event.externalEventId)} download>
                Download Original Payload
              </a>
            )}
            {event.feishu && (
              <a
                href={`/api/feishu-events/${encodeURIComponent(event.feishu.eventId)}/payload`}
                download
              >
                Download Original Payload
              </a>
            )}
          </details>
          {open && <FollowEvent event={event} />}
          {open && !ownOutput && !workItemId && (
            <Button onClick={() => onTrackEvent(event)}>
              Track Work Item…
            </Button>
          )}
        </details>
      )}
    </li>
  );
}
