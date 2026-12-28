import { Button } from '@cofy-x/camp-platinum';
import { formatTimestamp } from '../../shared/content/formatTime';
import type { WorkItem, WorkRecovery } from './api';
import type { currentTaskRecovery } from './presentation';

export type SavedRecoveryFiles = NonNullable<
  ReturnType<typeof currentTaskRecovery>
>['files'];

export interface WorkRecoveryControl {
  target?: string;
  label: string;
  open: () => void;
}

export function WorkItemRecoveryBanner({
  item,
  recovery,
  recoveryMessage,
  recoveryControl,
  execution,
  savedFiles,
  scheduleExhausted,
  recoveryReadError,
  onRetryRecoveryRead,
  onReviewSavedFiles,
  onViewProgress,
  onOpenRecords,
  onReviewRule,
  onManage,
}: {
  item: WorkItem;
  recovery?: WorkRecovery | null;
  recoveryMessage?: string | null;
  recoveryControl?: WorkRecoveryControl;
  execution?: WorkItem['execution'] | null;
  savedFiles?: SavedRecoveryFiles;
  scheduleExhausted: boolean;
  recoveryReadError: string;
  onRetryRecoveryRead: () => void;
  onReviewSavedFiles: (files: NonNullable<SavedRecoveryFiles>) => void;
  onViewProgress?: (taskId: string, runId: string) => void;
  onOpenRecords: (category?: string) => void;
  onReviewRule: (sourceId?: string) => void;
  onManage: (section: string) => void;
}) {
  const checkpoint = execution?.checkpoint;
  if (!recoveryMessage && !recoveryControl) return null;

  return (
    <div
      className={
        recoveryMessage && recovery?.kind !== 'reminder'
          ? 'work-item-recovery app-error'
          : 'work-item-recovery'
      }
    >
      {recoveryMessage && (
        <p role={recovery ? 'status' : 'alert'}>{recoveryMessage}</p>
      )}
      {checkpoint && execution && (
        <div className="work-checkpoint">
          {savedFiles && (
            <div className="work-captured-files">
              <strong>
                Saved separately ·{' '}
                {!savedFiles.reviewPath
                  ? `${savedFiles.fileCount} ${savedFiles.fileCount === 1 ? 'deletion' : 'deletions'}`
                  : savedFiles.fileCount === 1
                    ? savedFiles.reviewPath
                    : `${savedFiles.fileCount} files`}
              </strong>
              <code>{savedFiles.commit.slice(0, 8)}</code>
              {savedFiles.reviewPath && (
                <Button onClick={() => onReviewSavedFiles(savedFiles)}>
                  Review saved files
                </Button>
              )}
              <p>
                These changes are unpublished.{' '}
                {!savedFiles.reviewPath &&
                  'Inspect the last turn to review removals. '}
                {scheduleExhausted
                  ? 'You can inspect them without using more requests.'
                  : 'Choose them explicitly when continuing to keep this work.'}
              </p>
            </div>
          )}
          {recoveryReadError && (
            <p role="status">
              Could not check for saved files.{' '}
              <Button variant="text" onClick={onRetryRecoveryRead}>
                Check again
              </Button>
            </p>
          )}
          <p>
            {checkpoint.acceptedAt
              ? `Last accepted checkpoint · ${formatTimestamp(checkpoint.acceptedAt)}`
              : checkpoint.commit === execution.baselineCommit
                ? 'No new checkpoint accepted. Original input'
                : 'Current checkpoint'}{' '}
            <code>{checkpoint.commit.slice(0, 8)}</code>
          </p>
          {checkpoint.runStatus !== 'succeeded' && (
            <p>
              Last turn · {checkpoint.runStatus} · File edit calls{' '}
              {checkpoint.editCalls} · Shell calls {checkpoint.commandCalls}.{' '}
              {!savedFiles && 'Later changes are unconfirmed. '}
              Check for side effects before continuing.
            </p>
          )}
          {onViewProgress && (
            <Button
              variant="text"
              onClick={() => onViewProgress(execution.taskId, checkpoint.runId)}
            >
              Inspect last turn
            </Button>
          )}
        </div>
      )}
      {recoveryControl?.target === 'complete' && recovery?.sourceId && (
        <>
          <Button onClick={() => onOpenRecords('evidence')}>
            View context
          </Button>
          <Button onClick={() => onReviewRule(recovery.sourceId)}>
            Review rule…
          </Button>
        </>
      )}
      {recoveryControl?.target === 'complete' &&
        recovery?.kind === 'reminder' &&
        !item.reminder && (
          <Button onClick={() => onManage('reminder')}>Snooze…</Button>
        )}
      {recoveryControl && (
        <Button primary={!item.reminder} onClick={recoveryControl.open}>
          {item.reminder && recovery?.kind === 'reminder'
            ? 'Mark Work done…'
            : recoveryControl.label}
        </Button>
      )}
    </div>
  );
}
