import { WorkFiles } from './WorkFiles';
import { WorkReminders } from './WorkReminders';
import { ScheduleStatus } from './ScheduleStatus';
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
import { taskSummaryPath, type TaskSummary } from '../collaboration/api';
import type { Agent, WorkspaceStatus } from '../workspace/api';
import type { AutomationPolicy } from '../automation/api';
import { Report } from '../../shared/content/Report';
import { formatTokenUsage } from '../../shared/content/tokenUsage';
import { ElapsedTime } from '../../shared/content/ElapsedTime';
import { WorkItemActivity } from './WorkItemActivity';
import { WorkItemRecords } from './WorkItemRecords';
import { RelatedWork } from './RelatedWork';
import { WorkItemResult } from './WorkItemResult';
import { WorkItemActions } from './WorkItemActions';
import { useWorkItemOperation } from './useWorkItemOperation';
import { workItemDetailPath, type WorkItem } from './api';
import { confirmedWorkAction, type Pending } from './workRequestRecovery';
import {
  canReplaceWorkSnapshot,
  currentExecution,
  currentTaskRecovery,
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
  const recoveryRead = useRead<TaskSummary>(
    item?.activeTaskId &&
      item.execution?.status === 'needs_attention' &&
      active &&
      view === 'overview'
      ? taskSummaryPath(item.activeTaskId)
      : null,
  );
  const taskRecovery =
    item && !recoveryRead.error
      ? currentTaskRecovery(item, recoveryRead.data)
      : undefined;
  const scheduleExhausted = Boolean(item?.schedule && taskRecovery?.exhausted);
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
    canContinueSchedule: taskRecovery?.exhausted === false,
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
  const activeSession = item && currentExecution(item);
  const execution = item?.activeTaskId ? activeSession : item?.execution;
  const checkpoint = execution?.checkpoint;
  const savedFiles = taskRecovery?.files;
  const earlierResult = Boolean(
    item?.result &&
    item.activeTaskId &&
    item.result.taskId !== item.activeTaskId,
  );
  const progress =
    !question && activeSession?.activeRunId ? activeSession : null;
  const workAgent = showStatus ? activeSession?.currentAgentName : '';
  const scheduleSummary =
    item?.status === 'completed'
      ? item.decisions.find(
          (decision) =>
            decision.kind === 'complete' &&
            decision.actorKind === 'system' &&
            decision.actorId === 'timer',
        )?.reason
      : undefined;
  const overviewFallback =
    item && !scheduleSummary ? workItemOverviewFallback(item, editable) : null;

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
  const leadWithDecision = Boolean(
    (question || (activeSession && !recovery && !activeSession.error)) &&
    selectedView === 'overview',
  );

  const activeStartedAt =
    item?.tasks.find((task) => task.id === item.activeTaskId)?.createdAt ??
    item?.execution?.updatedAt;
  const elapsedActive = Boolean(
    active && item?.activeTaskId && item.execution?.activeRunId,
  );
  const tokenLabel = formatTokenUsage(item?.usage);
  const requestCountLabel =
    item?.activeTaskId && item.usage.modelRequests > 0
      ? item.budget.maxModelRequests > 0
        ? `${item.usage.modelRequests}/${item.budget.maxModelRequests} requests`
        : `${item.usage.modelRequests} requests`
      : '';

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
                  <div className="work-detail-status-group">
                    <span
                      className="work-detail-status"
                      data-state={item.status}
                      role="status"
                    >
                      {displayStatus}
                      {workAgent && ` · ${workAgent}`}
                      {requestCountLabel && ` · ${requestCountLabel}`}
                    </span>
                    {(tokenLabel || elapsedActive) && (
                      <span className="work-detail-meta">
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
                      <span role="status">
                        Archived · Files and activity are kept.
                      </span>
                    ) : (
                      confirmation?.kind === 'action' &&
                      confirmation.action === 'unarchive' &&
                      confirmation.itemId === item.id && (
                        <span role="status">
                          Back in Completed. No work restarted.
                        </span>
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
                      {item.archivedAt
                        ? 'Restore to Completed'
                        : 'Archive Work'}
                    </Button>
                  </div>
                )}
              {item.relatedWorkId && (
                <Button
                  variant="text"
                  onClick={() =>
                    void team.navigate({
                      app: 'work',
                      roomId: item.roomId,
                      workItemId: item.relatedWorkId,
                    })
                  }
                >
                  Open original work
                </Button>
              )}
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
            {selectedView === 'overview' &&
              !item.dispatchPaused &&
              execution?.waitingReason && (
                <p role="status">{execution.waitingReason}</p>
              )}
            {selectedView === 'overview' &&
              confirmation?.kind === 'action' &&
              confirmation.action === 'input' &&
              confirmation.itemId === id && (
                <p role="status">
                  Instruction saved for the next turn. See Activity for the
                  original text.
                </p>
              )}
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
                            <Button
                              onClick={() =>
                                void team.navigate({
                                  app: 'library',
                                  fromWorkId: item.id,
                                  resourceId: savedFiles.resourceId,
                                  commit: savedFiles.commit,
                                  path: savedFiles.reviewPath,
                                  contextRoomId: item.roomId,
                                })
                              }
                            >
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
                      {recoveryRead.error && (
                        <p role="status">
                          Could not check for saved files.{' '}
                          <Button
                            variant="text"
                            onClick={() => void recoveryRead.refresh()}
                          >
                            Check again
                          </Button>
                        </p>
                      )}
                      <p>
                        {checkpoint.acceptedAt
                          ? `Last accepted checkpoint · ${stamp(checkpoint.acceptedAt)}`
                          : checkpoint.commit === execution.baselineCommit
                            ? 'No new checkpoint accepted. Original input'
                            : 'Current checkpoint'}{' '}
                        <code>{checkpoint.commit.slice(0, 8)}</code>
                      </p>
                      {checkpoint.runStatus !== 'succeeded' && (
                        <p>
                          Last turn · {checkpoint.runStatus} · File edit calls{' '}
                          {checkpoint.editCalls} · Shell calls{' '}
                          {checkpoint.commandCalls}.{' '}
                          {!savedFiles && 'Later changes are unconfirmed. '}
                          Check for side effects before continuing.
                        </p>
                      )}
                      {onViewProgress && (
                        <Button
                          variant="text"
                          onClick={() =>
                            onViewProgress(execution.taskId, checkpoint.runId)
                          }
                        >
                          Inspect last turn
                        </Button>
                      )}
                    </div>
                  )}
                  {recoveryControl?.target === 'complete' &&
                    recovery?.sourceId && (
                      <>
                        <Button onClick={() => openRecords('evidence')}>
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
                      <Button onClick={() => manage('reminder')}>
                        Snooze…
                      </Button>
                    )}
                  {recoveryControl && (
                    <Button
                      primary={!item.reminder}
                      onClick={recoveryControl.open}
                    >
                      {item.reminder && recovery?.kind === 'reminder'
                        ? 'Mark Work done…'
                        : recoveryControl.label}
                    </Button>
                  )}
                </div>
              )}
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
                  visible={active && selectedView === 'overview'}
                />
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
                !item.schedule &&
                !item.reminder &&
                item.waitCondition && (
                  <p className="work-item-wait">
                    {item.waitCondition}
                    {waitingTimer &&
                      ` · ${item.policyId ? 'Follow-up' : 'Reminder'} ${stamp(waitingTimer.dueAt)}`}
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
                editable={editable && !closing && !item.schedule}
                onCreate={onCreateFile}
                suggestedFile={suggestedFile}
              />
            </div>
            <GoalDisclosure
              goal={item.goal}
              title={title}
              hidden={
                selectedView === 'records' ||
                selectedView === 'activity' ||
                (selectedView === 'manage' && managementSection === 'schedule')
              }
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
