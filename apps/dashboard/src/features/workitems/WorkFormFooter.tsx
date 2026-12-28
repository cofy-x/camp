import { Button } from '@cofy-x/camp-platinum';

export function WorkFormFooter({
  roomId,
  delegating,
  hasSource,
  hasPolicy,
  recordNoticeId,
  startNoticeId,
  showStartNotice,
  compact,
  disabled,
  canRecord,
  canStart,
  busy,
  onCollapse,
  onRecord,
}: {
  roomId: string;
  delegating: boolean;
  hasSource: boolean;
  hasPolicy: boolean;
  recordNoticeId: string;
  startNoticeId: string;
  showStartNotice: boolean;
  compact: boolean;
  disabled: boolean;
  canRecord: boolean;
  canStart: boolean;
  busy: boolean;
  onCollapse: () => void;
  onRecord: () => void;
}) {
  return (
    <footer className="work-create-actions">
      {!roomId && <span>Choose a Room to continue.</span>}
      {roomId && !delegating && !hasSource && (
        <span>For recurring AI work, choose Keep track, then Schedule AI.</span>
      )}
      {delegating && (
        <span id={recordNoticeId}>
          {hasPolicy
            ? 'Keep track allows this rule to start future work automatically.'
            : 'Keep track saves the goal without starting an Agent.'}
        </span>
      )}
      <div className="app-actions">
        {compact && (
          <Button variant="text" disabled={disabled} onClick={onCollapse}>
            Collapse
          </Button>
        )}
        <Button
          type={delegating ? 'button' : 'submit'}
          primary={!delegating || showStartNotice}
          disabled={!canRecord}
          aria-describedby={delegating ? recordNoticeId : undefined}
          onClick={
            delegating
              ? (event) => {
                  if (event.currentTarget.form?.reportValidity()) onRecord();
                }
              : undefined
          }
        >
          {busy && !delegating ? 'Saving…' : 'Keep track'}
        </Button>
        {delegating && (
          <Button
            type="submit"
            primary={!showStartNotice}
            disabled={!canStart}
            aria-describedby={showStartNotice ? startNoticeId : undefined}
          >
            {busy ? 'Saving…' : 'Start work'}
          </Button>
        )}
      </div>
    </footer>
  );
}
