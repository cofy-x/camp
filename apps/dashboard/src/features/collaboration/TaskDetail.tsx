import { useId, useState } from 'react';
import { Button, Tabs, type DesktopAPI } from '@cofy-x/camp-platinum';
import { taskFinished, taskStatusLabel } from '../../shared/api/taskStatus';
import { useRead } from '../../shared/reads/useRead';
import { workItemDetailPath, type WorkItem } from '../workitems/api';
import { Report } from '../../shared/content/Report';
import { TaskHistory } from './TaskHistory';
import { useTaskController } from './useTaskController';
import { TaskContinuation, TaskRecoveryFiles } from './TaskContinuation';
import { TaskSetup } from './TaskSetup';
import { TaskAllowanceNotice } from './TaskAllowanceNotice';
import { GoalHeading } from '../../shared/content/GoalHeading';

export function TaskDetail({
  id,
  desktop,
  onClose,
  onInspect,
  ownerId,
  roomId,
}: {
  id: string;
  desktop: DesktopAPI;
  onClose: () => void;
  onInspect: (id: string) => void;
  ownerId: string;
  roomId: string;
}) {
  const inputId = useId();
  const [tab, setTab] = useState('overview');
  const controller = useTaskController(id, ownerId, roomId);
  const {
    team,
    user,
    task,
    error,
    loadError,
    notice,
    pending,
    content,
    setContent,
    continueOpen,
    setContinueOpen,
    fromLatest,
    setFromLatest,
    fromRunId,
    setFromRunId,
    recoveryRun,
    recoveryLoaded,
    retryAvailable,
    invalidParticipants,
    submit,
    retry,
  } = controller;
  const mutationLocked = pending || retryAvailable;
  const invalidStartingFiles = Boolean(
    fromRunId &&
    recoveryLoaded &&
    recoveryRun?.runId !== fromRunId &&
    !retryAvailable,
  );
  const currentAgent = task?.participants.find(
    ({ agent }) => agent.id === task.currentAgentId,
  )?.agent;
  const manage = Boolean(
    task && (user.role === 'admin' || task.requestedByUserId === user.id),
  );
  const stopped = task && taskFinished(task.status);
  const recovering = task?.status === 'needs_attention';
  const work = useRead<{ item: WorkItem }>(
    recovering ? workItemDetailPath(ownerId) : null,
  );
  const owner = work.data?.item;
  const activeOwner =
    owner?.id === ownerId &&
    owner.roomId === roomId &&
    owner.activeTaskId === id;
  const scheduled = Boolean(activeOwner && owner.schedule);
  const limitReached =
    scheduled &&
    task &&
    (task.turnsUsed >= task.maxTurns ||
      task.modelRequestsUsed >= task.maxModelRequests);
  const canReview = manage && recovering && !task?.activeRunId;
  const canContinue = canReview && activeOwner && !limitReached;
  const savedFiles =
    canReview &&
    recoveryRun?.commit &&
    recoveryRun.runId &&
    !fromLatest &&
    (!fromRunId || fromRunId === recoveryRun.runId)
      ? recoveryRun
      : null;

  function openContinuation(runId = '') {
    setFromLatest(false);
    setFromRunId(runId);
    setContinueOpen(true);
  }

  function closeContinuation() {
    setContinueOpen(false);
    setFromRunId('');
    setFromLatest(false);
  }

  const submitDisabled =
    mutationLocked ||
    !content.trim() ||
    (continueOpen &&
      (!canContinue ||
        invalidParticipants ||
        invalidStartingFiles ||
        Boolean(fromRunId && !recoveryLoaded)));
  const question =
    task?.status === 'waiting_for_person' &&
    task.question &&
    !task.question.answer
      ? task.question
      : null;
  const inputForm =
    task && (!stopped || continueOpen) ? (
      <form
        className="collaboration-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (!submitDisabled) void submit(continueOpen ? 'continue' : 'input');
        }}
      >
        <div className="collaboration-input">
          <label htmlFor={inputId}>
            {continueOpen
              ? 'What should happen next?'
              : 'Add input for the next turn'}
          </label>
          <textarea
            id={inputId}
            className="p9-field"
            rows={3}
            maxLength={16000}
            required
            value={content}
            disabled={mutationLocked}
            onChange={(event) => setContent(event.target.value)}
          />
        </div>
        <div className="app-actions">
          <Button type="submit" primary disabled={submitDisabled}>
            {pending ? 'Saving…' : continueOpen ? 'Continue work' : 'Add Input'}
          </Button>
          {continueOpen && (
            <Button
              type="button"
              disabled={mutationLocked}
              onClick={closeContinuation}
            >
              Cancel
            </Button>
          )}
        </div>
      </form>
    ) : null;
  return (
    <section
      className="workspace-panel collaboration-panel collaboration-detail"
      aria-label="Session details"
    >
      <div className="workspace-panel-heading">
        <Button onClick={onClose}>Back to Work Item</Button>
      </div>
      {!task && !loadError && <p role="status">Loading session…</p>}
      {loadError && (
        <p className="app-error" role="alert">
          {loadError} <Button onClick={team.refresh}>Refresh</Button>
        </p>
      )}
      {error && (
        <p className="app-error" role="alert">
          {error}
          {retryAvailable && (
            <>
              <span>
                Check the original action before making further changes.
              </span>
              <Button disabled={pending} onClick={() => void retry()}>
                Retry Save
              </Button>
            </>
          )}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      {task && (
        <>
          <header className="collaboration-status">
            <GoalHeading goal={task.goal} level={2} />
            <p className="collaboration-state">
              <span>{taskStatusLabel(task.status)}</span>
              {currentAgent && ['queued', 'running'].includes(task.status) && (
                <span>
                  {currentAgent.name}
                  {task.status === 'running'
                    ? ' · working now'
                    : ' · next turn'}
                </span>
              )}
            </p>
          </header>
          {canReview && !activeOwner ? (
            <p className="collaboration-budget" role="status">
              {owner || work.error ? (
                <>
                  Check the current Work session before continuing.{' '}
                  <Button onClick={() => void work.refresh()}>
                    Refresh Work
                  </Button>
                </>
              ) : (
                'Checking the current allowance…'
              )}
            </p>
          ) : scheduled ? (
            <p className="collaboration-budget" role="status">
              {limitReached && 'This scheduled run reached its limit. '}
              Return to Work and end the schedule before changing the allowance,
              Agent, Runner or model.
            </p>
          ) : (
            <TaskAllowanceNotice
              task={task}
              canContinue={Boolean(canContinue)}
            />
          )}
          {task.error && (
            <p className="app-error" role="alert">
              {task.error}
            </p>
          )}
          <div className="app-actions collaboration-actions">
            {(task.publishedCommit || task.checkpointCommit) && (
              <Button
                primary={Boolean(task.publishedCommit)}
                onClick={() =>
                  void team.navigate({
                    app: 'library',
                    resourceId: task.resourceId,
                    commit: task.publishedCommit || task.checkpointCommit,
                    contextRoomId: task.roomId,
                  })
                }
              >
                {task.publishedCommit
                  ? 'Open Published Files'
                  : 'Open Task Draft'}
              </Button>
            )}
            {task.activeRunId && (
              <Button onClick={() => onInspect(task.activeRunId)}>
                View current work
              </Button>
            )}
            {canContinue && (
              <Button
                disabled={mutationLocked}
                onClick={
                  continueOpen ? closeContinuation : () => openContinuation()
                }
              >
                Continue…
              </Button>
            )}
          </div>
          {task.checkpointCommit && !task.publishedCommit && (
            <p className="collaboration-draft-note">
              Task draft · Room files have not been changed by this
              collaboration.
            </p>
          )}
          {savedFiles && (
            <TaskRecoveryFiles
              saved={savedFiles}
              selected={Boolean(fromRunId)}
              onReview={() =>
                !savedFiles.reviewPath
                  ? onInspect(savedFiles.runId)
                  : void team.navigate({
                      app: 'library',
                      resourceId: task.resourceId,
                      commit: savedFiles.commit,
                      path: savedFiles.reviewPath,
                      contextRoomId: task.roomId,
                    })
              }
              onChoose={
                canContinue && !continueOpen && !mutationLocked
                  ? openContinuation
                  : undefined
              }
            />
          )}
          {question && (
            <section
              className="collaboration-question"
              aria-label="Question for you"
            >
              <h3>{question.text}</h3>
              <Button onClick={onClose}>Answer in Work</Button>
            </section>
          )}
          {continueOpen && manage && (
            <TaskContinuation
              controller={controller}
              scheduled={scheduled}
              task={task}
              mutationLocked={mutationLocked}
              invalidStartingFiles={invalidStartingFiles}
            />
          )}
          {continueOpen && inputForm}
          <Tabs
            label="Session details"
            value={tab}
            onChange={setTab}
            tabs={[
              { id: 'overview', label: 'Overview' },
              { id: 'activity', label: 'Activity' },
              { id: 'setup', label: 'Session setup' },
            ]}
          >
            <div
              className="collaboration-tab-content"
              hidden={tab !== 'overview'}
            >
              {task.summary && (
                <section
                  className="collaboration-summary"
                  aria-label="Collaboration summary"
                >
                  <h3>
                    {task.status === 'completed' ? 'Result' : 'Latest update'}
                  </h3>
                  <Report
                    content={task.summary}
                    stateKey={`task-report:${task.id}`}
                  />
                </section>
              )}
              {['cancelled', 'interrupted'].includes(task.status) && (
                <p>
                  Start a new collaboration to run again. Saved task drafts
                  remain available.
                </p>
              )}
              {!question && !continueOpen && inputForm}
              {stopped &&
                !task.summary &&
                !task.checkpointCommit &&
                !task.publishedCommit && (
                  <p>No files were saved by this collaboration.</p>
                )}
            </div>
            <TaskHistory
              task={task}
              active={tab === 'activity'}
              onInspect={onInspect}
            />
            {tab === 'setup' && (
              <TaskSetup task={task} manage={manage} desktop={desktop} />
            )}
          </Tabs>
        </>
      )}
    </section>
  );
}
