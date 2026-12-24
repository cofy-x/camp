import { WorkFiles } from './WorkFiles';
import type { FileVersion } from '../../shared/content/fileVersion';
import { githubDeliveryApi } from '../github-delivery/api';
import { GitHubDeliveryStatus } from '../github-delivery/GitHubDeliveryStatus';
import { useEffect, useRef, useState } from 'react';
import { Button, type DesktopAPI } from '@cofy-x/camp-platinum';
import { GoalDisclosure } from '../../shared/content/GoalHeading';
import { goalTitle } from '../../shared/content/goal-title';
import { useTeam, type WorkReturn } from '../../team/TeamContext';
import { useAccount } from '../../team/AuthContext';
import { useRead } from '../../shared/reads/useRead';
import type { Agent, WorkspaceStatus } from '../workspace/api';
import type { AutomationPolicy } from '../automation/api';
import { Report } from '../../shared/content/Report';
import { WorkItemActivity } from './WorkItemActivity';
import { WorkItemRecords } from './WorkItemRecords';
import { WorkItemResult } from './WorkItemResult';
import { WorkItemActions } from './WorkItemActions';
import { useWorkItemOperation } from './useWorkItemOperation';
import { workItemDetailPath, type WorkItem } from './api';
import { confirmedWorkAction, type Pending } from './workRequestRecovery';
import {
  canReplaceWorkSnapshot,
  workItemOverviewFallback,
  workItemStatus,
} from './presentation';
import { workItemCommands } from './workItemCommands';

function stamp(value: string) {
  return value ? new Date(value).toLocaleString() : '';
}

export function WorkItemDetail({
  id,
  active = true,
  desktop,
  initialRequest,
  members,
  policies,
  contextReady,
  defaultAgentId,
  availability,
  onBack,
  returnTo,
  backLabel,
  onCreateFile,
  suggestedFile,
  onOpenTask,
  onViewProgress,
  onOpenRoom,
  onReviewRule,
  onProjectSettings,
}: {
  id: string;
  active?: boolean;
  desktop: DesktopAPI;
  initialRequest?: number;
  members: Agent[];
  policies: AutomationPolicy[];
  contextReady: boolean;
  defaultAgentId?: string;
  availability?: Pick<WorkspaceStatus, 'available' | 'reason'>;
  onBack: () => void;
  returnTo?: WorkReturn;
  backLabel: string;
  onCreateFile?: () => void;
  suggestedFile?: FileVersion;
  onOpenTask: (id: string) => void;
  onViewProgress?: (taskId: string, runId: string) => void;
  onOpenRoom?: () => void;
  onReviewRule: (sourceId?: string) => void;
  onProjectSettings?: () => void;
}) {
  const { user } = useAccount();
  const team = useTeam();
  const itemRead = useRead<{ item: WorkItem }>(workItemDetailPath(id), {
    enabled: active,
  });
  const [acceptedItem, setAcceptedItem] = useState<WorkItem | null>(
    () => itemRead.data?.item ?? null,
  );
  const error = itemRead.error;
  // A permission failure clears the shared read's accepted data. The
  // revision merge below must respect that even with a retained receipt.
  const item = error && !itemRead.data ? null : acceptedItem;
  const [retry, setRetry] = useState(0);
  const backButton = useRef<HTMLButtonElement>(null);
  const [recordCategory, setRecordCategory] = useState('decisions');
  const [viewSelection, setViewSelection] = useState({
    request: initialRequest,
    view: 'overview',
    section: 'allowance',
  });
  const view =
    item && viewSelection.request === initialRequest
      ? viewSelection.view
      : 'overview';
  const managementSection = viewSelection.section;

  function setView(view: string) {
    setViewSelection((current) => ({
      ...current,
      request: initialRequest,
      view,
    }));
  }

  function saved(next: WorkItem, request: Pending) {
    const action = confirmedWorkAction(request);
    const allowanceRestored =
      view === 'manage' &&
      ['allowance', 'model-allowance'].includes(managementSection) &&
      ((recovery &&
        (recovery.kind === 'increase_allowance' ||
          recovery.kind === 'renew_authorization') &&
        next.workRecovery?.kind !== recovery.kind) ||
        (pausedTaskId &&
          next.activeTaskId === pausedTaskId &&
          next.budget.maxModelRequests > next.usage.reservedModelRequests));
    if (
      action &&
      action !== 'unfollow' &&
      action !== 'retry_delivery' &&
      action !== 'repair_delivery' &&
      (action !== 'authorize' || allowanceRestored)
    )
      setView('overview');
    setAcceptedItem((current) =>
      canReplaceWorkSnapshot(current, next) ? next : current,
    );
    refresh();
  }

  function refresh() {
    setRetry((value) => value + 1);
    void itemRead.refresh();
  }

  const operation = useWorkItemOperation(`decision:${id}`, saved);
  useEffect(() => {
    const item = itemRead.data?.item;
    if (!item) {
      if (error) setAcceptedItem(null);
      return;
    }
    setAcceptedItem((current) =>
      canReplaceWorkSnapshot(current, item) ? item : current,
    );
  }, [error, itemRead.data]);
  const {
    owner,
    editable,
    closing,
    selectedView,
    question,
    recovery,
    pausedTaskId,
    recoveryMessage,
    recoveryControl,
    menuItems,
  } = workItemCommands({
    item,
    user,
    policies,
    contextReady,
    view,
    manage,
    openRecords,
    openActivity: () => setView('activity'),
    openRecoveryView,
    onOpenTask,
    onReviewRule,
    onOpenRoom,
    refresh,
  });
  const title = item ? goalTitle(item.goal) : '';
  const displayStatus = item ? workItemStatus(item, false) : '';
  const inspectDelivery =
    selectedView === 'overview' &&
    item?.status === 'needs_attention' &&
    !item.activeTaskId &&
    item.githubDelivery?.status === 'blocked' &&
    Boolean(item.githubDelivery.reason) &&
    ['checks', 'review', 'deployment'].includes(item.githubDelivery.stage);
  const showStatus =
    selectedView !== 'activity' &&
    !question &&
    !inspectDelivery &&
    !(recovery && selectedView === 'overview');
  const due = item?.dueAt
    ? `Due ${item.dueAt.length === 10 ? item.dueAt : new Date(item.dueAt).toLocaleDateString()}`
    : '';
  const waitingTimer = item?.waitCondition
    ? item.timers.find((timer) => timer.status === 'pending')
    : undefined;
  const execution = item?.execution;
  const earlierResult = Boolean(
    item?.result &&
    item.activeTaskId &&
    item.result.taskId !== item.activeTaskId,
  );
  const progress =
    !question &&
    item?.activeTaskId &&
    item.execution?.activeRunId &&
    item.execution.taskId === item.activeTaskId
      ? item.execution
      : null;
  const workAgent =
    showStatus && item?.activeTaskId ? execution?.currentAgentName : '';
  const overviewFallback = item
    ? workItemOverviewFallback(item, editable)
    : null;

  function openRecords(category?: string) {
    if (category) setRecordCategory(category);
    setView('records');
    backButton.current?.focus();
  }

  function manage(section: string) {
    setViewSelection({ request: initialRequest, view: 'manage', section });
  }

  function openRecoveryView(next: () => void) {
    next();
    backButton.current?.focus({ preventScroll: true });
  }

  function more(button: HTMLButtonElement) {
    const rect = button.getBoundingClientRect();
    desktop.contextMenu(menuItems(), { x: rect.left, y: rect.bottom });
  }

  const confirmation = operation.confirmation;
  const answer =
    confirmation?.kind === 'action' &&
    (confirmation.action === 'answer' ||
      confirmation.action === 'answer_continue') &&
    confirmation.itemId === id &&
    !question &&
    !closing &&
    !recovery &&
    selectedView === 'overview'
      ? confirmation.body.content?.trim()
      : undefined;
  const nextDecision =
    answer && !team.attentionError
      ? team.attention?.items.find(
          (entry) =>
            entry.kind === 'judgment' &&
            entry.target.app === 'work' &&
            entry.target.workItemId &&
            entry.target.workItemId !== id,
        )
      : undefined;
  const actions = item && (
    <WorkItemActions
      key={item.id}
      item={item}
      readsActive={active}
      members={members}
      policies={policies}
      contextReady={contextReady}
      defaultAgentId={defaultAgentId}
      availability={availability}
      operation={operation}
      view={selectedView}
      onViewChange={setView}
      managementSection={managementSection}
      onManage={manage}
      recoveryActive={Boolean(recovery)}
      hasNextDecision={Boolean(nextDecision)}
      readOnly={!editable || closing}
    />
  );
  const leadWithDecision = Boolean(question && selectedView === 'overview');

  return (
    <section aria-label="Work item detail" className="work-item-detail">
      <div className="workspace-panel-heading">
        <Button
          ref={backButton}
          variant="text"
          onClick={
            selectedView === 'overview' ? onBack : () => setView('overview')
          }
        >
          {selectedView === 'overview' ? backLabel : 'Back to item'}
        </Button>
        {item && (
          <div className="app-actions">
            {selectedView !== 'activity' &&
              !(
                selectedView === 'overview' &&
                recoveryControl?.target === 'activity'
              ) && (
                <Button
                  variant="text"
                  onClick={() => {
                    setView('activity');
                    backButton.current?.focus();
                  }}
                >
                  Activity
                </Button>
              )}
            <Button
              variant="text"
              aria-haspopup="menu"
              aria-label="More work actions"
              onClick={(event) => more(event.currentTarget)}
            >
              More
            </Button>
          </div>
        )}
      </div>
      {error && (
        <p className="app-error" role="alert">
          {error} <Button onClick={refresh}>Retry work</Button>
        </p>
      )}
      {!item && !error && <p role="status">Loading work…</p>}
      {item && (
        <>
          {operation.feedback}
          <div className="work-item-content" aria-label="Work details">
            <header key="goal" className="work-item-heading">
              <div className="work-detail-title-line">
                <h2>{title}</h2>
                {showStatus && (
                  <span
                    className="work-detail-status"
                    data-state={item.status}
                    role="status"
                  >
                    {displayStatus}
                    {workAgent && ` · ${workAgent}`}
                  </span>
                )}
              </div>
              {selectedView !== 'activity' &&
                (due || (progress && onViewProgress)) && (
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
            {leadWithDecision && actions}
            {answer && (
              <section
                className="work-answer-receipt"
                aria-label="Answer received"
              >
                <div role="status">
                  <strong>Answer received</strong>
                  <p>{answer}</p>
                </div>
                {nextDecision && (
                  <Button
                    primary
                    onClick={() =>
                      void team.navigate(
                        nextDecision.target.app === 'work'
                          ? { ...nextDecision.target, returnTo }
                          : nextDecision.target,
                      )
                    }
                  >
                    Next decision
                  </Button>
                )}
              </section>
            )}
            <div
              key="overview"
              hidden={selectedView !== 'overview'}
              className="work-item-overview"
            >
              {item.status === 'stopping' && (
                <p role="status">
                  Stopping the current work. Future follow-ups are disabled.
                </p>
              )}
              {(recoveryMessage || recoveryControl) && (
                <div
                  className={
                    recoveryMessage && recovery?.kind !== 'reminder'
                      ? 'work-item-recovery app-error'
                      : 'work-item-recovery'
                  }
                >
                  {recoveryMessage && (
                    <p role={recovery ? 'status' : 'alert'}>
                      {recoveryMessage}
                    </p>
                  )}
                  {recoveryControl && (
                    <Button primary onClick={recoveryControl.open}>
                      {recoveryControl.label}
                    </Button>
                  )}
                </div>
              )}
              {item.completionWait === 'delivery' &&
                (!item.githubDelivery ||
                  ['succeeded', 'stopped'].includes(
                    item.githubDelivery.status,
                  )) && (
                  <Button variant="text" onClick={() => openRecords('actions')}>
                    View delivery records
                  </Button>
                )}
              {!question &&
                !item.githubDelivery &&
                !item.completionWait &&
                item.waitCondition && (
                  <p className="work-item-wait">
                    {item.waitCondition}
                    {waitingTimer &&
                      ` · ${item.policyId ? 'Follow-up' : 'Reminder'} ${stamp(waitingTimer.dueAt)}`}
                  </p>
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
                      await itemRead.refresh();
                    }}
                    onContinue={(action, deliveryRevision) =>
                      void operation.act(item.id, action, {
                        revision: item.revision,
                        deliveryRevision,
                      })
                    }
                    editable={owner}
                    closing={closing}
                    onReviewScope={() => manage('allowance')}
                    onProjectSettings={onProjectSettings}
                    canRepair={
                      !closing &&
                      !item.activeTaskId &&
                      item.completionMode === 'automatic' &&
                      (item.githubDelivery.repairs ?? 0) < 3 &&
                      item.usage.tasks < item.budget.maxTasks &&
                      item.usage.reservedModelRequests <
                        item.budget.maxModelRequests &&
                      item.usage.actions < item.budget.maxActions &&
                      availability?.available !== false
                    }
                  />
                )}
              {(!question || question.kind === 'completion') &&
                !earlierResult && (
                  <WorkItemResult
                    item={item}
                    active={active && selectedView === 'overview'}
                  />
                )}
              {!recovery && overviewFallback && (
                <div className="work-item-overview-record">
                  <p>
                    {overviewFallback.label}
                    {overviewFallback.createdAt && (
                      <>
                        {' · '}
                        <time dateTime={overviewFallback.createdAt}>
                          {stamp(overviewFallback.createdAt)}
                        </time>
                      </>
                    )}
                  </p>
                  {overviewFallback.note && <p>{overviewFallback.note}</p>}
                </div>
              )}
            </div>
            {!leadWithDecision && actions}
            <div
              hidden={selectedView !== 'overview'}
              key={`files:${item.id}`}
              className="work-files-slot"
            >
              <WorkFiles
                item={item}
                editable={editable && !closing}
                onCreate={onCreateFile}
                suggestedFile={suggestedFile}
              />
            </div>
            <GoalDisclosure
              goal={item.goal}
              title={title}
              hidden={selectedView === 'records' || selectedView === 'activity'}
            />
            <WorkItemRecords
              item={item}
              category={recordCategory}
              onCategoryChange={setRecordCategory}
              active={active && selectedView === 'records'}
              hasQuestion={Boolean(question)}
              earlierResult={earlierResult}
              refreshKey={retry}
              onOpenTask={onOpenTask}
            />
            <WorkItemActivity
              itemId={id}
              active={active && selectedView === 'activity'}
              refreshKey={retry}
              onOpenTask={onOpenTask}
            />
          </div>
        </>
      )}
    </section>
  );
}
