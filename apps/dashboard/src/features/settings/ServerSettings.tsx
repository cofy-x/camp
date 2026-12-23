import { useEffect, useState } from 'react';
import { Button } from '@cofy-x/camp-platinum';
import { useRead } from '../../shared/reads/useRead';
import { useTeam } from '../../team/TeamContext';
import { importResource } from '../library/resource';
import type { EnvironmentSettings, StorageSettings } from './api';

// Keep the import draft while the administrator browses other sections.
// Only the selected section subscribes to its settings.
export function ServerSettings({
  section,
  onRunners,
  setError,
}: {
  section: string;
  onRunners: () => void;
  setError: (error: string) => void;
}) {
  const team = useTeam();
  const environmentRead = useRead<EnvironmentSettings>(
    '/settings/environments',
    { enabled: section === 'environments' },
  );
  const storageRead = useRead<StorageSettings>('/settings/storage', {
    enabled: section === 'storage',
  });
  const environment = environmentRead.data ?? null;
  const storage = storageRead.data ?? null;
  const panelRead = section === 'environments' ? environmentRead : storageRead;
  const panelLoading = panelRead.loading;
  const panelError = panelRead.error;
  const [pending, setPending] = useState(false);
  const [importName, setImportName] = useState('');
  const [importPath, setImportPath] = useState('');
  const [notice, setNotice] = useState('');
  useEffect(() => {
    if (section !== 'storage') setNotice('');
  }, [section]);
  if (section !== 'storage' && section !== 'environments') return null;
  return (
    <>
      {panelLoading && <p role="status">Loading settings…</p>}
      {panelError && (
        <div className="app-error" role="alert">
          <p>{panelError}</p>
          <Button onClick={() => void panelRead.refresh()}>
            Retry Settings
          </Button>
        </div>
      )}
      {section === 'environments' && environment && (
        <section
          className="camp-settings-environment"
          aria-label="Execution environment"
        >
          <dl>
            <dt>Execution</dt>
            <dd>{environment.platform}</dd>
            <dt>Server concurrency</dt>
            <dd>{environment.concurrency}</dd>
          </dl>
          <Button variant="text" onClick={onRunners}>
            Open Runners
          </Button>
          <p>Configure Room checks in Library under Environment.</p>
        </section>
      )}
      {section === 'storage' && (
        <>
          {storage && (
            <>
              <dl>
                <dt>Data folder</dt>
                <dd>
                  <code>{storage.dataDirectory}</code>
                </dd>
                <dt>Import folders</dt>
                <dd>
                  {storage.importRoots?.length
                    ? storage.importRoots.map((path) => (
                        <div key={path}>
                          <code>{path}</code>
                        </div>
                      ))
                    : 'None configured'}
                </dd>
              </dl>
              {Boolean(storage.importRoots?.length) && (
                <form
                  className="camp-settings-form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    setPending(true);
                    setError('');
                    void importResource(importName, importPath)
                      .then(({ resource }) => {
                        setNotice('Copy imported to Library.');
                        void team.navigate({
                          app: 'library',
                          resourceId: resource.id,
                        });
                        team.refresh();
                      })
                      .catch((error: unknown) =>
                        setError(
                          error instanceof Error
                            ? error.message
                            : 'Import failed.',
                        ),
                      )
                      .finally(() => setPending(false));
                  }}
                >
                  <fieldset>
                    <legend>Import from Server</legend>
                    <label>
                      Name
                      <input
                        className="p9-field"
                        required
                        value={importName}
                        onChange={(event) => setImportName(event.target.value)}
                      />
                    </label>
                    <label>
                      Server directory
                      <input
                        className="p9-field"
                        required
                        value={importPath}
                        onChange={(event) => setImportPath(event.target.value)}
                      />
                    </label>
                    <Button disabled={pending} type="submit">
                      Import Copy
                    </Button>
                  </fieldset>
                </form>
              )}
              <details className="camp-settings-details">
                <summary>Backup and storage</summary>
                <p>{storage.backups}</p>
                <p>{storage.versions}</p>
              </details>
            </>
          )}
          {notice && <p role="status">{notice}</p>}
        </>
      )}
    </>
  );
}
