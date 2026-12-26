import { Button } from '@cofy-x/camp-platinum';
import {
  WorkGrant,
  WorkSetupNotice,
  workStartBlock,
  type WorkAvailability,
} from './WorkGrant';
import {
  WorkActionFields,
  type WorkActionFieldProps,
} from './WorkActionFields';

export function WorkActionForm({
  busy,
  availability,
  onViewChange,
  onManage,
  ...props
}: WorkActionFieldProps & {
  busy: boolean;
  availability?: WorkAvailability;
  onViewChange: (view: string) => void;
  onManage: (section: string) => void;
}) {
  const { action, members, contextReady, item, view } = props;
  const blockedStart = contextReady && workStartBlock(members, availability);
  const {
    submit,
    stale,
    disabled,
    current,
    newExecution,
    participants,
    settings,
    limits,
    remaining,
    execution,
    first,
    edit,
    intent,
    reminderError,
    values,
    futureReminder,
    expired,
    exhausted,
    labels,
    hasQuestion,
    choose,
    canSubmit,
  } = action;
  if (!intent) return null;
  return (
    <form
      className="work-item-form"
      aria-label="Next step"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      {stale && (
        <p className="app-error" role="alert">
          This work changed. Your input is preserved. Review its current state
          before continuing.{' '}
          <Button disabled={disabled} onClick={current}>
            Use current state
          </Button>
        </p>
      )}
      {view === 'manage' &&
        action.question &&
        (intent === 'answer_continue' || intent === 'answer') && (
          <p id={action.questionTextId}>{action.question.text}</p>
        )}
      <fieldset disabled={disabled}>
        <WorkActionFields {...props} />
        {newExecution && contextReady && limits && (
          <WorkGrant
            members={members}
            selected={participants}
            completionMode={item.completionMode}
            limits={limits}
            maxRequests={remaining}
            execution={execution}
            firstAgentId={first}
            onChange={(participantAgentIds) => edit({ participantAgentIds })}
            onFirstChange={(firstAgentId) => edit({ firstAgentId })}
          />
        )}
      </fieldset>
      {intent === 'wait' &&
        (reminderError || (values.resumeAt && !futureReminder)) && (
          <p className="app-error" role="alert">
            Choose a future time.
          </p>
        )}
      {((newExecution && (expired || exhausted)) ||
        (intent === 'answer' && expired)) && (
        <p className="app-error" role="alert">
          {expired
            ? 'Authorization has expired.'
            : 'The work allowance has been used.'}{' '}
          <Button disabled={disabled} onClick={() => onManage('allowance')}>
            Review allowance…
          </Button>
        </p>
      )}
      {newExecution && blockedStart && (
        <WorkSetupNotice roomId={item.roomId} blocked={blockedStart} />
      )}
      {newExecution && contextReady && item.policyId && !limits && (
        <p className="app-error" role="alert">
          This Work’s rule is unavailable. Review automatic follow-up before
          starting.
        </p>
      )}
      {newExecution && settings.error && (
        <p className="app-error" role="alert">
          {settings.error}{' '}
          <Button onClick={() => void settings.retry()}>
            Retry work settings
          </Button>
        </p>
      )}
      <div className="app-actions">
        <Button type="submit" primary disabled={!canSubmit}>
          {busy
            ? 'Saving…'
            : intent === 'wait' && item.policyId
              ? 'Schedule follow-up'
              : (labels[intent] ?? 'Save')}
        </Button>
        {view === 'overview' &&
          intent === 'answer' &&
          action.question?.kind === 'judgment' &&
          !action.active && (
            <Button disabled={disabled} onClick={() => onManage('continue')}>
              Answer and start work…
            </Button>
          )}
        {view === 'overview' && intent === 'answer' && action.active && (
          <Button disabled={disabled} onClick={() => onManage('stop')}>
            Stop work…
          </Button>
        )}
        {!(view === 'overview' && intent === 'answer' && hasQuestion) && (
          <Button
            disabled={disabled}
            onClick={() =>
              view === 'manage' ? onViewChange('overview') : choose('')
            }
          >
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}
