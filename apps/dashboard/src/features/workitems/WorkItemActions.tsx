import { useState } from 'react';
import { Button } from '@cofy-x/camp-platinum';
import { useAccount } from '../../team/AuthContext';
import { DraftRecovery } from '../../team/DraftRecovery';
import type { AutomationPolicy } from '../automation/api';
import type { Agent, WorkspaceStatus } from '../workspace/api';
import { WorkItemAllowance } from './WorkItemAllowance';
import type { WorkOperation } from './useWorkItemOperation';
import type { WorkItem } from './api';
import { workDeliveryActive } from './presentation';
import { useWorkAction } from './useWorkAction';
import { workActionDraftPreview } from './workActionDraft';
import { WorkActionForm } from './WorkActionForm';
import { canScheduleAI, isTrackingWork } from './workItemCommands';
import { ScheduleForm } from './ScheduleForm';

export function WorkItemActions({
  item,
  readsActive,
  members,
  policies,
  contextReady,
  availability,
  operation,
  view,
  onViewChange,
  managementSection,
  onManage,
  recoveryActive,
  hasNextDecision,
  readOnly,
}: {
  item: WorkItem;
  readsActive: boolean;
  members: Agent[];
  policies: AutomationPolicy[];
  contextReady: boolean;
  availability?: Pick<WorkspaceStatus, 'available' | 'reason'>;
  operation: WorkOperation;
  view: string;
  managementSection: string;
  onManage: (section: string) => void;
  onViewChange: (view: string) => void;
  recoveryActive: boolean;
  hasNextDecision: boolean;
  readOnly: boolean;
}) {
  const [allowanceProblem, setAllowanceProblem] = useState('');
  const [allowanceDraft, setAllowanceDraft] = useState(false);
  const [allowanceRecoveryOpen, setAllowanceRecoveryOpen] = useState(false);
  const action = useWorkAction({
    item,
    readsActive,
    members,
    policies,
    contextReady,
    availability,
    operation,
    view,
    managementSection,
    recoveryActive,
    readOnly,
  });

  const {
    question,
    hasQuestion,
    completionQuestion,
    draft,
    savedIntent,
    section,
    intent,
    content,
    comment,
    disabled,
    active,
    questionTextId,
    edit,
    choose,
  } = action;
  const tracking = isTrackingWork(item);
  const eligible = canScheduleAI(item, useAccount().user.id);
  const canStop =
    !readOnly && (active || workDeliveryActive(item)) && intent !== 'stop';
  const watches = item.watches?.filter((watch) => watch.enabled) ?? [];
  const savedInput = workActionDraftPreview(draft.value);
  const editingAllowance =
    view === 'manage' && ['allowance', 'model-allowance'].includes(section);
  return (
    <div
      className="work-item-actions"
      hidden={
        view !== 'overview' &&
        view !== 'manage' &&
        !canStop &&
        !draft.error &&
        !draft.comparison &&
        !allowanceProblem &&
        !(readOnly && (draft.value || allowanceDraft))
      }
    >
      <DraftRecovery draft={draft} preview={workActionDraftPreview} />
      {active && item.dispatchPaused && view === 'overview' && (
        <p role="status">
          {item.execution?.status === 'running' &&
            'The current turn may finish. '}
          New turns and publication are paused. The original allowance and
          expiry still apply.
        </p>
      )}
      {canStop && (
        <div className="app-actions">
          {active && view === 'overview' && !action.expired && (
            <>
              {!hasQuestion && (
                <Button disabled={disabled} onClick={() => onManage('input')}>
                  Add input…
                </Button>
              )}
              {(item.dispatchPaused ||
                (!hasQuestion && !item.execution?.error)) && (
                <Button
                  disabled={disabled}
                  onClick={() =>
                    void operation.act(
                      item.id,
                      item.dispatchPaused ? 'resume' : 'pause',
                      {
                        revision: item.revision,
                      },
                    )
                  }
                >
                  {item.dispatchPaused
                    ? 'Resume work'
                    : item.execution?.status === 'running'
                      ? 'Pause after turn'
                      : 'Pause work'}
                </Button>
              )}
            </>
          )}
          <Button disabled={disabled} onClick={() => onManage('stop')}>
            Stop work…
          </Button>
        </div>
      )}
      {view === 'overview' && question && (
        <section
          className="work-item-question"
          aria-label={
            readOnly
              ? 'Current decision'
              : completionQuestion
                ? 'Completion confirmation'
                : 'Question for you'
          }
        >
          <h3 id={questionTextId}>{question.text}</h3>
          {!readOnly && completionQuestion && (
            <div className="app-actions">
              <Button
                primary
                disabled={disabled}
                onClick={() =>
                  void operation.act(item.id, 'complete', {
                    revision: item.revision,
                  })
                }
              >
                Confirm done
              </Button>
              {!active && (
                <Button disabled={disabled} onClick={() => onManage('changes')}>
                  Request changes…
                </Button>
              )}
            </div>
          )}
          {!readOnly &&
          question.kind === 'question' &&
          question.options.length ? (
            <div className="app-actions">
              {question.options.map((option) => (
                <Button
                  key={option}
                  disabled={disabled}
                  onClick={() => edit({ intent: 'answer', content: option })}
                >
                  {option}
                </Button>
              ))}
            </div>
          ) : null}
          {!readOnly &&
            !completionQuestion &&
            intent !== 'answer' &&
            intent !== 'answer_continue' && (
              <Button disabled={disabled} onClick={() => choose('answer')}>
                Answer…
              </Button>
            )}
        </section>
      )}
      {!readOnly &&
        view === 'overview' &&
        !item.schedule &&
        !recoveryActive &&
        item.completionWait !== 'delivery' &&
        !intent &&
        !hasQuestion &&
        item.status !== 'stopping' && (
          <div className="app-actions">
            {tracking && (
              <Button
                primary={!hasNextDecision}
                disabled={disabled}
                onClick={() => onManage('complete')}
              >
                Mark done…
              </Button>
            )}
            {tracking && !item.reminder && (
              <Button disabled={disabled} onClick={() => onManage('reminder')}>
                Set reminder…
              </Button>
            )}
            {!active &&
              !item.result &&
              !item.reminder &&
              !workDeliveryActive(item) && (
                <Button
                  primary={!tracking && !hasNextDecision}
                  disabled={disabled}
                  onClick={() => choose('start')}
                >
                  {tracking ? 'Delegate to AI…' : 'Start work…'}
                </Button>
              )}
            {eligible && (
              <Button
                disabled={disabled || !contextReady}
                onClick={() => onManage('schedule')}
              >
                Schedule AI…
              </Button>
            )}
            {tracking && (
              <Button disabled={disabled} onClick={() => onManage('context')}>
                Add context…
              </Button>
            )}
            {!active &&
              item.result &&
              !item.completionWait &&
              item.completionMode === 'human' && (
                <Button
                  primary={!hasNextDecision}
                  disabled={disabled}
                  onClick={() => choose('complete')}
                >
                  Mark done…
                </Button>
              )}
          </div>
        )}
      {!readOnly &&
        view === 'manage' &&
        section === 'schedule' &&
        (eligible ? (
          <ScheduleForm
            item={item}
            members={members}
            contextReady={contextReady}
            availability={availability}
            operation={operation}
            onAllowance={() => onManage('allowance')}
          />
        ) : (
          <p role="alert">
            This Work changed. Return to the item to review its current state.
          </p>
        ))}
      {!readOnly && intent && (
        <WorkActionForm
          action={action}
          item={item}
          members={members}
          policies={policies}
          contextReady={contextReady}
          availability={availability}
          view={view}
          onViewChange={onViewChange}
          onManage={onManage}
          busy={operation.busy}
        />
      )}
      {savedInput &&
        (readOnly ||
          (item.completionWait &&
            savedIntent === 'complete' &&
            comment &&
            (view === 'overview' || section === 'complete')) ||
          (view === 'overview' &&
            (!hasQuestion || completionQuestion) &&
            content &&
            (savedIntent === 'answer' ||
              savedIntent === 'answer_continue'))) && (
          <section aria-label="Your saved input">
            <p>Your saved input</p>
            <pre>{savedInput}</pre>
          </section>
        )}
      {(allowanceProblem || (readOnly && allowanceDraft)) &&
        (readOnly ? !allowanceRecoveryOpen : !editingAllowance) && (
          <p
            className={allowanceProblem ? 'app-error' : undefined}
            role={allowanceProblem ? 'alert' : undefined}
          >
            {allowanceProblem || 'Your allowance draft is saved.'}{' '}
            <Button
              onClick={() => {
                if (readOnly) {
                  setAllowanceRecoveryOpen(true);
                  onViewChange('overview');
                } else {
                  onManage('allowance');
                }
              }}
            >
              Review allowance
            </Button>
          </p>
        )}
      <div hidden={readOnly || view !== 'manage' || section !== 'following'}>
        <p>
          {watches.length
            ? 'New messages from these conversations are added as context.'
            : 'No conversations linked.'}
        </p>
        {watches.map((watch) => (
          <div
            className="work-item-watch"
            key={`${watch.sourceId}:${watch.threadKey}`}
          >
            <span>
              {watch.sourceId === 'room'
                ? watch.threadKey === `${item.roomId}:room`
                  ? 'Room discussion'
                  : 'Replies to the original message'
                : `${watch.sourceId} · ${watch.threadKey}`}
            </span>
            <Button
              disabled={disabled}
              onClick={() =>
                void operation.act(item.id, 'unfollow', {
                  revision: item.revision,
                  sourceId: watch.sourceId,
                  threadKey: watch.threadKey,
                })
              }
            >
              Unlink
            </Button>
          </div>
        ))}
      </div>
      <div hidden={readOnly ? !allowanceRecoveryOpen : !editingAllowance}>
        <WorkItemAllowance
          item={item}
          operation={operation}
          onRecoveryChange={setAllowanceProblem}
          onDraftChange={setAllowanceDraft}
          modelRequestsOnly={editingAllowance && section === 'model-allowance'}
          readOnly={readOnly}
          contextReady={contextReady}
        />
      </div>
    </div>
  );
}
