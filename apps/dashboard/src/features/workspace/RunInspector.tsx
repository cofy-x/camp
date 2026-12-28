import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Tabs } from '@cofy-x/camp-platinum';
import { useTeam } from '../../team/TeamContext';
import { errorMessage } from '../../shared/api/http';
import { formatTimestamp } from '../../shared/content/formatTime';
import { isActiveRun, runStatusLabel } from '../../shared/api/runStatus';
import { workspaceApi } from './api';
import type { Message, Reference, RunTimeline } from './api';
import { useRunInspector, type RunOwner } from './useRunInspector';
import { summarizeActivity } from './activity';
import { fileURL } from '../../shared/content/fileVersion';
import { formatTokenUsage } from '../../shared/content/tokenUsage';
import { MarkdownContent } from '../../shared/content/MarkdownContent';
import { isLongReport } from '../../shared/content/Report';
import { References } from './References';
import { ResultFiles } from './ResultFiles';
import { RunDiagnostics } from './RunDiagnostics';
import { findRunReply } from './runMessages';
import {
  checkResultLabel,
  runChecksLabel,
  runFilesLabel,
} from './runPresentation';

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
  const [reply, setReply] = useState<Message | null>(null);
  const [replyError, setReplyError] = useState('');
  const [replyLoading, setReplyLoading] = useState(false);
  const [replyAttempt, setReplyAttempt] = useState(0);
  const [replyExpanded, setReplyExpanded] = useState(false);
  const [replyOpened, setReplyOpened] = useState(false);
  const acceptedReply = useRef<{ key: string; messageId?: string } | null>(
    null,
  );
  const tokenLabel = formatTokenUsage(run?.tokenUsage);
  const fileCount = run ? (run.fileCount ?? run.files?.length ?? 0) : 0;
  const plainReply = Boolean(
    terminal &&
    run?.status === 'succeeded' &&
    !run.taskId &&
    !fileCount &&
    !run.checksDeferred &&
    !run.environment?.checks?.length &&
    !run.checks?.length &&
    run.testExitCode === null,
  );
  const finishedAt = terminal ? run?.finishedAt : undefined;
  const roomId = run?.roomId;
  const threadRootId = run?.threadRootId;
  useEffect(() => {
    if (
      !terminal ||
      tab !== 'overview' ||
      !roomId ||
      threadRootId === undefined
    )
      return;
    const key = `${id}:${replyAttempt}`;
    if (acceptedReply.current?.key === key) return;
    const controller = new AbortController();
    setReplyLoading(true);
    void findRunReply({ id, roomId, threadRootId }, controller.signal)
      .then((message) => {
        if (controller.signal.aborted) return;
        setReply(message);
        if (acceptedReply.current?.messageId !== message?.id) {
          const shouldExpand = Boolean(
            message && !isLongReport(message.content),
          );
          setReplyExpanded(shouldExpand);
          if (shouldExpand) setReplyOpened(true);
        }
        acceptedReply.current = { key, messageId: message?.id };
        setReplyError('');
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          setReplyError(errorMessage(error, 'Could not load the Agent reply.'));
      })
      .finally(() => {
        if (!controller.signal.aborted) setReplyLoading(false);
      });
    return () => controller.abort();
  }, [id, terminal, tab, roomId, threadRootId, replyAttempt]);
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

  const activity = useMemo(
    () =>
      [...events]
        .reverse()
        .map((event) => ({ ...summarizeActivity(event), event })),
    [events],
  );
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
                <div className="workspace-run-overview">
                  <ResultFiles run={run} onReference={onReference} />
                  {replyLoading && <p role="status">Loading Agent reply…</p>}
                  {replyError && (
                    <p className="app-error" role="alert">
                      {replyError}{' '}
                      <Button
                        onClick={() => setReplyAttempt((value) => value + 1)}
                      >
                        Retry reply
                      </Button>
                    </p>
                  )}
                  {reply && (
                    <details
                      className="workspace-inspector-reply"
                      open={replyExpanded}
                      onToggle={(event) => {
                        if (event.currentTarget.open) setReplyOpened(true);
                        setReplyExpanded(event.currentTarget.open);
                      }}
                    >
                      <summary>Agent reply</summary>
                      {(replyOpened || replyExpanded) && (
                        <MarkdownContent content={reply.content} />
                      )}
                    </details>
                  )}
                  {!fileCount && !(plainReply && reply) && (
                    <p>
                      {!terminal
                        ? 'Files will appear here after work finishes.'
                        : 'No file changes were collected.'}
                    </p>
                  )}
                  {fileCount > 0 && !run.resultCommit && (
                    <p>
                      File changes were reported, but no captured version is
                      available.
                    </p>
                  )}
                  {fileCount > 0 &&
                    !run.filesLimited &&
                    run.files.every((file) => file.status === 'deleted') && (
                      <p>
                        Files were removed. Open Files to inspect the removals.
                      </p>
                    )}
                  <details
                    className="workspace-run-request"
                    open={inspector.requestOpen}
                    onToggle={(event) =>
                      inspector.setRequestOpen(event.currentTarget.open)
                    }
                  >
                    <summary>Original request</summary>
                    {detailsFeedback}
                    {details && (
                      <p className="workspace-message-text">{details.prompt}</p>
                    )}
                    <References
                      references={details?.references ?? []}
                      resources={[]}
                      onSource={onSource}
                    />
                    <Button onClick={() => onSource(run.originMessageId)}>
                      View request in chat
                    </Button>
                  </details>
                </div>
              )}
              {tab === 'activity' && (
                <>
                  {eventsError && (
                    <p className="app-error" role="alert">
                      {eventsError}{' '}
                      <Button onClick={() => void inspector.retryEvents()}>
                        Retry activity
                      </Button>
                    </p>
                  )}
                  {eventsPending && !events.length && (
                    <p role="status">Loading activity…</p>
                  )}
                  {(inspector.activityWindow?.hasOlder ||
                    inspector.activityWindow?.hasNewer ||
                    inspector.activityAnchored) && (
                    <div className="app-actions workspace-activity-navigation">
                      {inspector.activityWindow?.hasOlder && (
                        <Button
                          disabled={eventsPending}
                          onClick={() => openActivityPage('earlier')}
                        >
                          Earlier activity
                        </Button>
                      )}
                      {inspector.activityWindow?.hasNewer && (
                        <Button
                          disabled={eventsPending}
                          onClick={() => openActivityPage('later')}
                        >
                          Later activity
                        </Button>
                      )}
                      {inspector.activityAnchored && (
                        <Button
                          disabled={eventsPending}
                          onClick={() => openActivityPage()}
                        >
                          Latest activity
                        </Button>
                      )}
                    </div>
                  )}
                  <ol
                    className="workspace-event-log"
                    aria-label="Execution activity"
                    tabIndex={0}
                    onPointerDown={inspector.pinActivity}
                    onWheel={inspector.pinActivity}
                    onTouchMove={inspector.pinActivity}
                    onKeyDown={(event) => {
                      if (
                        !event.defaultPrevented &&
                        [
                          'ArrowUp',
                          'ArrowDown',
                          'PageUp',
                          'PageDown',
                          'Home',
                          'End',
                          ' ',
                        ].includes(event.key)
                      )
                        inspector.pinActivity();
                    }}
                  >
                    {activity.map(({ event, label, detail }) => (
                      <li key={event.seq}>
                        <header>
                          <strong>{label}</strong>
                          <time dateTime={event.createdAt}>
                            {new Date(event.createdAt).toLocaleTimeString()}
                          </time>
                        </header>
                        {detail && <p>{detail}</p>}
                      </li>
                    ))}
                  </ol>
                  {!activity.length && !eventsPending && !eventsError && (
                    <p>No activity to show yet.</p>
                  )}
                </>
              )}
              {tab === 'files' && (
                <>
                  {detailsFeedback}
                  {run.resultCommit && Boolean(run.files?.length) && (
                    <div className="app-actions">
                      <a
                        href={workspaceApi.patchURL(run.id)}
                        download={`${run.id}.patch`}
                      >
                        Download Patch
                      </a>
                    </div>
                  )}
                  {!(run.fileCount ?? run.files?.length) && (
                    <p>
                      {!terminal
                        ? 'Changes are collected after the agent finishes.'
                        : 'No file changes were collected.'}
                    </p>
                  )}
                  {details?.files?.map((file) => (
                    <details className="workspace-file-change" key={file.path}>
                      <summary className="p9-body-text">
                        {file.path} · {file.status}
                      </summary>
                      {run.resultCommit && file.status !== 'deleted' && (
                        <div className="workspace-result-file-actions">
                          {run.published && (
                            <Button
                              onClick={() =>
                                void team.navigate({
                                  app: 'library',
                                  resourceId: run.resourceId,
                                  path: file.path,
                                  commit: run.resultCommit,
                                  contextRoomId: run.roomId,
                                })
                              }
                            >
                              Open in Files
                            </Button>
                          )}
                          <Button
                            onClick={() =>
                              onReference({
                                kind: 'file',
                                resourceId: run.resourceId,
                                commit: run.resultCommit,
                                path: file.path,
                                title: file.path,
                                sourceRunId: run.id,
                                sourceStatus: run.status,
                                published: run.published,
                              })
                            }
                          >
                            Use as reference
                          </Button>
                          <a
                            href={fileURL({
                              resourceId: run.resourceId,
                              path: file.path,
                              commit: run.resultCommit,
                            })}
                            download={file.path.split('/').at(-1)}
                          >
                            Download File
                          </a>
                        </div>
                      )}
                      <div className="workspace-file-comparison">
                        <div>
                          <strong>Before</strong>
                          <pre tabIndex={0}>
                            {file.status === 'added'
                              ? '(File did not exist)'
                              : file.before || '(Empty file)'}
                          </pre>
                        </div>
                        <div>
                          <strong>After</strong>
                          <pre tabIndex={0}>
                            {file.status === 'deleted'
                              ? '(File deleted)'
                              : file.after || '(Empty file)'}
                          </pre>
                        </div>
                      </div>
                    </details>
                  ))}
                </>
              )}
              {tab === 'checks' && (
                <>
                  {detailsFeedback}
                  <p>
                    Checks: <strong>{runChecksLabel(run)}</strong>
                  </p>
                  {details?.checks?.map((check, index) => (
                    <details
                      className="workspace-run-check"
                      key={index}
                      open={['Failed', 'Interrupted'].includes(
                        checkResultLabel(check, run),
                      )}
                    >
                      <summary className="p9-body-text">
                        {check.name} · {checkResultLabel(check, run)}
                        {check.exitCode !== null && check.exitCode !== 0
                          ? ` (exit ${check.exitCode})`
                          : ''}
                      </summary>
                      <code>{check.command}</code>
                      <pre tabIndex={0}>
                        {check.output || 'No output recorded.'}
                      </pre>
                    </details>
                  ))}
                </>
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
