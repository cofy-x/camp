import { useId, useState } from 'react';
import { Button, Tabs, type DesktopAPI } from '@cofy-x/camp-platinum';
import { taskFinished, taskStatusLabel } from '../../shared/api/taskStatus';
import { Report } from '../../shared/content/Report';
import { TaskHistory } from './TaskHistory';
import { useTaskController } from './useTaskController';
import { TaskContinuation } from './TaskContinuation';
import { TaskSetup } from './TaskSetup';
import { TaskAllowanceNotice } from './TaskAllowanceNotice';
import { GoalHeading } from '../../shared/content/GoalHeading';

export function TaskDetail({
  id,
  desktop,
  onClose,
  onInspect,
  backLabel = 'Back to Collaborations',
}: {
  id: string;
  desktop: DesktopAPI;
  onClose: () => void;
  onInspect: (id: string) => void;
  backLabel?: string;
}) {
  const inputId = useId();
  const [tab, setTab] = useState('overview');
  const controller = useTaskController(id, desktop);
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
    fromRunId,
    recoveryRun,
    recoveryLoaded,
    retryAvailable,
    invalidParticipants,
    submit,
    retry,
    cancel,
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
  const canContinue =
    manage &&
    task &&
    ['needs_attention', 'waiting_for_person'].includes(task.status);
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
          void submit(
            continueOpen ? 'continue' : question ? 'answer' : 'input',
          );
        }}
      >
        <div className="collaboration-input">
          <label htmlFor={inputId}>
            {continueOpen
              ? 'What should happen next?'
              : question
                ? 'Your answer'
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
          <Button
            type="submit"
            primary
            disabled={
              mutationLocked ||
              !content.trim() ||
              invalidStartingFiles ||
              (continueOpen && invalidParticipants)
            }
          >
            {pending
              ? 'Saving…'
              : continueOpen
                ? 'Continue collaboration'
                : question
                  ? 'Answer and Continue'
                  : 'Add Input'}
          </Button>
          {continueOpen && (
            <Button
              type="button"
              disabled={mutationLocked}
              onClick={() => setContinueOpen(false)}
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
      aria-label="Collaboration details"
    >
      <div className="workspace-panel-heading">
        <Button onClick={onClose}>{backLabel}</Button>
      </div>
      {!task && !loadError && <p role="status">Loading collaboration…</p>}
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
          <TaskAllowanceNotice task={task} canContinue={Boolean(canContinue)} />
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
                onClick={() => setContinueOpen(!continueOpen)}
              >
                Continue…
              </Button>
            )}
            {manage && !stopped && (
              <Button
                disabled={mutationLocked || task.status === 'cancelling'}
                onClick={() => void cancel()}
              >
                Stop…
              </Button>
            )}
          </div>
          {task.checkpointCommit && !task.publishedCommit && (
            <p className="collaboration-draft-note">
              Task draft · Room files have not been changed by this
              collaboration.
            </p>
          )}
          {question && (
            <section
              className="collaboration-question"
              aria-label="Question for you"
            >
              <h3>{question.text}</h3>
              {Boolean(question.options?.length) && (
                <div className="app-actions">
                  {question.options.map((option) => (
                    <Button
                      key={option}
                      disabled={mutationLocked}
                      onClick={() => setContent(option)}
                    >
                      {option}
                    </Button>
                  ))}
                </div>
              )}
              {!continueOpen && inputForm}
            </section>
          )}
          {continueOpen && manage && (
            <TaskContinuation
              controller={controller}
              task={task}
              mutationLocked={mutationLocked}
              invalidStartingFiles={invalidStartingFiles}
            />
          )}
          {continueOpen && inputForm}
          <Tabs
            label="Collaboration details"
            value={tab}
            onChange={setTab}
            tabs={[
              { id: 'overview', label: 'Overview' },
              { id: 'activity', label: 'Activity' },
              { id: 'setup', label: 'Task setup' },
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
