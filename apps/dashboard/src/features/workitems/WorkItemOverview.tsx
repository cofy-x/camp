import { Button } from '@cofy-x/camp-platinum';
import { formatTimestamp } from '../../shared/content/formatTime';
import { Report } from '../../shared/content/Report';
import { githubDeliveryApi } from '../github-delivery/api';
import { GitHubDeliveryStatus } from '../github-delivery/GitHubDeliveryStatus';
import type { Agent, WorkspaceStatus } from '../workspace/api';
import type { WorkItem, WorkRecovery } from './api';
import { RelatedWork } from './RelatedWork';
import { ScheduleStatus } from './ScheduleStatus';
import type { useWorkItemOperation } from './useWorkItemOperation';
import { WorkItemResult } from './WorkItemResult';
import { WorkReminders } from './WorkReminders';
import {
  WorkItemRecoveryBanner,
  type SavedRecoveryFiles,
  type WorkRecoveryControl,
} from './WorkItemRecoveryBanner';

export function WorkItemOverview({
  item,
  active,
  hidden,
  owner,
  editable,
  closing,
  members,
  availability,
  operation,
  question,
  recovery,
  recoveryMessage,
  recoveryControl,
  execution,
  savedFiles,
  scheduleExhausted,
  recoveryReadError,
  earlierResult,
  overviewFallback,
  onRetryRecoveryRead,
  onReviewSavedFiles,
  onRefreshItem,
  onViewProgress,
  onOpenRecords,
  onReviewRule,
  onManage,
  onProjectSettings,
}: {
  item: WorkItem;
  active: boolean;
  hidden: boolean;
  owner: boolean;
  editable: boolean;
  closing: boolean;
  members: Agent[];
  availability?: Pick<WorkspaceStatus, 'available' | 'reason'>;
  operation: ReturnType<typeof useWorkItemOperation>;
  question?: WorkItem['currentDecision'];
  recovery?: WorkRecovery | null;
  recoveryMessage?: string | null;
  recoveryControl?: WorkRecoveryControl;
  execution?: WorkItem['execution'] | null;
  savedFiles?: SavedRecoveryFiles;
  scheduleExhausted: boolean;
  recoveryReadError: string;
  earlierResult: boolean;
  overviewFallback: {
    label: string;
    createdAt?: string;
    note?: string;
  } | null;
  onRetryRecoveryRead: () => void;
  onReviewSavedFiles: (files: NonNullable<SavedRecoveryFiles>) => void;
  onRefreshItem: () => Promise<unknown>;
  onViewProgress?: (taskId: string, runId: string) => void;
  onOpenRecords: (category?: string) => void;
  onReviewRule: (sourceId?: string) => void;
  onManage: (section: string) => void;
  onProjectSettings?: () => void;
}) {
  const waitingTimer = item.waitCondition
    ? item.timers.find((timer) => timer.status === 'pending')
    : undefined;
  const scheduleSummary =
    item.status === 'completed'
      ? item.decisions.find(
          (decision) =>
            decision.kind === 'complete' &&
            decision.actorKind === 'system' &&
            decision.actorId === 'timer',
        )?.reason
      : undefined;

  return (
    <div hidden={hidden} className="work-item-overview">
      {item.status === 'stopping' && (
        <p role="status">
          Stopping the current work. Future follow-ups are disabled.
        </p>
      )}
      <WorkItemRecoveryBanner
        item={item}
        recovery={recovery}
        recoveryMessage={recoveryMessage}
        recoveryControl={recoveryControl}
        execution={execution}
        savedFiles={savedFiles}
        scheduleExhausted={scheduleExhausted}
        recoveryReadError={recoveryReadError}
        onRetryRecoveryRead={onRetryRecoveryRead}
        onReviewSavedFiles={onReviewSavedFiles}
        onViewProgress={onViewProgress}
        onOpenRecords={onOpenRecords}
        onReviewRule={onReviewRule}
        onManage={onManage}
      />
      {item.schedule && (
        <ScheduleStatus
          item={item}
          operation={operation}
          editable={owner && !closing}
        />
      )}
      {item.reminder && (
        <WorkReminders
          item={item}
          operation={operation}
          editable={editable && !closing}
          visible={active && !hidden}
        />
      )}
      {item.completionWait === 'delivery' &&
        (!item.githubDelivery ||
          ['succeeded', 'stopped'].includes(item.githubDelivery.status)) && (
          <Button variant="text" onClick={() => onOpenRecords('actions')}>
            View delivery records
          </Button>
        )}
      {!question &&
        !item.githubDelivery &&
        !item.completionWait &&
        !item.schedule &&
        !item.reminder &&
        item.waitCondition && (
          <p className="work-item-wait">
            {item.waitCondition}
            {waitingTimer &&
              ` · ${item.policyId ? 'Follow-up' : 'Reminder'} ${formatTimestamp(waitingTimer.dueAt)}`}
          </p>
        )}
      {scheduleSummary &&
        !item.result?.summary.includes(scheduleSummary) &&
        !execution?.summary.includes(scheduleSummary) && (
          <p className="work-schedule">{scheduleSummary}</p>
        )}
      {!question &&
        execution?.summary &&
        execution.summary !== item.result?.summary && (
          <Report
            content={execution.summary}
            stateKey={`work-update:${item.id}:${execution.taskId}`}
          />
        )}
      {item.githubDelivery &&
        (item.githubDelivery.stage !== 'result' ||
          item.githubDelivery.status === 'blocked') && (
          <GitHubDeliveryStatus
            delivery={item.githubDelivery}
            busy={operation.busy}
            blocked={operation.blocked}
            onCheck={async (deliveryRevision) => {
              await githubDeliveryApi.check(item.id, deliveryRevision);
              await onRefreshItem();
            }}
            onContinue={(action, deliveryRevision) =>
              void operation.act(item.id, action, {
                revision: item.revision,
                deliveryRevision,
              })
            }
            editable={owner}
            closing={closing}
            onReviewScope={() => onManage('allowance')}
            onProjectSettings={onProjectSettings}
            canRepair={
              !closing &&
              !item.activeTaskId &&
              item.completionMode === 'automatic' &&
              (item.githubDelivery.repairs ?? 0) < 3 &&
              item.usage.tasks < item.budget.maxTasks &&
              item.usage.reservedModelRequests < item.budget.maxModelRequests &&
              item.usage.actions < item.budget.maxActions &&
              availability?.available !== false
            }
          />
        )}
      {(!question || question.kind === 'completion') && !earlierResult && (
        <WorkItemResult item={item} active={active && !hidden} />
      )}
      {owner &&
        !item.activeTaskId &&
        !item.githubDelivery &&
        !item.completionWait && (
          <RelatedWork
            key={`${item.id}:${item.result?.commit ?? ''}`}
            item={item}
            members={members}
          />
        )}
      {!recovery && !item.schedule && overviewFallback && (
        <div className="work-item-overview-record">
          <p>
            {overviewFallback.label}
            {overviewFallback.createdAt && (
              <>
                {' · '}
                <time dateTime={overviewFallback.createdAt}>
                  {formatTimestamp(overviewFallback.createdAt)}
                </time>
              </>
            )}
          </p>
          {overviewFallback.note && <p>{overviewFallback.note}</p>}
        </div>
      )}
    </div>
  );
}
