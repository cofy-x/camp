import { Button } from '@cofy-x/camp-platinum';
import { formatTimestamp } from '../../shared/content/formatTime';
import type { Readiness } from './api';
import { RoomSetup } from './RoomSetup';

type Component = Readiness['components'][number];

function observationTime(value?: string) {
  return formatTimestamp(value);
}

function statusLabel(item: Component) {
  if (item.status === 'ready') return 'Ready';
  if (item.status === 'unknown') return 'Not checked';
  if (item.status === 'missing') return 'Unavailable';
  return 'Failed';
}

export function GettingReady({
  readiness,
  loading,
  error,
  onRefresh,
  onTestModel,
  testingModel,
  testModelMessage,
  testModelError,
  onSection,
  onRunners,
  roomId,
  onRoom,
  onWork,
  onDiscussion,
}: {
  readiness: Readiness | null;
  loading: boolean;
  error: string;
  onRefresh: () => void;
  onTestModel?: () => void;
  testingModel?: boolean;
  testModelMessage?: string;
  testModelError?: string;
  onSection: (section: 'models') => void;
  onRunners: (connect?: boolean) => void;
  roomId: string;
  onRoom: (id: string) => void;
  onWork: () => void;
  onDiscussion?: () => void;
}) {
  const component = (id: string) =>
    readiness?.components.find((item) => item.id === id);
  const model = component('model');
  const connection = component('connection');
  const runtime = component('execution');
  const firstTask = component('first-task');
  const existingRunner = runtime?.issue === 'runner_unavailable';
  const next =
    model?.status !== 'ready'
      ? {
          title: 'Connect a model',
          detail:
            'Save your model settings. Your provider key stays on the Server.',
          action: 'Configure Model…',
          run: () => onSection('models'),
        }
      : runtime?.status !== 'ready' || !readiness?.ready
        ? existingRunner
          ? {
              title: 'Check your Runners',
              action: 'Open Runners',
              run: () => onRunners(),
            }
          : {
              title: 'Connect a Runner',
              detail:
                'Connect a supported Mac or Linux machine for Agent work.',
              action: 'Connect Runner…',
              run: () => onRunners(true),
            }
        : null;
  return (
    <section className="camp-getting-ready" aria-label="Getting Ready">
      {error && (
        <div className="app-error" role="alert">
          <p>
            {error}
            {readiness ? ' Previous observations are shown below.' : ''}
          </p>
        </div>
      )}
      {loading && !readiness && <p role="status">Loading setup status…</p>}
      {readiness && (
        <section className="camp-preparation-next" aria-label="Next setup step">
          {next ? (
            <>
              <div>
                <h3>{next.title}</h3>
                {next.detail && <p>{next.detail}</p>}
              </div>
              <Button primary onClick={next.run}>
                {next.action}
              </Button>
            </>
          ) : (
            <RoomSetup roomId={roomId} onRoom={onRoom} />
          )}
        </section>
      )}
      {readiness && (
        <dl className="camp-preparation-status" aria-label="Setup status">
          <div>
            <dt>Model settings</dt>
            <dd>
              <strong className={model?.status}>
                {model?.status === 'ready'
                  ? 'Configured'
                  : model?.status === 'unknown' || !model
                    ? 'Not checked'
                    : 'Setup required'}
              </strong>
              {model && ['missing', 'error'].includes(model.status) && (
                <p>{model.detail}</p>
              )}
            </dd>
          </div>
          <div>
            <dt>Model connection</dt>
            <dd>
              <strong className={connection?.status}>
                {connection?.status === 'ready'
                  ? 'Response observed'
                  : !connection || connection.status === 'unknown'
                    ? 'Not verified'
                    : 'Last connection failed'}
              </strong>
              {connection &&
                ['missing', 'error'].includes(connection.status) && (
                  <p>{connection.detail}</p>
                )}
              {testModelError && (
                <p className="app-error" role="alert">
                  {testModelError}
                </p>
              )}
              {testModelMessage && <p role="status">{testModelMessage}</p>}
            </dd>
          </div>
          <div>
            <dt>Runner reports</dt>
            <dd>
              <strong className={runtime?.status}>
                {runtime?.status === 'ready' ? 'Available' : 'Unavailable'}
              </strong>
              {runtime?.status !== 'ready' && (
                <p>
                  {runtime?.detail ||
                    'Open Diagnostic details to review setup.'}
                </p>
              )}
            </dd>
          </div>
          <div>
            <dt>Native task</dt>
            <dd>
              <strong>
                {firstTask?.status === 'ready'
                  ? 'Succeeded previously'
                  : 'Not yet verified'}
              </strong>
            </dd>
          </div>
        </dl>
      )}
      <div className="camp-preparation-check">
        {onDiscussion && (
          <Button onClick={onDiscussion}>Back to Discussion</Button>
        )}
        <Button onClick={onWork}>Open Work</Button>
        {onTestModel && model?.status === 'ready' && (
          <Button disabled={Boolean(testingModel)} onClick={onTestModel}>
            {testingModel ? 'Testing…' : 'Test Connection'}
          </Button>
        )}
        <Button disabled={loading} onClick={onRefresh}>
          {loading
            ? 'Refreshing Status…'
            : error
              ? 'Retry Status'
              : 'Refresh Status'}
        </Button>
      </div>
      {readiness && (
        <details className="camp-preparation-diagnostics">
          <summary>Diagnostic details</summary>
          {readiness.checkedAt && (
            <p>Status refreshed: {observationTime(readiness.checkedAt)}</p>
          )}
          <ul className="camp-readiness">
            {readiness.components.map((item) => (
              <li key={item.id} className={item.status}>
                <div className="camp-diagnostic-heading">
                  <strong>{item.label}</strong>
                  <span>{statusLabel(item)}</span>
                </div>
                <p>{item.detail}</p>
                {item.checkedAt && (
                  <small>Observed {observationTime(item.checkedAt)}</small>
                )}
                {(item.lastFailureAt || item.lastSuccessAt) && (
                  <details>
                    <summary>Previous observations</summary>
                    {item.lastSuccessAt && (
                      <p>
                        Last success: {observationTime(item.lastSuccessAt)} ·{' '}
                        {item.lastSuccess}
                      </p>
                    )}
                    {item.lastFailureAt && (
                      <p>
                        Last failure: {observationTime(item.lastFailureAt)} ·{' '}
                        {item.lastFailure}
                      </p>
                    )}
                  </details>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
