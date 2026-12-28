import type { RefObject } from 'react';
import { Button } from '@cofy-x/camp-platinum';
import { ElapsedTime } from '../../shared/content/ElapsedTime';
import { formatDueDate } from '../../shared/content/formatTime';
import { formatTokenUsage } from '../../shared/content/tokenUsage';
import type { WorkItem } from './api';
import type { useWorkItemOperation } from './useWorkItemOperation';
import type { Pending } from './workRequestRecovery';

export function WorkItemToolbar({
  backButton,
  selectedView,
  backLabel,
  hasItem,
  showActivityButton,
  onBack,
  onOpenOverview,
  onOpenActivity,
  onMore,
}: {
  backButton: RefObject<HTMLButtonElement | null>;
  selectedView: string;
  backLabel: string;
  hasItem: boolean;
  showActivityButton: boolean;
  onBack: () => void;
  onOpenOverview: () => void;
  onOpenActivity: () => void;
  onMore: (button: HTMLButtonElement) => void;
}) {
  return (
    <div className="workspace-panel-heading">
      <Button
        ref={backButton}
        variant="text"
        onClick={selectedView === 'overview' ? onBack : onOpenOverview}
      >
        {selectedView === 'overview' ? backLabel : 'Back to item'}
      </Button>
      {hasItem && (
        <div className="app-actions">
          {showActivityButton && (
            <Button variant="text" onClick={onOpenActivity}>
              Activity
            </Button>
          )}
          <Button
            variant="text"
            aria-haspopup="menu"
            aria-label="More work actions"
            onClick={(event) => onMore(event.currentTarget)}
          >
            More
          </Button>
        </div>
      )}
    </div>
  );
}

export function WorkItemHeader({
  item,
  title,
  showStatus,
  displayStatus,
  workAgent,
  active,
  owner,
  selectedView,
  confirmation,
  operation,
  progress,
  onOpenRelatedWork,
  onViewProgress,
}: {
  item: WorkItem;
  title: string;
  showStatus: boolean;
  displayStatus: string;
  workAgent?: string;
  active: boolean;
  owner: boolean;
  selectedView: string;
  confirmation: Pending | null;
  operation: ReturnType<typeof useWorkItemOperation>;
  progress: NonNullable<WorkItem['execution']> | null;
  onOpenRelatedWork: (relatedWorkId: string) => void;
  onViewProgress?: (taskId: string, runId: string) => void;
}) {
  const due = formatDueDate(item.dueAt);
  const activeStartedAt =
    item.tasks.find((task) => task.id === item.activeTaskId)?.createdAt ??
    item.execution?.updatedAt;
  const elapsedActive = Boolean(
    active && item.activeTaskId && item.execution?.activeRunId,
  );
  const tokenLabel = formatTokenUsage(item.usage);
  const requestCountLabel =
    item.activeTaskId && item.usage.modelRequests > 0
      ? item.budget.maxModelRequests > 0
        ? `${item.usage.modelRequests}/${item.budget.maxModelRequests} requests`
        : `${item.usage.modelRequests} requests`
      : '';

  return (
    <header className="work-item-heading">
      <div className="work-detail-title-line">
        <h2>{title}</h2>
        {showStatus && (
          <div className="work-detail-status-group">
            <span
              className="work-detail-status"
              data-state={item.status}
              role="status"
            >
              {displayStatus}
              {workAgent && ` · ${workAgent}`}
            </span>
            {(requestCountLabel || tokenLabel || elapsedActive) && (
              <span className="work-detail-meta">
                {requestCountLabel && <span>{requestCountLabel}</span>}
                {tokenLabel && <span>{tokenLabel}</span>}
                <ElapsedTime
                  startedAt={activeStartedAt}
                  active={elapsedActive}
                />
              </span>
            )}
          </div>
        )}
      </div>
      {owner &&
        !item.activeTaskId &&
        !item.schedule &&
        (item.archivedAt ||
          (!item.githubDelivery?.reconcile &&
            !['unknown', 'working', 'queued'].includes(
              item.githubDelivery?.status ?? '',
            ))) &&
        ['completed', 'cancelled'].includes(item.status) && (
          <div className="work-archive">
            {item.archivedAt ? (
              <span role="status">Archived · Files and activity are kept.</span>
            ) : (
              confirmation?.kind === 'action' &&
              confirmation.action === 'unarchive' &&
              confirmation.itemId === item.id && (
                <span role="status">Back in Completed. No work restarted.</span>
              )
            )}
            <Button
              variant="text"
              disabled={operation.blocked}
              onClick={() =>
                void operation.act(
                  item.id,
                  item.archivedAt ? 'unarchive' : 'archive',
                  { revision: item.revision },
                )
              }
            >
              {item.archivedAt ? 'Restore to Completed' : 'Archive Work'}
            </Button>
          </div>
        )}
      {item.relatedWorkId && (
        <Button
          variant="text"
          onClick={() => onOpenRelatedWork(item.relatedWorkId!)}
        >
          Open original work
        </Button>
      )}
      {selectedView !== 'activity' && (due || (progress && onViewProgress)) && (
        <div className="work-item-state">
          {due && <p>{due}</p>}
          {progress && onViewProgress && (
            <Button
              variant="text"
              onClick={() =>
                onViewProgress(progress.taskId, progress.activeRunId)
              }
            >
              View progress
            </Button>
          )}
        </div>
      )}
    </header>
  );
}
