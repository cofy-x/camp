import type { RefObject } from 'react';
import { Button, PixelIcon, Select, StatusBar } from '@cofy-x/camp-platinum';
import { formatTimestamp } from '../../shared/content/formatTime';
import type { PrivateDraftSummary } from '../../team/api';
import type { LibraryResource } from './api';
import type { useLibraryPublication } from './useLibraryPublication';

export function LibraryToolbar({
  configuring,
  importOpen,
  onBackToWork,
  pending,
  sourcesToggle,
  sourcesId,
  sourcesOpen,
  onOpenSources,
  resource,
  folders,
  onSelectResource,
  version,
  requestReviewOpen,
  onNewDocument,
  history,
  onToggleHistory,
  libraryActions,
  onOpenActions,
  publicationOperation,
  onViewSavedVersion,
  error,
  libraryError,
  loading,
  hasResources,
  onRefresh,
}: {
  configuring: boolean;
  importOpen: boolean;
  onBackToWork?: () => void;
  pending: boolean;
  sourcesToggle: RefObject<HTMLButtonElement | null>;
  sourcesId: string;
  sourcesOpen: boolean;
  onOpenSources: () => void;
  resource?: LibraryResource;
  folders: LibraryResource[];
  onSelectResource: (id: string) => void;
  version: { commit: string; createdAt?: string } | null;
  requestReviewOpen: boolean;
  onNewDocument: () => void;
  history: boolean;
  onToggleHistory: () => void;
  libraryActions: RefObject<HTMLButtonElement | null>;
  onOpenActions: (button: HTMLButtonElement) => void;
  publicationOperation: ReturnType<typeof useLibraryPublication>;
  onViewSavedVersion: () => void;
  error: string;
  libraryError: string;
  loading: boolean;
  hasResources: boolean;
  onRefresh: () => void;
}) {
  return (
    <>
      <div className="app-toolbar camp-library-toolbar" hidden={configuring}>
        {onBackToWork && (
          <Button
            className="camp-library-back"
            disabled={pending}
            onClick={onBackToWork}
          >
            Back to Work
          </Button>
        )}
        <Button
          className="camp-library-sources-toggle"
          ref={sourcesToggle}
          aria-controls={sourcesId}
          aria-expanded={sourcesOpen}
          aria-pressed={sourcesOpen}
          title="Working folders, originals, private drafts and imports"
          onClick={onOpenSources}
        >
          <PixelIcon name="folder" size={16} />
          Sources
        </Button>
        {resource && !resource.immutable && folders.length > 1 && (
          <Select
            className="camp-library-folder"
            aria-label="Working folder"
            title={resource.name}
            value={resource.id}
            onChange={(event) => onSelectResource(event.target.value)}
          >
            {folders.map((folder) => (
              <option key={folder.id} value={folder.id}>
                {folder.name}
              </option>
            ))}
          </Select>
        )}
        <div className="app-actions">
          <Button
            aria-label="New Document"
            className="camp-library-new"
            disabled={
              importOpen ||
              !resource ||
              resource.immutable ||
              pending ||
              Boolean(version) ||
              requestReviewOpen
            }
            onClick={onNewDocument}
          >
            New<span> Document</span>
          </Button>
          <Button
            disabled={!resource || requestReviewOpen || importOpen}
            onClick={onToggleHistory}
          >
            {history ? 'Back to Files' : 'History'}
          </Button>
          <Button
            ref={libraryActions}
            aria-label="More Files actions"
            aria-haspopup="menu"
            onClick={(event) => onOpenActions(event.currentTarget)}
            onKeyDown={(event) => {
              if (event.key !== 'ArrowDown') return;
              event.preventDefault();
              onOpenActions(event.currentTarget);
            }}
          >
            More
          </Button>
        </div>
      </div>
      {(publicationOperation.pending || publicationOperation.error) && (
        <div className="app-actions">
          <span role={publicationOperation.busy ? 'status' : 'alert'}>
            {publicationOperation.pending &&
              (publicationOperation.busy
                ? 'Confirming publication… '
                : publicationOperation.pending.kind === 'copy'
                  ? 'Working copy save unconfirmed. '
                  : 'Restore unconfirmed. ')}
            {publicationOperation.error}
          </span>
          {publicationOperation.pending && (
            <Button
              disabled={publicationOperation.busy}
              onClick={() => void publicationOperation.check()}
            >
              Check Saved Publication
            </Button>
          )}
          {publicationOperation.missing && (
            <Button
              disabled={publicationOperation.busy}
              onClick={() => void publicationOperation.retry()}
            >
              Retry Original Request
            </Button>
          )}
        </div>
      )}
      {publicationOperation.confirmed && (
        <div className="app-actions">
          <span role="status">
            {publicationOperation.confirmed.kind === 'copy'
              ? 'Working copy saved.'
              : 'Shared files restored.'}
          </span>
          <Button onClick={onViewSavedVersion}>View Saved Version</Button>
        </div>
      )}
      {error && (
        <p className="app-error" role="alert">
          {error}
        </p>
      )}
      {libraryError && (
        <p className="app-error" role="alert">
          {libraryError} <Button onClick={onRefresh}>Retry Sources</Button>
        </p>
      )}
      {loading && !hasResources && (
        <div className="camp-empty" role="status">
          Opening Files…
        </div>
      )}
    </>
  );
}

export function LibraryStatusBar({
  pinnedVersion,
  resource,
  filesLoading,
  filesError,
  filesCount,
  editorOpen,
  drafts,
  draftsError,
  draftsToggle,
  sourcesId,
  sourcesOpen,
  onReturnToLatest,
  onOpenDrafts,
}: {
  pinnedVersion: { commit: string; createdAt?: string } | null;
  resource?: LibraryResource;
  filesLoading: boolean;
  filesError: string;
  filesCount: number;
  editorOpen: boolean;
  drafts: PrivateDraftSummary[];
  draftsError: string;
  draftsToggle: RefObject<HTMLButtonElement | null>;
  sourcesId: string;
  sourcesOpen: boolean;
  onReturnToLatest: () => void;
  onOpenDrafts: () => void;
}) {
  return (
    <StatusBar className="camp-library-status">
      {pinnedVersion ? (
        <span className="camp-library-version">
          <strong>
            {pinnedVersion.commit === resource?.currentCommit
              ? 'Saved version'
              : 'Historical version'}{' '}
            · read only
          </strong>
          {pinnedVersion.createdAt && (
            <time dateTime={pinnedVersion.createdAt}>
              {formatTimestamp(pinnedVersion.createdAt)}
            </time>
          )}
          <Button onClick={onReturnToLatest}>Return to Latest</Button>
        </span>
      ) : (
        <span>
          {!resource
            ? 'Shared files'
            : filesLoading
              ? 'Loading files…'
              : filesError
                ? 'Files unavailable'
                : `${filesCount} ${filesCount === 1 ? 'file' : 'files'}`}
        </span>
      )}
      {!editorOpen && (drafts.length > 0 || draftsError) && (
        <Button
          ref={draftsToggle}
          variant="text"
          aria-controls={sourcesId}
          aria-expanded={sourcesOpen}
          onClick={onOpenDrafts}
        >
          {draftsError
            ? 'Check drafts…'
            : drafts.length === 1
              ? '1 private draft'
              : `${drafts.length} private drafts`}
        </Button>
      )}
    </StatusBar>
  );
}
