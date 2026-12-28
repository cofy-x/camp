import { useRef, useState } from 'react';
import { Button, Tabs } from '@cofy-x/camp-platinum';
import { errorMessage } from '../../shared/api/http';
import { isActiveRun, runStatusLabel } from '../../shared/api/runStatus';
import { formatTimestamp } from '../../shared/content/formatTime';
import { formatTokenUsage } from '../../shared/content/tokenUsage';
import { useTeam } from '../../team/TeamContext';
import type { Reference, RunTimeline } from './api';
import { workspaceApi } from './api';
import { RunDiagnostics } from './RunDiagnostics';
import {
  RunActivityTab,
  RunChecksTab,
  RunFilesTab,
  RunOverviewTab,
  useRunReply,
} from './RunInspectorTabs';
import { runChecksLabel, runFilesLabel } from './runPresentation';
import { useRunInspector, type RunOwner } from './useRunInspector';

export function RunInspector({
  id,
  onClose,
  backLabel = 'Back to Discussion',
  onReference,
  onAsk,
  onSource,
  onOpenTask,
  owner,
}: {
  owner?: RunOwner;
  id: string;
  onClose: () => void;
  backLabel?: string;
  onReference: (reference: Reference) => void;
  onAsk: (run: RunTimeline) => void;
  onSource: (messageId: string) => void;
  onOpenTask?: (taskId: string) => void;
}) {
  const team = useTeam();
  const inspector = useRunInspector(id, owner);
  const root = useRef<HTMLElement>(null);
  const {
    run,
    terminal,
    stopped,
    tab,
    setTab,
    details,
    detailsError,
    events,
    eventsPending,
    eventsError,
    error,
  } = inspector;
  const [stopError, setStopError] = useState('');
  const [stopping, setStopping] = useState(false);
  const replyState = useRunReply({
    id,
    enabled: terminal && tab === 'overview',
    roomId: run?.roomId,
    threadRootId: run?.threadRootId,
  });
  const tokenLabel = formatTokenUsage(run?.tokenUsage);
  const finishedAt = terminal ? run?.finishedAt : undefined;
  const detailsFeedback = detailsError ? (
    <p className="app-error" role="alert">
      {detailsError}{' '}
      <Button
        onClick={() => void inspector.retryDetails()}
        disabled={inspector.detailsPending}
      >
        Retry details
      </Button>
    </p>
  ) : !details ? (
    <p role="status">Loading execution details…</p>
  ) : null;

  async function stop() {
    setStopping(true);
    setStopError('');
    try {
      const result = await workspaceApi.cancel(id);
      stopped(result.run);
    } catch (error) {
      setStopError(errorMessage(error, 'Could not stop this work.'));
    } finally {
      setStopping(false);
    }
  }

  function openActivityPage(direction?: 'earlier' | 'later') {
    if (direction) inspector.activityPage(direction);
    else inspector.latestActivity();
    root.current?.scrollTo({ top: 0 });
    root.current?.scrollIntoView({ block: 'start' });
  }

  return (
    <section
      ref={root}
      className="workspace-inspector workspace-panel"
      aria-label="Work details"
    >
      <div className="workspace-inspector-content">
        <div className="workspace-panel-heading">
          <h2>{run?.agentSnapshot.name ?? 'Agent'}</h2>
          <Button onClick={onClose}>{backLabel}</Button>
        </div>
        {error && (
          <p className="app-error" role="alert">
            {error}
            {run && ' Existing output is preserved.'}{' '}
            <Button onClick={() => void inspector.retry()}>
              {owner ? 'Retry progress' : 'Retry'}
            </Button>
          </p>
        )}
        {run ? (
          <>
            <div className="workspace-run-summary">
              <div className="workspace-run-outcome">
                <strong>{runStatusLabel(run.status)}</strong>
                <span>{terminal ? runFilesLabel(run) : 'Results pending'}</span>
                <span>Checks: {runChecksLabel(run)}</span>
              </div>
              <div className="app-actions">
                {run.taskId ? (
                  <Button
                    onClick={() => {
                      if (onOpenTask) onOpenTask(run.taskId!);
                      else
                        void team.navigate({
                          app: 'workspace',
                          roomId: run.roomId,
                          taskId: run.taskId,
                          workItemId: run.workItemId,
                        });
                    }}
                  >
                    {onOpenTask ? 'Open session' : 'Open work'}
                  </Button>
                ) : isActiveRun(run) ? (
                  <Button
                    disabled={stopping || run.status === 'cancelling'}
                    onClick={() => void stop()}
                  >
                    {stopping || run.status === 'cancelling'
                      ? 'Stopping…'
                      : 'Stop'}
                  </Button>
                ) : terminal ? (
                  <Button onClick={() => onAsk(run)}>Ask agent…</Button>
                ) : null}
              </div>
            </div>
            <div className="workspace-run-context">
              <span>
                Runner:{' '}
                {run.runnerName ||
                  (run.runnerId
                    ? 'Assigned Runner'
                    : 'Server (local execution)')}
              </span>
              <span>
                {finishedAt ? 'Finished' : 'Requested'}{' '}
                <time dateTime={finishedAt || run.createdAt}>
                  {formatTimestamp(finishedAt || run.createdAt)}
                </time>
              </span>
              {run.agentSnapshot.access === 'read' && (
                <span>Read-only access</span>
              )}
              {tokenLabel && <span>Tokens: {tokenLabel}</span>}
            </div>
            {run.waitingReason && isActiveRun(run) && (
              <p role="status">{run.waitingReason}</p>
            )}
            {run.status === 'cancelling' && (
              <p role="status">
                Stopping work and waiting for cleanup confirmation.
              </p>
            )}
            {run.sessionMode === 'new' && run.sessionGeneration > 1 && (
              <p className="workspace-run-notice">
                This task rebuilt its context from visible conversation
                messages.
              </p>
            )}
            {run.error && (
              <p role="alert" className="app-error">
                {run.error}
              </p>
            )}
            {stopError && (
              <p role="alert" className="app-error">
                {stopError}
              </p>
            )}
            <Tabs
              label="Work details"
              tabs={[
                { id: 'overview', label: 'Overview' },
                {
                  id: 'files',
                  label: `Files (${run.fileCount ?? run.files?.length ?? 0})`,
                },
                { id: 'activity', label: 'Activity' },
                { id: 'checks', label: 'Checks' },
              ]}
              value={tab}
              onChange={setTab}
            >
              {tab === 'overview' && (
                <RunOverviewTab
                  run={run}
                  terminal={terminal}
                  details={details}
                  detailsFeedback={detailsFeedback}
                  requestOpen={inspector.requestOpen}
                  onRequestOpenChange={inspector.setRequestOpen}
                  onReference={onReference}
                  onSource={onSource}
                  replyState={replyState}
                />
              )}
              {tab === 'activity' && (
                <RunActivityTab
                  events={events}
                  eventsPending={eventsPending}
                  eventsError={eventsError}
                  activityWindow={inspector.activityWindow}
                  activityAnchored={inspector.activityAnchored}
                  onRetryEvents={() => void inspector.retryEvents()}
                  onOpenActivityPage={openActivityPage}
                  onPinActivity={inspector.pinActivity}
                />
              )}
              {tab === 'files' && (
                <RunFilesTab
                  run={run}
                  terminal={terminal}
                  details={details}
                  detailsFeedback={detailsFeedback}
                  onReference={onReference}
                />
              )}
              {tab === 'checks' && (
                <RunChecksTab
                  run={run}
                  details={details}
                  detailsFeedback={detailsFeedback}
                />
              )}
            </Tabs>
            <RunDiagnostics id={run.id} />
          </>
        ) : (
          !error && <p role="status">Loading work details…</p>
        )}
      </div>
    </section>
  );
}
