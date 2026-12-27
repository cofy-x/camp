import { useEffect, useId, useRef, useState } from 'react';
import { Button, Select } from '@cofy-x/camp-platinum';
import { useRead, useReadStore } from '../../shared/reads/useRead';
import { modelSettingsPath, settingsApi, type ModelSettings } from './api';

const modelFields = [
  'model',
  'baseUrl',
  'reasoningEffort',
  'maxTokens',
  'maxSteps',
  'timeoutSeconds',
] as const;

export const modelEditsWarning =
  'Save or discard the model edits before leaving.';
export const modelSavingWarning = 'Wait for model settings to finish saving.';

type ModelPanelProps = {
  onSaved: () => void;
  onExitBlock: (reason: string) => void;
  exitMessage: string;
  onReadiness: () => void;
};

type ModelValues = Pick<ModelSettings, (typeof modelFields)[number]>;

export function ModelPanel(props: ModelPanelProps) {
  const read = useRead<ModelSettings>(modelSettingsPath);
  return (
    <>
      {read.data && <ModelForm {...props} saved={read.data} />}
      {read.error && (
        <div className="app-error" role="alert">
          {read.error}{' '}
          <Button onClick={() => void read.refresh()}>
            Retry Model Settings
          </Button>
        </div>
      )}
      {!read.data && !read.error && (
        <p role="status">Loading model settings…</p>
      )}
    </>
  );
}

function ModelForm({
  saved,
  onSaved,
  onExitBlock,
  exitMessage,
  onReadiness,
}: ModelPanelProps & { saved: ModelSettings }) {
  const fieldId = useId();
  const store = useReadStore();
  const form = useRef<HTMLFormElement>(null);
  const [draft, setDraft] = useState<Partial<ModelValues>>({});
  const [apiKey, setAPIKey] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testNotice, setTestNotice] = useState('');
  const [testError, setTestError] = useState('');
  const [notice, setNotice] = useState('');

  const edits: Partial<ModelValues> = {};
  for (const field of modelFields)
    if (
      field in draft &&
      draft[field] !== saved[field] &&
      !saved.fields[field]?.overridden
    )
      Object.assign(edits, { [field]: draft[field] });
  const value = { ...saved, ...edits };
  const key = saved.fields.apiKey?.overridden ? '' : apiKey;
  const changed = Boolean(key || Object.keys(edits).length);

  function edit<K extends keyof ModelValues>(field: K, next: ModelValues[K]) {
    setNotice('');
    setTestNotice('');
    setTestError('');
    setDraft((current) => {
      const updated = { ...current };
      if (next === saved[field]) delete updated[field];
      else updated[field] = next;
      return updated;
    });
  }

  async function testConnection() {
    if (pending || testing || changed || !value.apiKeyConfigured) return;
    setTesting(true);
    setTestError('');
    setTestNotice('');
    try {
      const result = await settingsApi.testModelConnection();
      if (!form.current) return onSaved();
      if (result.status === 'ready') setTestNotice(result.detail);
      else setTestError(result.detail);
      onSaved();
    } catch (error) {
      if (!form.current) return;
      setTestError(
        error instanceof Error
          ? error.message
          : 'Could not test the model connection.',
      );
    } finally {
      if (form.current) setTesting(false);
    }
  }

  async function save(clearAPIKey = false) {
    if (pending) return;
    setPending(true);
    setError('');
    setNotice('');
    try {
      const { saved: result, auditWarning } = await settingsApi.saveModel(
        clearAPIKey
          ? { clearApiKey: true }
          : { ...edits, apiKey: key || undefined },
      );
      store.acceptWrite(modelSettingsPath, saved, result);
      if (!form.current) return onSaved();
      if (!clearAPIKey) {
        setDraft({});
        setAPIKey('');
      }
      if (auditWarning) setError(auditWarning);
      else
        setNotice(clearAPIKey ? 'Saved key cleared.' : 'Model settings saved.');
      onSaved();
    } catch (error) {
      if (!form.current || store.rejectWrite(modelSettingsPath, error)) return;
      setError(
        error instanceof Error ? error.message : 'Settings were not saved.',
      );
    } finally {
      setPending(false);
    }
  }

  useEffect(() => {
    onExitBlock(
      pending ? modelSavingWarning : changed ? modelEditsWarning : '',
    );
  }, [changed, onExitBlock, pending]);
  useEffect(() => () => onExitBlock(''), [onExitBlock]);

  const source = (field: string) => {
    const info = saved.fields[field];
    const names = {
      environment: 'Server environment',
      'env-file': 'Server .env',
      managed: 'Team settings',
      default: 'Default',
    };
    return `${names[info?.source ?? 'default']}${info?.overridden ? ' · Locked' : ''}`;
  };
  return (
    <form
      ref={form}
      className="camp-settings-form camp-model-form"
      aria-label="Model settings"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <div className="camp-model-fields">
        <fieldset disabled={pending} aria-label="Model connection">
          <label>
            <span className="camp-settings-field-heading">
              <span>Model</span>
              <small
                id={`${fieldId}-model-source`}
                hidden={!saved.fields.model?.overridden}
              >
                {source('model')}
              </small>
            </span>
            <input
              className="p9-field"
              required
              aria-label="Model"
              aria-describedby={`${fieldId}-model-source`}
              value={value.model}
              disabled={saved.fields.model?.overridden}
              onChange={(event) => edit('model', event.target.value)}
            />
          </label>
          <label>
            <span className="camp-settings-field-heading">
              <span>API base URL</span>
              <small
                id={`${fieldId}-base-url-source`}
                hidden={!saved.fields.baseUrl?.overridden}
              >
                {source('baseUrl')}
              </small>
            </span>
            <input
              className="p9-field"
              required
              type="url"
              aria-label="API base URL"
              aria-describedby={`${fieldId}-base-url-source`}
              value={value.baseUrl}
              disabled={saved.fields.baseUrl?.overridden}
              onChange={(event) => edit('baseUrl', event.target.value)}
            />
          </label>
          <label>
            <span className="camp-settings-field-heading">
              <span>API key</span>
              <small
                id={`${fieldId}-api-key-source`}
                hidden={!saved.fields.apiKey?.overridden}
              >
                {source('apiKey')}
              </small>
            </span>
            <input
              className="p9-field"
              type="password"
              autoComplete="off"
              aria-label="API key"
              aria-describedby={`${fieldId}-api-key-source`}
              value={key}
              disabled={saved.fields.apiKey?.overridden}
              placeholder={
                value.apiKeyConfigured
                  ? saved.fields.apiKey?.overridden
                    ? 'Configured'
                    : 'Configured · leave blank to keep'
                  : 'Enter API key'
              }
              onChange={(event) => {
                setNotice('');
                setAPIKey(event.target.value);
              }}
            />
          </label>
        </fieldset>
        <details
          className="camp-settings-details camp-request-limits"
          onInvalidCapture={(event) => {
            event.currentTarget.open = true;
            // WebKit does not move focus into a disclosure opened during
            // validation. Focus the form's first invalid field consistently.
            event.currentTarget
              .closest('form')
              ?.querySelector<HTMLInputElement>('input:invalid')
              ?.focus();
          }}
        >
          <summary>Request limits</summary>
          <fieldset disabled={pending} aria-label="Request limits">
            <Select
              label="Reasoning effort"
              value={value.reasoningEffort ?? ''}
              disabled={saved.fields.reasoningEffort?.overridden}
              aria-describedby={`${fieldId}-reasoning-source`}
              onChange={(event) =>
                edit(
                  'reasoningEffort',
                  event.target.value as ModelSettings['reasoningEffort'],
                )
              }
            >
              <option value="">Provider default</option>
              <option value="off">Off</option>
              <option value="low">Low</option>
              <option value="high">High</option>
              <option value="max">Max</option>
            </Select>
            <small
              id={`${fieldId}-reasoning-source`}
              hidden={!saved.fields.reasoningEffort?.overridden}
            >
              {source('reasoningEffort')}
            </small>
            <div className="camp-budget-fields">
              {(['maxTokens', 'maxSteps', 'timeoutSeconds'] as const).map(
                (field) => (
                  <label key={field}>
                    {
                      {
                        maxTokens: 'Output tokens / request',
                        maxSteps: 'Observed model steps',
                        timeoutSeconds: 'Run timeout (seconds)',
                      }[field]
                    }
                    <input
                      className="p9-field"
                      type="number"
                      min={1}
                      required
                      aria-label={
                        {
                          maxTokens: 'Output tokens / request',
                          maxSteps: 'Observed model steps',
                          timeoutSeconds: 'Run timeout (seconds)',
                        }[field]
                      }
                      aria-describedby={`${fieldId}-${field}-source`}
                      value={value[field]}
                      disabled={saved.fields[field]?.overridden}
                      onChange={(event) =>
                        edit(field, Number(event.target.value))
                      }
                    />
                    <small
                      id={`${fieldId}-${field}-source`}
                      hidden={!saved.fields[field]?.overridden}
                    >
                      {source(field)}
                    </small>
                  </label>
                ),
              )}
            </div>
            <p className="camp-settings-note">
              Reasoning and answer tokens share the output allowance. Output
              tokens apply per model request; steps and timeout apply per Run.
              These limits are not a billing cap.
            </p>
          </fieldset>
        </details>
        <details className="camp-settings-details">
          <summary>Configuration details</summary>
          <p>
            Locked fields are set by the server. Configuration priority: process
            environment, selected .env file, team settings, defaults.
          </p>
          <p>
            API keys stay on the server and are never shown here. Saved changes
            apply to new requests; queued work keeps its existing settings.
          </p>
          <dl aria-label="Configuration sources">
            {[
              ['model', 'Model'],
              ['reasoningEffort', 'Reasoning effort'],
              ['baseUrl', 'API base URL'],
              ['apiKey', 'API key'],
              ['maxTokens', 'Output tokens'],
              ['maxSteps', 'Observed model steps'],
              ['timeoutSeconds', 'Run timeout'],
            ].map(([field, label]) => (
              <div key={field}>
                <dt>{label}</dt>
                <dd>{source(field)}</dd>
              </div>
            ))}
          </dl>
        </details>
      </div>
      <footer className="camp-model-footer">
        {exitMessage && (
          <p className="app-error" role="alert">
            {exitMessage}
          </p>
        )}
        {error && (
          <div className="app-error" role="alert">
            {error}
          </div>
        )}
        {testError && (
          <div className="app-error" role="alert">
            {testError}
          </div>
        )}
        {notice && <p role="status">{notice}</p>}
        {testNotice && <p role="status">{testNotice}</p>}
        <div className="app-actions">
          {!changed && !pending && (
            <Button variant="text" onClick={onReadiness}>
              View setup status
            </Button>
          )}
          {!changed && value.apiKeyConfigured && (
            <Button
              type="button"
              disabled={pending || testing}
              onClick={() => void testConnection()}
            >
              {testing ? 'Testing…' : 'Test Connection'}
            </Button>
          )}
          {changed && (
            <Button
              disabled={pending || testing}
              onClick={() => {
                setDraft({});
                setAPIKey('');
                setError('');
                setNotice('');
                setTestError('');
                setTestNotice('');
              }}
            >
              Discard Edits
            </Button>
          )}
          {value.apiKeyConfigured && !saved.fields.apiKey?.overridden && (
            <Button
              type="button"
              disabled={pending || testing}
              onClick={() => void save(true)}
            >
              Clear Saved Key
            </Button>
          )}
          <Button
            primary
            type="submit"
            disabled={pending || testing || !changed}
          >
            {pending ? 'Saving…' : 'Save Model Settings'}
          </Button>
        </div>
      </footer>
    </form>
  );
}
