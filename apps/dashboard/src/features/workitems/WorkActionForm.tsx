import { Button } from '@cofy-x/camp-platinum';
import type { WorkspaceStatus } from '../workspace/api';
import { WorkGrant } from './WorkGrant';
import {
  WorkActionFields,
  type WorkActionFieldProps,
} from './WorkActionFields';

export function WorkActionForm({
  busy,
  availability,
  onViewChange,
  ...props
}: WorkActionFieldProps & {
  busy: boolean;
  availability?: Pick<WorkspaceStatus, 'available' | 'reason'>;
  onViewChange: (view: string) => void;
}) {
  const { action, members, contextReady, item, view } = props;
  const {
    submit,
    stale,
    disabled,
    current,
    newExecution,
    participants,
    settings,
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
      <fieldset disabled={disabled}>
        <WorkActionFields {...props} />
        {newExecution && contextReady && (
          <WorkGrant
            members={members}
            selected={participants}
            defaults={settings.defaults}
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
      {newExecution && (expired || exhausted) && (
        <p className="app-error" role="alert">
          {expired
            ? 'Authorization has expired.'
            : 'The work allowance has been used.'}{' '}
          Review Allowance and access in Manage before starting again.
        </p>
      )}
      {newExecution && availability?.available === false && (
        <p className="app-error" role="alert">
          {availability.reason}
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
