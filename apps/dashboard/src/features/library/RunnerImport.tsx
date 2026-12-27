import { isRunnerResultStatus } from '../../shared/api/runnerResult';
import { useEffect, useRef, useState } from 'react';
import { Button, PixelIcon, Select } from '@cofy-x/camp-platinum';
import { useAccount } from '../../team/AuthContext';
import { useTeam } from '../../team/TeamContext';
import { useRead } from '../../shared/reads/useRead';
import { canManageRunner, runnersApi, type SourceImport } from '../runners/api';
import {
  importPending,
  importStatusLabel,
  mergeImportStatus,
  runnerStatus,
} from '../runners/presentation';
import { RoomSetup } from '../settings/RoomSetup';
import { useRunnerSources, useRunners } from '../runners/useRunners';
import {
  currentImportSources,
  readImportReceipt,
  saveImportState,
  submitImport,
  useImportState,
  type ImportFields,
  type ImportReceipt,
} from './sourceImportState';

type RunnerImportProps = { onClose: (restoreFocus?: boolean) => void };

export function RunnerImport({ onClose }: RunnerImportProps) {
  const [inspected, setInspected] = useState<SourceImport>();
  return (
    <ImportPanel
      key={inspected?.id}
      inspected={inspected}
      onInspect={setInspected}
      onClose={onClose}
    />
  );
}

function ImportPanel({
  inspected,
  onInspect,
  onClose,
}: RunnerImportProps & {
  inspected?: SourceImport;
  onInspect: (item?: SourceImport) => void;
}) {
  const { user } = useAccount();
  const team = useTeam();
  const { runners, loading, error: runnerError, refresh } = useRunners();
  const state = useImportState(user.id);
  const storedReceipt = state && 'draft' in state ? null : state;
  const receipt: ImportReceipt | null = inspected
    ? { importId: inspected.id }
    : storedReceipt;
  const draft =
    !inspected && state && 'draft' in state ? state.draft : undefined;
  const initial = inspected ?? draft ?? receipt?.input;
  const [fields, setFields] = useState<ImportFields>(() => ({
    runnerId: initial?.runnerId ?? '',
    sourceId: initial?.sourceId ?? '',
    roomName: initial?.roomName ?? '',
  }));
  const { runnerId, sourceId, roomName } = draft ?? fields;
  const [accepted, setValue] = useState<SourceImport | null>(inspected ?? null);
  const [operationError, setError] = useState('');
  const [submittingId, setSubmittingId] = useState('');
  const [cancellingId, setCancellingId] = useState('');
  const submitting = Boolean(
    submittingId &&
    submittingId === receipt?.input?.requestId &&
    !receipt.importId,
  );
  const [navigation, setNavigation] = useState(0);
  const announced = useRef('');
  const panel = useRef<HTMLElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const runner = runners.find((item) => item.id === runnerId);
  const importRunners = runners.filter(
    (item) => item.enabled && !item.revoked && canManageRunner(user, item),
  );
  const sourceRunner = importRunners.find((item) => item.id === runnerId);
  const sourcesRead = useRunnerSources(sourceRunner?.id, !receipt);
  const observedSources = sourcesRead.data?.sources;
  const sources = currentImportSources(observedSources);
  const source = sources?.find((item) => item.id === sourceId);
  const importId = receipt?.importId;
  const importRead = useRead<{ sourceImport: SourceImport }>(
    importId ? `/source-imports/${encodeURIComponent(importId)}` : null,
  );
  const value =
    !importRead.accessDenied && accepted?.id === importId ? accepted : null;
  const terminal = value !== null && isRunnerResultStatus(value.status);
  const active = Boolean(receipt && !terminal);
  const cancelTarget =
    !importRead.accessDenied && (!value || importPending(value))
      ? importId
      : undefined;
  const cancelDisabled =
    cancellingId === cancelTarget || value?.status === 'cancelling';
  const historyRead = useRead<{ sourceImports: SourceImport[] }>(
    '/source-imports',
    { enabled: !active },
  );
  const historyError = historyRead.error;
  const sourceError = sourcesRead.error;
  const error = importRead.accessDenied
    ? importRead.error
    : draft?.error || operationError || importRead.error;
  const recentImports = (historyRead.data?.sourceImports ?? []).filter(
    (item) => item.id !== value?.id,
  );

  useEffect(() => {
    content.current?.scrollTo({ top: 0 });
    panel.current?.focus({ preventScroll: true });
  }, [navigation]);

  useEffect(() => {
    if (!importRead.data) {
      if (importRead.accessDenied) setValue(null);
      return;
    }
    setValue((current) =>
      mergeImportStatus(current, importRead.data!.sourceImport),
    );
    setError('');
  }, [importRead.data, importRead.accessDenied]);

  useEffect(() => {
    if (value?.status === 'succeeded' && announced.current !== value.id) {
      announced.current = value.id;
      refresh();
    }
  }, [value, refresh]);

  function editFields(change: Partial<ImportFields>) {
    const next = { runnerId, sourceId, roomName, ...change };
    setFields(next);
    if (draft)
      saveImportState(user.id, { draft: { ...next, error: draft.error } });
  }

  async function start() {
    if (receipt?.importId) return;
    if (!receipt && (!source?.available || !roomName.trim())) return;
    const input = receipt?.input ?? {
      requestId: crypto.randomUUID(),
      runnerId,
      sourceId,
      expectedSourceRevision: source!.revision,
      roomName: roomName.trim(),
    };
    setSubmittingId(input.requestId);
    setError('');
    try {
      const result = await submitImport(user.id, input, observedSources);
      if (result) setValue((current) => mergeImportStatus(current, result));
    } catch (error) {
      // A closed panel cannot refresh its former Runner scope under another session.
      if (!panel.current) return;
      if (!readImportReceipt(user.id)) {
        void sourcesRead.refresh();
        refresh();
      }
      setError(
        error instanceof Error
          ? error.message
          : 'Could not confirm the import request.',
      );
    } finally {
      setSubmittingId((current) =>
        current === input.requestId ? '' : current,
      );
    }
  }

  function isSelectedImport(id: string) {
    return (
      panel.current &&
      (inspected?.id ?? readImportReceipt(user.id)?.importId) === id
    );
  }

  async function cancel() {
    if (!cancelTarget || cancelDisabled) return;
    setCancellingId(cancelTarget);
    setError('');
    try {
      const result = await runnersApi.cancelImport(cancelTarget);
      if (isSelectedImport(cancelTarget))
        setValue((current) => mergeImportStatus(current, result.sourceImport));
    } catch (error) {
      if (!isSelectedImport(cancelTarget)) return;
      setError(
        error instanceof Error
          ? error.message
          : 'Could not cancel this import.',
      );
    } finally {
      setCancellingId((current) => (current === cancelTarget ? '' : current));
    }
  }

  return (
    <section
      className="camp-runner-import"
      aria-label="Import from Runner"
      ref={panel}
      tabIndex={-1}
    >
      <header className="app-toolbar camp-import-heading">
        <Button onClick={() => onClose(true)}>Back to Files</Button>
        {inspected && (
          <Button onClick={() => onInspect()}>Back to Import Draft</Button>
        )}
      </header>
      <div className="camp-import-content" ref={content}>
        <div className="camp-import-page">
          {runnerError && (
            <p className="app-error" role="alert">
              {runnerError} <Button onClick={refresh}>Retry Runners</Button>
            </p>
          )}
          {!receipt ? (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void start();
              }}
            >
              <p className="camp-import-intro">
                Bring a directory into a new Room to work on with your team.
              </p>
              <fieldset className="app-control-group">
                <legend>Directory snapshot</legend>
                <div className="camp-import-source-fields">
                  <Select
                    label="Source Runner"
                    value={sourceRunner?.id ?? ''}
                    disabled={loading}
                    onChange={(event) => {
                      const next = event.target.value;
                      if (next === runnerId) return;
                      editFields({ runnerId: next, sourceId: '' });
                    }}
                  >
                    <option value="" disabled>
                      Choose Runner
                    </option>
                    {importRunners.map((runner) => (
                      <option key={runner.id} value={runner.id}>
                        {runner.name} · {runnerStatus(runner)}
                      </option>
                    ))}
                  </Select>
                  {sourceRunner && (
                    <Select
                      label="Registered directory"
                      value={sourceId}
                      disabled={!sources}
                      onChange={(event) =>
                        editFields({ sourceId: event.target.value })
                      }
                    >
                      <option value="" disabled>
                        Choose Source
                      </option>
                      {sources?.map((source) => (
                        <option
                          key={source.id}
                          value={source.id}
                          disabled={!source.available}
                        >
                          {source.alias}
                          {source.available ? '' : ' · Unavailable'}
                        </option>
                      ))}
                    </Select>
                  )}
                </div>
                {!loading && !runnerError && !importRunners.length && (
                  <div className="camp-import-next">
                    <p>
                      Connect a Runner to import your directories, or ask
                      another Runner's owner to import a snapshot.
                    </p>
                    <Button
                      type="button"
                      onClick={() => void team.navigate({ app: 'runners' })}
                    >
                      Open Runners
                    </Button>
                  </div>
                )}
                {sourceRunner && !sourceError && !sources && (
                  <p role="status">Loading registered sources…</p>
                )}
                {sources && !sources.length && (
                  <p>
                    No sources are registered on this Runner. Its operator can
                    add a directory alias in the Runner configuration.
                  </p>
                )}
                {sourceError && (
                  <p className="app-error" role="alert">
                    {sourceError}{' '}
                    <Button onClick={() => void sourcesRead.refresh()}>
                      Retry Sources
                    </Button>
                  </p>
                )}
                <label>
                  New Room name
                  <input
                    className="p9-field"
                    required
                    maxLength={120}
                    value={roomName}
                    onChange={(event) =>
                      editFields({ roomName: event.target.value })
                    }
                  />
                </label>
                <p className="camp-import-consequence">
                  Agent changes are saved to Camp; the original directory stays
                  unchanged.
                </p>
                <div className="camp-import-actions">
                  <Button
                    type="submit"
                    primary
                    disabled={!source?.available || !roomName.trim()}
                  >
                    Import Snapshot
                  </Button>
                </div>
                {sourceRunner && !sourceRunner.online && (
                  <p>This snapshot will wait until the Runner reconnects.</p>
                )}
              </fieldset>
            </form>
          ) : importRead.accessDenied ? null : (
            <div className="camp-import-progress">
              <div className="camp-import-result-heading">
                <PixelIcon
                  name={value?.status === 'succeeded' ? 'room' : 'folder'}
                  size={32}
                />
                <div>
                  <p className="camp-import-status" role="status">
                    {value
                      ? importStatusLabel(value.status)
                      : submitting
                        ? 'Submitting import…'
                        : 'Import receipt not confirmed'}
                  </p>
                  <h3>
                    {value?.roomName ||
                      receipt.input?.roomName ||
                      'Directory import'}
                  </h3>
                </div>
              </div>
              <dl className="camp-import-facts">
                <dt>Runner</dt>
                <dd>
                  {runner?.name ||
                    value?.runnerId ||
                    receipt.input?.runnerId ||
                    'Loading…'}
                </dd>
                {(value?.sourceAlias || source?.alias) && (
                  <>
                    <dt>Directory</dt>
                    <dd>{value?.sourceAlias || source?.alias}</dd>
                  </>
                )}
              </dl>
              {value?.error && (
                <p className="app-error" role="alert">
                  {value.error}
                </p>
              )}
              {!receipt.importId && (
                <div className="camp-import-next">
                  <p>
                    Retry retrieves the same request and cannot create a second
                    Room.
                  </p>
                  <div className="camp-import-actions">
                    <Button disabled={submitting} onClick={() => void start()}>
                      Check Import Receipt
                    </Button>
                  </div>
                </div>
              )}
              {cancelTarget && (
                <div className="camp-import-next">
                  <p>
                    {value?.status === 'cancelling'
                      ? 'Waiting for the Runner to stop and clean up.'
                      : value?.status === 'queued' && runner && !runner.online
                        ? 'This import will start when the Runner reconnects.'
                        : 'You can leave this view and return to follow the import.'}
                  </p>
                  <div className="camp-import-actions">
                    <Button
                      disabled={cancelDisabled}
                      onClick={() => void cancel()}
                    >
                      {cancelDisabled ? 'Stopping…' : 'Cancel Import'}
                    </Button>
                  </div>
                </div>
              )}
              {value?.status === 'succeeded' && value.roomId && (
                <div className="camp-import-next">
                  <p>
                    Open the snapshot or choose an Agent to start work here.
                  </p>
                  <RoomSetup
                    roomId={value.roomId}
                    preferredRunnerId={value.runnerId}
                  />
                  <div className="camp-import-actions">
                    <Button
                      onClick={() =>
                        void team.navigate({ roomId: value.roomId! })
                      }
                    >
                      Open Room
                    </Button>
                    {value.resourceId && (
                      <Button
                        onClick={() =>
                          void team
                            .navigate({
                              app: 'library',
                              resourceId: value.resourceId,
                              contextRoomId: value.roomId,
                            })
                            .then((opened) => {
                              if (opened) onClose();
                            })
                        }
                      >
                        Open Imported Files
                      </Button>
                    )}
                  </div>
                </div>
              )}
              {terminal && !inspected && (
                <div className="camp-import-another">
                  <Button
                    onClick={() => {
                      saveImportState(user.id, null);
                      setValue(null);
                      setError('');
                      setNavigation((current) => current + 1);
                    }}
                  >
                    Import Another Snapshot
                  </Button>
                </div>
              )}
            </div>
          )}
          {error && (
            <p className="app-error" role="alert">
              {error}
              {active && !inspected
                ? ' The import may still be active; its receipt is preserved.'
                : ''}{' '}
              {importRead.error && (
                <Button onClick={() => void importRead.refresh()}>
                  Retry Import Status
                </Button>
              )}
            </p>
          )}
          {!active && (recentImports.length > 0 || historyError) && (
            <section
              className="camp-import-history"
              aria-label="Recent imports"
            >
              {historyError && (
                <p className="app-error" role="alert">
                  {historyError}{' '}
                  <Button onClick={() => void historyRead.refresh()}>
                    Retry History
                  </Button>
                </p>
              )}
              {recentImports.length > 0 && (
                <details>
                  <summary>Recent imports</summary>
                  <ul>
                    {recentImports.slice(0, 20).map((item) => (
                      <li key={item.id}>
                        <div>
                          <strong>{item.roomName}</strong>
                          <span>
                            {importStatusLabel(item.status)} ·{' '}
                            {item.sourceAlias}
                          </span>
                        </div>
                        <Button
                          onClick={() => {
                            if (draft || inspected) {
                              onInspect(item);
                              return;
                            }
                            saveImportState(user.id, { importId: item.id });
                            setValue(item);
                            setFields({
                              runnerId: item.runnerId,
                              sourceId: item.sourceId,
                              roomName: item.roomName,
                            });
                            setError('');
                            setNavigation((current) => current + 1);
                          }}
                        >
                          View Import
                        </Button>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </section>
          )}
        </div>
      </div>
    </section>
  );
}
