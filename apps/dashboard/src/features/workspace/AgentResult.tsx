import { isRunnerResultStatus } from '../../shared/api/runnerResult';
import { Button } from '@cofy-x/camp-platinum';
import type { Message, Reference, RunTimeline } from './api';
import { Report } from '../../shared/content/Report';
import { ResultFiles } from './ResultFiles';
import { runChecksLabel, runFilesLabel } from './runPresentation';

export function AgentResult({
  message,
  run,
  onInspect,
  onReference,
}: {
  message: Message;
  run?: RunTimeline;
  onInspect: (id: string) => void;
  onReference: (reference: Reference) => void;
}) {
  const result = run && isRunnerResultStatus(run.status) ? run : undefined;
  const count = result?.fileCount ?? result?.files?.length ?? 0;
  const plainReply =
    result?.status === 'succeeded' &&
    !result.taskId &&
    !count &&
    !result.checksDeferred &&
    !result.environment?.checks?.length &&
    !result.checks?.length &&
    result.testExitCode === null;
  const details = (
    <>
      {result && (
        <div className="workspace-result-facts">
          {!plainReply && (
            <>
              <strong>{runFilesLabel(result)}</strong>
              <span>Checks: {runChecksLabel(result)}</span>
            </>
          )}
          <Button variant="text" onClick={() => onInspect(result.id)}>
            Details
            {count ? ` · ${count} ${count === 1 ? 'file' : 'files'}` : ''}
          </Button>
        </div>
      )}
      {!run && message.runId && (
        <Button variant="text" onClick={() => onInspect(message.runId)}>
          Details
        </Button>
      )}
      {run?.error && <p className="app-error">{run.error}</p>}
      {result && <ResultFiles run={result} onReference={onReference} />}
    </>
  );
  return (
    <section className="workspace-agent-result" aria-label="Work result">
      <Report
        content={message.content}
        kind="reply"
        stateKey={`reply-expanded:${message.id}`}
        details={details}
      />
    </section>
  );
}
