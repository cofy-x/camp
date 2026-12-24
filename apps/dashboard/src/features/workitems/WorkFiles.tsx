import { useEffect, useRef, useState } from 'react';
import { Button, PixelIcon, Select } from '@cofy-x/camp-platinum';
import type { FileVersion } from '../../shared/content/fileVersion';
import { useRead } from '../../shared/reads/useRead';
import { useTeam } from '../../team/TeamContext';
import type { Room } from '../workspace/api';
import type { WorkFilePage, WorkItem } from './api';
import { useWorkItemOperation } from './useWorkItemOperation';
import './WorkFiles.css';

function attached(item: WorkItem, file: FileVersion) {
  return item.manualFiles?.some(
    (existing) =>
      existing.resourceId === file.resourceId &&
      existing.path === file.path &&
      existing.commit === file.commit,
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
  const [before, setBefore] = useState(0);
  const earlier = useRead<WorkFilePage>(
    before
      ? `/work-items/${encodeURIComponent(item.id)}/files?before=${before}`
      : null,
  );
  const page = before ? earlier.data : item;
  const operation = useWorkItemOperation(`file:${item.id}`, () => {
    setPicker(null);
    setBefore(0);
  });
  useEffect(() => {
    if (suggestedFile) setPicker({ file: suggestedFile });
  }, [suggestedFile]);
  const open =
    editable && picker && !(picker.file && attached(item, picker.file));
  const files = page?.manualFiles ?? [];
  const nextBefore = page?.manualFilesBefore;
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
      {earlier.error && (
        <p className="app-error" role="alert">
          {earlier.error}{' '}
          <Button onClick={() => void earlier.refresh()}>Retry</Button>
        </p>
      )}
      {before > 0 && earlier.loading && (
        <p role="status">Reading earlier files…</p>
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
                  {files.some(
                    (other) => other.path === path && other.commit !== commit,
                  ) && <>{commit.slice(0, 8)} · </>}
                  Attached by {attachedByName} ·{' '}
                  <time dateTime={createdAt}>
                    {new Date(createdAt).toLocaleString()}
                  </time>
                </small>
              </li>
            ),
          )}
        </ul>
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
              Only this shared version will be attached. Private edits stay
              private.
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
