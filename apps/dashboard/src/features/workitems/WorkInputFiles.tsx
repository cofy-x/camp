import { useState } from 'react';
import { Button, Checkbox } from '@cofy-x/camp-platinum';
import { FilePreview } from '../../shared/content/FilePreview';
import type { FileVersion } from '../../shared/content/fileVersion';
import type { WorkItem } from './api';
import type { WorkAction } from './useWorkAction';
import { useAttachedFiles, FilePageControls, sameFile } from './WorkFiles';

export function WorkInputFiles({
  item,
  action,
}: {
  item: WorkItem;
  action: WorkAction;
}) {
  const { shared, values, edit } = action;
  const page = useAttachedFiles(item);
  const baseline = shared.data?.commit;
  const selected = values.inputFiles ?? [];
  if (shared.error || (!shared.loading && !baseline))
    return (
      <p role="alert" className="app-error">
        {shared.error || 'Room files are unavailable.'}{' '}
        <Button onClick={() => void shared.refresh()}>Retry</Button>
      </p>
    );
  if (!baseline) return <p role="status">Checking Room files…</p>;

  // Keep all granted editions visible and removable, even across pages.
  const files = [
    ...selected.filter(
      (file) => !page.files.some((row) => sameFile(row, file)),
    ),
    ...page.files,
  ];
  const changed = !!values.baselineCommit && values.baselineCommit !== baseline;
  const choose = (inputFiles?: FileVersion[]) =>
    edit({ inputFiles, baselineCommit: inputFiles && baseline });
  return (
    <section aria-label="Input files" className="work-input-files">
      <h3 className="work-section-title">Input files</h3>
      <p>
        Work starts from Room version <code>{baseline.slice(0, 8)}</code>.{' '}
        Select exact attachments to add as read-only references.
      </p>
      {changed && (
        <p role="alert" className="app-error">
          The Room changed since you chose your inputs.{' '}
          <Button onClick={() => choose(selected)}>Use new Room version</Button>
        </p>
      )}
      <ul className="work-item-files">
        {files.map(({ resourceId, commit, path }) => {
          const file = { resourceId, commit, path };
          const picked = selected.some((entry) => sameFile(entry, file));
          const current = shared.data?.files.includes(path)
            ? baseline
            : undefined;
          return (
            <li key={`${resourceId}:${commit}:${path}`}>
              <Checkbox
                disabled={changed || (!picked && selected.length >= 8)}
                checked={picked}
                onChange={() => {
                  const result = picked
                    ? selected.filter((entry) => !sameFile(entry, file))
                    : [...selected, file];
                  choose(result.length ? result : undefined);
                }}
              >
                {path} · <code>{commit.slice(0, 8)}</code>
                {commit !== baseline && (
                  <strong>
                    {' '}
                    ·{' '}
                    {current
                      ? 'Earlier Room version'
                      : 'Missing from current Room files'}
                  </strong>
                )}
              </Checkbox>
              <CompareInput key={baseline} file={file} current={current} />
            </li>
          );
        })}
      </ul>
      <FilePageControls page={page} />
      {selected.length >= 8 && (
        <p role="status">
          Eight references selected. Remove one to add another.
        </p>
      )}
      <Checkbox
        label="Use Room files only"
        disabled={changed}
        checked={values.inputFiles?.length === 0}
        onChange={(event) => choose(event.target.checked ? [] : undefined)}
      />
    </section>
  );
}

function CompareInput({
  file,
  current,
}: {
  file: FileVersion;
  current?: string;
}) {
  const [preview, setPreview] = useState('');
  return (
    <>
      <div className="work-file-actions">
        <Button
          variant="text"
          aria-pressed={preview === file.commit}
          onClick={() => setPreview(preview === file.commit ? '' : file.commit)}
        >
          Preview attached
        </Button>
        {current && current !== file.commit && (
          <Button
            variant="text"
            aria-pressed={preview === current}
            onClick={() => setPreview(preview === current ? '' : current)}
          >
            Preview current
          </Button>
        )}
      </div>
      {preview && (
        <FilePreview
          file={{ ...file, commit: preview }}
          renderHeader={(actions) => (
            <div className="work-file-actions">
              <strong>
                {preview === file.commit ? 'Attached' : 'Current Room'} version
                · {preview.slice(0, 8)}
              </strong>
              {actions}
            </div>
          )}
        />
      )}
    </>
  );
}
