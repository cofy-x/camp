import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button } from '@cofy-x/camp-platinum';
import { errorMessage } from '../../shared/api/http';
import { fileURL } from '../../shared/content/fileVersion';
import { MarkdownContent } from '../../shared/content/MarkdownContent';
import { isLongReport } from '../../shared/content/Report';
import { useTeam } from '../../team/TeamContext';
import { summarizeActivity } from './activity';
import type {
  Message,
  Reference,
  RunActivityItem,
  RunActivityWindow,
  RunTimeline,
} from './api';
import { workspaceApi } from './api';
import type { useRunInspector } from './useRunInspector';
import { References } from './References';
import { ResultFiles } from './ResultFiles';
import { findRunReply } from './runMessages';
import { checkResultLabel, runChecksLabel } from './runPresentation';

type InspectorDetails = ReturnType<typeof useRunInspector>['details'];

function useRunReply({
  id,
  enabled,
  roomId,
  threadRootId,
}: {
  id: string;
  enabled: boolean;
  roomId?: string;
  threadRootId?: string;
}) {
  const [reply, setReply] = useState<Message | null>(null);
  const [replyError, setReplyError] = useState('');
  const [replyLoading, setReplyLoading] = useState(false);
  const [replyAttempt, setReplyAttempt] = useState(0);
  const [replyExpanded, setReplyExpanded] = useState(false);
  const [replyOpened, setReplyOpened] = useState(false);
  const acceptedReply = useRef<{ key: string; messageId?: string } | null>(
    null,
  );

  useEffect(() => {
    if (!enabled || !roomId || threadRootId === undefined) return;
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
  }, [id, enabled, roomId, threadRootId, replyAttempt]);

  return {
    reply,
    replyError,
    replyLoading,
    replyExpanded,
    replyOpened,
    setReplyExpanded,
    setReplyOpened,
    retryReply: () => setReplyAttempt((value) => value + 1),
  };
}

export function RunOverviewTab({
  id,
  run,
  terminal,
  details,
  detailsFeedback,
  requestOpen,
  onRequestOpenChange,
  onReference,
  onSource,
}: {
  id: string;
  run: RunTimeline;
  terminal: boolean;
  details: InspectorDetails;
  detailsFeedback: ReactNode;
  requestOpen: boolean;
  onRequestOpenChange: (open: boolean) => void;
  onReference: (reference: Reference) => void;
  onSource: (messageId: string) => void;
}) {
  const fileCount = run.fileCount ?? run.files?.length ?? 0;
  const plainReply = Boolean(
    terminal &&
    run.status === 'succeeded' &&
    !run.taskId &&
    !fileCount &&
    !run.checksDeferred &&
    !run.environment?.checks?.length &&
    !run.checks?.length &&
    run.testExitCode === null,
  );
  const {
    reply,
    replyError,
    replyLoading,
    replyExpanded,
    replyOpened,
    setReplyExpanded,
    setReplyOpened,
    retryReply,
  } = useRunReply({
    id,
    enabled: terminal,
    roomId: run.roomId,
    threadRootId: run.threadRootId,
  });

  return (
    <div className="workspace-run-overview">
      <ResultFiles run={run} onReference={onReference} />
      {replyLoading && <p role="status">Loading Agent reply…</p>}
      {replyError && (
        <p className="app-error" role="alert">
          {replyError} <Button onClick={retryReply}>Retry reply</Button>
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
        <p>File changes were reported, but no captured version is available.</p>
      )}
      {fileCount > 0 &&
        !run.filesLimited &&
        run.files.every((file) => file.status === 'deleted') && (
          <p>Files were removed. Open Files to inspect the removals.</p>
        )}
      <details
        className="workspace-run-request"
        open={requestOpen}
        onToggle={(event) => onRequestOpenChange(event.currentTarget.open)}
      >
        <summary>Original request</summary>
        {detailsFeedback}
        {details && <p className="workspace-message-text">{details.prompt}</p>}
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
  );
}

export function RunActivityTab({
  events,
  eventsPending,
  eventsError,
  activityWindow,
  activityAnchored,
  onRetryEvents,
  onOpenActivityPage,
  onPinActivity,
}: {
  events: RunActivityItem[];
  eventsPending: boolean;
  eventsError: string;
  activityWindow?: RunActivityWindow;
  activityAnchored: boolean;
  onRetryEvents: () => void;
  onOpenActivityPage: (direction?: 'earlier' | 'later') => void;
  onPinActivity: () => void;
}) {
  const activity = useMemo(
    () =>
      [...events]
        .reverse()
        .map((event) => ({ ...summarizeActivity(event), event })),
    [events],
  );
  return (
    <>
      {eventsError && (
        <p className="app-error" role="alert">
          {eventsError} <Button onClick={onRetryEvents}>Retry activity</Button>
        </p>
      )}
      {eventsPending && !events.length && (
        <p role="status">Loading activity…</p>
      )}
      {(activityWindow?.hasOlder ||
        activityWindow?.hasNewer ||
        activityAnchored) && (
        <div className="app-actions workspace-activity-navigation">
          {activityWindow?.hasOlder && (
            <Button
              disabled={eventsPending}
              onClick={() => onOpenActivityPage('earlier')}
            >
              Earlier activity
            </Button>
          )}
          {activityWindow?.hasNewer && (
            <Button
              disabled={eventsPending}
              onClick={() => onOpenActivityPage('later')}
            >
              Later activity
            </Button>
          )}
          {activityAnchored && (
            <Button
              disabled={eventsPending}
              onClick={() => onOpenActivityPage()}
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
        onPointerDown={onPinActivity}
        onWheel={onPinActivity}
        onTouchMove={onPinActivity}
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
            onPinActivity();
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
  );
}

export function RunFilesTab({
  run,
  terminal,
  details,
  detailsFeedback,
  onReference,
}: {
  run: RunTimeline;
  terminal: boolean;
  details: InspectorDetails;
  detailsFeedback: ReactNode;
  onReference: (reference: Reference) => void;
}) {
  const team = useTeam();
  return (
    <>
      {detailsFeedback}
      {run.resultCommit && Boolean(run.files?.length) && (
        <div className="app-actions">
          <a href={workspaceApi.patchURL(run.id)} download={`${run.id}.patch`}>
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
  );
}

export function RunChecksTab({
  run,
  details,
  detailsFeedback,
}: {
  run: RunTimeline;
  details: InspectorDetails;
  detailsFeedback: ReactNode;
}) {
  return (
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
          <pre tabIndex={0}>{check.output || 'No output recorded.'}</pre>
        </details>
      ))}
    </>
  );
}
