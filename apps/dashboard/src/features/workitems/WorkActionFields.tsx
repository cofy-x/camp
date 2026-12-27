import { useWorkFieldFocus } from './useWorkFieldFocus';
import { ReminderDates } from './WorkReminders';
import { useId } from 'react';
import { Checkbox, Select } from '@cofy-x/camp-platinum';
import type { AutomationPolicy } from '../automation/api';
import type { Agent } from '../workspace/api';
import { EvidenceChooser } from '../source-events/EvidenceChooser';
import type { WorkItem } from './api';
import type { WorkAction } from './useWorkAction';

export type WorkActionFieldProps = {
  item: WorkItem;
  contextReady: boolean;
  members: Agent[];
  policies: AutomationPolicy[];
  view: string;
  action: WorkAction;
};

export function WorkActionFields({
  item,
  contextReady,
  members,
  policies,
  view,
  action,
}: WorkActionFieldProps) {
  const {
    intent,
    contentId,
    hasQuestion,
    questionTextId,
    content,
    edit,
    question,
    values,
    setReminderError,
    waitConditionId,
    chosenPolicyId,
    availablePolicies,
    policy,
    comment,
  } = action;
  const answerField = useWorkFieldFocus(
    view === 'overview' &&
      intent === 'answer' &&
      !action.disabled &&
      !action.stale,
  );
  const followUpHelpId = useId();
  const followUpRule = policies.find((policy) => policy.id === item.policyId);
  const ruleMode = followUpRule?.enabled
    ? followUpRule.mode
    : followUpRule
      ? 'off'
      : 'unknown';
  const followUpHelp = item.policyId
    ? {
        auto: 'The linked rule can resume work when due.',
        observe: 'The linked rule can only assess the follow-up.',
        off: 'The linked rule is off.',
        unknown: 'Camp checks the linked rule when the follow-up is due.',
      }[ruleMode]
    : 'The reminder will appear in your Inbox.';

  switch (intent) {
    case 'input':
      return (
        <>
          <label htmlFor={contentId}>Instruction for the next turn</label>
          <textarea
            id={contentId}
            className="p9-field work-answer-field"
            rows={3}
            required
            maxLength={8192}
            value={values.instruction ?? ''}
            onChange={(event) => edit({ instruction: event.target.value })}
          />
          <p>
            The current turn can finish. The next turn uses the remaining
            allowance.
            {item.dispatchPaused && ' Resume work when ready.'}
            {item.schedule &&
              ' This instruction applies to the current run only.'}
          </p>
        </>
      );
    case 'answer_continue':
    case 'answer':
      return (
        <>
          <label
            htmlFor={contentId}
            className={
              view === 'overview' && hasQuestion ? 'visually-hidden' : undefined
            }
          >
            Your answer
          </label>
          <textarea
            ref={answerField}
            id={contentId}
            aria-describedby={hasQuestion ? questionTextId : undefined}
            className="p9-field work-answer-field"
            rows={3}
            required
            maxLength={16000}
            value={content}
            onChange={(event) => edit({ content: event.target.value })}
          />
          {question?.kind === 'question' && (
            <p>Uses the current session’s remaining allowance.</p>
          )}
          {question?.kind !== 'question' &&
            intent === 'answer' &&
            item.policyId && (
              <p>The automatic rule may continue work after your answer.</p>
            )}
        </>
      );
    case 'completion':
      return (
        <>
          <Select
            label="Completion"
            value={
              values.completionMode ??
              (item.completionMode === 'automatic' ? 'automatic' : 'human')
            }
            onChange={(event) =>
              edit({
                completionMode: event.target.value as 'automatic' | 'human',
              })
            }
          >
            <option value="automatic">When the goal is met</option>
            <option value="human">I'll confirm</option>
          </Select>
          <label>
            Complete when
            <textarea
              className="p9-field"
              rows={2}
              value={values.completionCriteria ?? item.completionCriteria}
              placeholder="Use the goal"
              onChange={(event) =>
                edit({ completionCriteria: event.target.value })
              }
            />
          </label>
          <p>
            Applies to future work sessions. Existing questions and results stay
            recorded.
          </p>
        </>
      );
    case 'wait':
      return (
        <>
          <label>
            {item.policyId ? 'Follow up at' : 'Remind me at'}
            <input
              className="p9-field"
              aria-describedby={followUpHelpId}
              type="datetime-local"
              required
              step={1}
              value={values.resumeAt ?? ''}
              onChange={(event) => {
                setReminderError('');
                edit({ resumeAt: event.target.value });
              }}
            />
          </label>
          {!item.policyId && !item.usage.tasks && (
            <>
              <Select
                label="Repeat"
                value={values.repeat ?? ''}
                onChange={(event) =>
                  edit({
                    repeat:
                      event.target.value === 'daily' ||
                      event.target.value === 'weekly'
                        ? event.target.value
                        : undefined,
                  })
                }
              >
                <option value="">Once</option>
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
              </Select>
              {values.repeat && (
                <ReminderDates
                  item={item}
                  zone={action.timeZone}
                  preview={action.reminderPreview}
                  eligible={action.futureReminder}
                />
              )}
              {item.reminder && <p>Saving replaces the current series.</p>}
            </>
          )}
          <div className="automation-input">
            <label htmlFor={waitConditionId}>Waiting for (optional)</label>
            <textarea
              id={waitConditionId}
              className="p9-field"
              rows={2}
              value={values.waitCondition ?? ''}
              onChange={(event) => edit({ waitCondition: event.target.value })}
            />
          </div>
          <p id={followUpHelpId}>{followUpHelp}</p>
        </>
      );
    case 'follow':
    case 'attach':
      return (
        <>
          <EvidenceChooser
            roomId={item.roomId}
            selected={values.evidenceIds ?? []}
            onChange={(evidenceIds) =>
              edit({
                evidenceIds,
                intent:
                  evidenceIds.length === 1 && intent === 'follow'
                    ? 'follow'
                    : 'attach',
              })
            }
            initiallyOpen
          />
          {values.evidenceIds?.length === 1 && (
            <Checkbox
              label="Follow this conversation"
              checked={intent === 'follow'}
              onChange={(event) =>
                edit({
                  intent: event.target.checked ? 'follow' : 'attach',
                })
              }
            />
          )}
          {intent === 'follow' && (
            <p>
              Future events in this conversation will be added as context.
              {item.policyId ? ' The automatic rule may start work.' : ''}
            </p>
          )}
        </>
      );
    case 'delegate':
      return (
        <>
          <Select
            label="Automatic follow-up"
            disabled={!contextReady}
            value={chosenPolicyId}
            onChange={(event) => edit({ policyId: event.target.value })}
          >
            <option value="">I'll decide</option>
            {availablePolicies.map((policy) => (
              <option key={policy.id} value={policy.id}>
                {policy.sourceId === 'room' ? 'Room rule' : policy.sourceId}
              </option>
            ))}
            {chosenPolicyId &&
              !availablePolicies.some(
                (policy) => policy.id === chosenPolicyId,
              ) && (
                <option value={chosenPolicyId}>Saved rule unavailable</option>
              )}
          </Select>
          {chosenPolicyId && (
            <>
              <p>
                Future evidence may start work automatically within the
                remaining allowance. Saving does not start work or replay
                earlier events.
              </p>
              <details>
                <summary>Rule and permissions</summary>
                <pre>{policy?.rules ?? 'This rule is unavailable.'}</pre>
                <p>
                  {policy?.participantAgentIds
                    .map(
                      (id) =>
                        members.find((agent) => agent.id === id)?.name ?? id,
                    )
                    .join(', ')}
                </p>
                <p>
                  {policy?.allowComments
                    ? 'May send comments to the configured source.'
                    : 'No external comments.'}
                </p>
              </details>
            </>
          )}
        </>
      );
    default:
      return (
        <>
          {intent === 'complete' && (
            <>
              <p>
                {item.completionCriteria || 'Confirm that this work is done.'}
              </p>
              {((item.githubDelivery &&
                !['succeeded', 'stopped'].includes(
                  item.githubDelivery.status,
                )) ||
                item.actions?.some(
                  (action) =>
                    action.kind === 'github.comment' &&
                    action.deliveryId &&
                    !['sent', 'withdrawn'].includes(action.status),
                )) && <p>Work stays open until GitHub confirms delivery.</p>}
            </>
          )}
          {intent === 'stop' && (
            <p>
              {action.active
                ? 'Stop the current session and cancel this work?'
                : 'Cancel this work?'}{' '}
              {item.schedule
                ? 'All future AI runs will be cancelled. '
                : (item.policyId ||
                    item.timers?.some((timer) => timer.status === 'pending')) &&
                  'Scheduled follow-ups will stop. '}
              Saved results remain available.
            </p>
          )}
          <label>
            {intent === 'start'
              ? 'What should happen next? (optional)'
              : 'Note (optional)'}
            <textarea
              className="p9-field"
              rows={2}
              maxLength={16000}
              value={comment}
              onChange={(event) => edit({ comment: event.target.value })}
            />
          </label>
        </>
      );
  }
}
