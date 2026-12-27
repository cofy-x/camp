import { useEffect, useRef, useState } from 'react';
import { Button, PixelIcon, Select } from '@cofy-x/camp-platinum';
import type { FileVersion } from '../../shared/content/fileVersion';
import { useRead } from '../../shared/reads/useRead';
import { useTeam } from '../../team/TeamContext';
import type { Room } from '../workspace/api';
import type { WorkFilePage, WorkItem } from './api';
import { useWorkItemOperation } from './useWorkItemOperation';
import './WorkFiles.css';

export function sameFile(existing: FileVersion, file: FileVersion) {
  return (
    existing.resourceId === file.resourceId &&
    existing.path === file.path &&
    existing.commit === file.commit
  );
}

function attached(item: WorkItem, file: FileVersion) {
  return item.manualFiles?.some((existing) => sameFile(existing, file));
}

export function useAttachedFiles(item: WorkItem) {
  const [before, setBefore] = useState(0);
  const earlier = useRead<WorkFilePage>(
    before
      ? `/work-items/${encodeURIComponent(item.id)}/files?before=${before}`
      : null,
  );
  const page = before ? earlier.data : item;
  return {
    earlier,
    before,
    setBefore,
    files: page?.manualFiles ?? [],
    nextBefore: page?.manualFilesBefore,
  };
}

export function FilePageControls({
  page,
}: {
  page: ReturnType<typeof useAttachedFiles>;
}) {
  const { earlier, before, setBefore, nextBefore } = page;
  return (
    <>
      {earlier.error && (
        <p className="app-error" role="alert">
          {earlier.error}{' '}
          <Button onClick={() => void earlier.refresh()}>Retry</Button>
        </p>
      )}
      {before > 0 && earlier.loading && (
        <p role="status">Reading earlier files…</p>
      )}
      {(before > 0 || nextBefore) && (
        <div className="work-file-actions">
          {before > 0 && (
            <Button onClick={() => setBefore(0)}>Latest files</Button>
          )}
          {nextBefore && (
            <Button onClick={() => setBefore(nextBefore)}>Earlier files</Button>
          )}
        </div>
      )}
    </>
  );
}

export function WorkFiles({
  item,
  editable,
  onCreate,
  suggestedFile,
}: {
  item: WorkItem;
  editable: boolean;
  onCreate?: () => void;
  suggestedFile?: FileVersion;
}) {
  const team = useTeam();
  const attachButton = useRef<HTMLButtonElement>(null);
  const [picker, setPicker] = useState<{ file?: FileVersion } | null>(null);
  const page = useAttachedFiles(item);
  const operation = useWorkItemOperation(`file:${item.id}`, () => {
    setPicker(null);
    page.setBefore(0);
  });
  useEffect(() => {
    if (suggestedFile) setPicker({ file: suggestedFile });
  }, [suggestedFile]);
  const open =
    editable && picker && !(picker.file && attached(item, picker.file));
  const { files } = page;
  const execution = item.execution;
  if (!editable && !item.manualFiles?.length && !operation.blocked) return null;

  return (
    <section className="work-files" aria-label="Attached files">
      <div className="work-item-file-heading">
        <h3 className="work-section-title">
          {item.manualFiles?.length ? 'Attached files' : 'Files'}
        </h3>
        {editable && !open && (
          <div className="work-file-actions">
            {onCreate && (
              <Button
                variant="text"
                disabled={operation.blocked}
                onClick={onCreate}
              >
                New Document…
              </Button>
            )}
            <Button
              ref={attachButton}
              variant="text"
              disabled={operation.blocked}
              onClick={() => setPicker({})}
            >
              Attach File…
            </Button>
          </div>
        )}
      </div>
      {open && (
        <WorkFilePicker
          item={item}
          selected={picker.file}
          blocked={operation.blocked}
          onSelect={(file) => setPicker({ file })}
          onCancel={() => {
            setPicker(null);
            requestAnimationFrame(() =>
              attachButton.current?.focus({ preventScroll: true }),
            );
          }}
          onAttach={({ resourceId, commit, path }) =>
            void operation.act(item.id, 'attach_file', {
              revision: item.revision,
              file: { resourceId, commit, path },
            })
          }
          onCreate={onCreate}
        />
      )}
      {operation.feedback}
      {execution?.baselineCommit && !!item.manualFiles?.length && (
        <small>
          {item.activeTaskId ? 'Current' : 'Last'} session · Room version{' '}
          {execution.baselineCommit.slice(0, 8)}
          {!execution.inputFiles?.length && ' · Room files only'}
        </small>
      )}
      {files.length > 0 && (
        <ul className="work-item-files">
          {files.map(
            ({ resourceId, commit, path, attachedByName, createdAt }) => (
              <li key={`${resourceId}:${commit}:${path}`}>
                <div className="work-result-file">
                  <PixelIcon name="document" size={18} aria-hidden="true" />
                  <Button
                    variant="text"
                    title={`Open ${path} at ${commit.slice(0, 8)}`}
                    onClick={() =>
                      void team.navigate({
                        app: 'library',
                        resourceId,
                        commit,
                        path,
                        contextRoomId: item.roomId,
                        fromWorkId: item.id,
                      })
                    }
                  >
                    {path}
                  </Button>
                </div>
                <small>
                  {execution?.inputFiles?.some((file) =>
                    sameFile(file, { resourceId, commit, path }),
                  ) && <strong>Used as input · </strong>}
                  {commit.slice(0, 8)} · Attached by {attachedByName} ·{' '}
                  <time dateTime={createdAt}>
                    {new Date(createdAt).toLocaleString()}
                  </time>
                </small>
              </li>
            ),
          )}
        </ul>
      )}
      <FilePageControls page={page} />
    </section>
  );
}

function WorkFilePicker({
  item,
  selected,
  blocked,
  onSelect,
  onAttach,
  onCancel,
  onCreate,
}: {
  item: WorkItem;
  selected?: FileVersion;
  blocked: boolean;
  onSelect: (file: FileVersion | undefined) => void;
  onAttach: (file: FileVersion) => void;
  onCancel: () => void;
  onCreate?: () => void;
}) {
  const rooms = useRead<{ rooms: Room[] }>('/rooms');
  const resourceId = rooms.data?.rooms.find(
    (room) => room.id === item.roomId,
  )?.resourceId;
  const listing = useRead<{ files: string[]; commit: string }>(
    resourceId ? `/resources/${encodeURIComponent(resourceId)}/files` : null,
  );
  const { files = [], commit = '' } = listing.data ?? {};
  const error = rooms.error || listing.error;
  const current =
    selected &&
    selected.resourceId === resourceId &&
    selected.commit === commit &&
    files.includes(selected.path)
      ? selected
      : undefined;
  const loading = rooms.loading || listing.loading;
  const stale = selected && !current;
  return (
    <div
      className="work-file-picker"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !blocked) {
          event.preventDefault();
          event.stopPropagation();
          onCancel();
        }
      }}
    >
      {error ? (
        <p role="alert" className="app-error">
          {error}{' '}
          <Button
            onClick={() => void (rooms.error ? rooms : listing).refresh()}
          >
            Retry
          </Button>
        </p>
      ) : loading ? (
        <p role="status">Reading shared files…</p>
      ) : !resourceId ? (
        <p role="alert">This Room’s shared files are unavailable.</p>
      ) : !files.length ? (
        <p>No shared files yet. Publish a document in this Room first.</p>
      ) : (
        <>
          <Select
            label="Shared file"
            autoFocus
            value={current?.path ?? ''}
            disabled={blocked}
            onChange={(event) => {
              const path = event.target.value;
              onSelect(path ? { resourceId, commit, path } : undefined);
            }}
          >
            <option value="">Choose a file…</option>
            {files.map((path) => {
              const linked = attached(item, { resourceId, commit, path });
              return (
                <option key={path} value={path} disabled={linked}>
                  {linked ? `${path} (attached)` : path}
                </option>
              );
            })}
          </Select>
          {stale ? (
            <p role="alert">
              Room files changed. Choose the version to attach again.
            </p>
          ) : (
            <p>
              This saves a link to the shared version. Choose what to give the
              Agent when you start work.
            </p>
          )}
        </>
      )}
      <div className="work-file-actions">
        <Button disabled={blocked} onClick={onCancel}>
          Cancel
        </Button>
        {!loading && !error && resourceId && !files.length && onCreate ? (
          <Button primary disabled={blocked} onClick={onCreate}>
            New Document…
          </Button>
        ) : (
          <Button
            primary
            disabled={
              blocked ||
              !current ||
              Boolean(error) ||
              rooms.refreshing ||
              listing.refreshing
            }
            onClick={() => current && onAttach(current)}
          >
            Attach
          </Button>
        )}
      </div>
    </div>
  );
}
