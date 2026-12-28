import { useEffect, useRef, useState } from 'react';
import { Button, type DesktopAPI } from '@cofy-x/camp-platinum';
import type { FileVersion } from '../../shared/content/fileVersion';
import { GoalDisclosure } from '../../shared/content/GoalHeading';
import { goalTitle } from '../../shared/content/goal-title';
import { useRead } from '../../shared/reads/useRead';
import { useAccount } from '../../team/AuthContext';
import { useTeam, type WorkReturn } from '../../team/TeamContext';
import type { AutomationPolicy } from '../automation/api';
import { taskSummaryPath, type TaskSummary } from '../collaboration/api';
import type { Agent, WorkspaceStatus } from '../workspace/api';
import { workItemDetailPath, type WorkItem } from './api';
import {
  canReplaceWorkSnapshot,
  currentExecution,
  currentTaskRecovery,
  workItemOverviewFallback,
  workItemStatus,
} from './presentation';
import { useWorkItemOperation } from './useWorkItemOperation';
import { WorkFiles } from './WorkFiles';
import { WorkItemActions } from './WorkItemActions';
import { WorkItemActivity } from './WorkItemActivity';
import { workItemCommands } from './workItemCommands';
import { WorkItemHeader, WorkItemToolbar } from './WorkItemHeader';
import { WorkItemOverview } from './WorkItemOverview';
import { WorkItemRecords } from './WorkItemRecords';
import { confirmedWorkAction, type Pending } from './workRequestRecovery';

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

  function setView(nextView: string) {
    setViewSelection((current) => ({
      ...current,
      request: initialRequest,
      view: nextView,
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
    const nextItem = itemRead.data?.item;
    if (!nextItem) {
      if (error) setAcceptedItem(null);
      return;
    }
    setAcceptedItem((current) =>
      canReplaceWorkSnapshot(current, nextItem) ? nextItem : current,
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
  const activeSession = item && currentExecution(item);
  const execution = item?.activeTaskId ? activeSession : item?.execution;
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

  return (
    <section aria-label="Work item detail" className="work-item-detail">
      <WorkItemToolbar
        backButton={backButton}
        selectedView={selectedView}
        backLabel={backLabel}
        hasItem={Boolean(item)}
        showActivityButton={
          selectedView !== 'activity' &&
          !(
            selectedView === 'overview' &&
            recoveryControl?.target === 'activity'
          )
        }
        onBack={onBack}
        onOpenOverview={() => setView('overview')}
        onOpenActivity={() => {
          setView('activity');
          backButton.current?.focus();
        }}
        onMore={more}
      />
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
            <WorkItemHeader
              item={item}
              title={title}
              showStatus={showStatus}
              displayStatus={displayStatus}
              workAgent={workAgent}
              active={active}
              owner={owner}
              selectedView={selectedView}
              confirmation={confirmation}
              operation={operation}
              progress={progress}
              onOpenRelatedWork={(relatedWorkId) =>
                void team.navigate({
                  app: 'work',
                  roomId: item.roomId,
                  workItemId: relatedWorkId,
                })
              }
              onViewProgress={onViewProgress}
            />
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
            <WorkItemOverview
              item={item}
              active={active}
              hidden={selectedView !== 'overview'}
              owner={owner}
              editable={editable}
              closing={closing}
              members={members}
              availability={availability}
              operation={operation}
              question={question}
              recovery={recovery}
              recoveryMessage={recoveryMessage}
              recoveryControl={recoveryControl}
              execution={execution}
              savedFiles={savedFiles}
              scheduleExhausted={scheduleExhausted}
              recoveryReadError={recoveryRead.error}
              earlierResult={earlierResult}
              overviewFallback={overviewFallback}
              onRetryRecoveryRead={() => void recoveryRead.refresh()}
              onReviewSavedFiles={(files) =>
                void team.navigate({
                  app: 'library',
                  fromWorkId: item.id,
                  resourceId: files.resourceId,
                  commit: files.commit,
                  path: files.reviewPath,
                  contextRoomId: item.roomId,
                })
              }
              onRefreshItem={() => itemRead.refresh()}
              onViewProgress={onViewProgress}
              onOpenRecords={openRecords}
              onReviewRule={onReviewRule}
              onManage={manage}
              onProjectSettings={onProjectSettings}
            />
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
