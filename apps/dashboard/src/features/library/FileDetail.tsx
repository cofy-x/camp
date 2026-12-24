import { useState, type ReactNode } from 'react';
import { Button, PixelIcon, Tabs } from '@cofy-x/camp-platinum';
import type { LibraryResource } from './api';
import type { FileVersion } from '../../shared/content/fileVersion';
import { FilePreview } from '../../shared/content/FilePreview';
import { ReviewList } from '../reviews/ReviewList';
import { useTeam } from '../../team/TeamContext';

export function FileDetail({
  resource,
  reference,
  reviewsOpen,
  onCloseReviews,
  contextRoomId,
  historical,
  pending,
  filePicker,
  onEdit,
  onCreateWorkingCopy,
}: {
  resource: LibraryResource;
  reference: FileVersion;
  reviewsOpen: boolean;
  onCloseReviews: () => void;
  contextRoomId?: string;
  historical: boolean;
  pending: boolean;
  filePicker: ReactNode;
  onEdit: () => void;
  onCreateWorkingCopy?: (trigger: HTMLButtonElement) => void;
}) {
  const team = useTeam();
  const fileKey = `${resource.id}:${reference.commit}:${reference.path}`;
  const [previousFile, setPreviousFile] = useState(fileKey);
  const [tab, setTab] = useState('preview');
  const [editable, setEditable] = useState(false);
  if (previousFile !== fileKey) {
    setPreviousFile(fileKey);
    setTab('preview');
    setEditable(false);
  }
  const source =
    !resource.immutable && resource.source?.kind === 'source'
      ? resource.source
      : null;
  const original = resource.immutable && resource.name === reference.path;

  function fileHeader(actions?: ReactNode) {
    return (
      <header className="camp-file-heading">
        <div className="camp-file-identity">
          <PixelIcon name="document" size={24} />
          <div>
            <h2
              title={reference.path}
              className={
                filePicker && !original ? 'camp-file-picker-title' : undefined
              }
            >
              {original
                ? historical
                  ? 'Original'
                  : 'Original · read only'
                : reference.path}
            </h2>
            {filePicker && (
              <div
                className={
                  original ? 'camp-original-picker' : 'camp-file-picker'
                }
              >
                {filePicker}
              </div>
            )}
          </div>
        </div>
        {actions}
        {resource.immutable && onCreateWorkingCopy && (
          <Button onClick={(event) => onCreateWorkingCopy(event.currentTarget)}>
            Create Working Copy…
          </Button>
        )}
        {!resource.immutable && (
          <Button
            disabled={pending || historical || !editable}
            title={
              historical
                ? 'Return to Latest to edit this file.'
                : !editable
                  ? 'Available for text files up to 1 MiB.'
                  : undefined
            }
            onClick={onEdit}
          >
            Edit Text
          </Button>
        )}
      </header>
    );
  }

  const previewVisible = !reviewsOpen && tab === 'preview';
  const preview = (
    <FilePreview
      file={reference}
      onEditableChange={setEditable}
      renderHeader={previewVisible ? fileHeader : undefined}
    />
  );
  return (
    <section className="camp-file-detail" aria-label="Selected file">
      {!previewVisible && fileHeader()}
      <div
        className="camp-file-reading camp-file-review-history"
        hidden={!reviewsOpen}
      >
        {reviewsOpen && (
          <ReviewList
            key={fileKey}
            resourceId={resource.id}
            path={reference.path}
            onClose={onCloseReviews}
            backLabel="Back to Preview"
            onOpen={(review) =>
              void team.navigate({
                roomId: review.roomId,
                reviewId: review.id,
              })
            }
          />
        )}
      </div>
      <div className="camp-file-reading" hidden={reviewsOpen}>
        {!source ? (
          <div className="camp-file-tab">{preview}</div>
        ) : (
          <Tabs
            label="File details"
            value={tab}
            onChange={setTab}
            tabs={[
              { id: 'preview', label: 'Preview' },
              { id: 'source', label: 'Source' },
            ]}
          >
            <div className="camp-file-tab" hidden={tab !== 'preview'}>
              {preview}
            </div>
            <div className="camp-file-tab" hidden={tab !== 'source'}>
              <section
                className="camp-file-provenance"
                aria-label="Imported snapshot"
              >
                <h3>{source.title}</h3>
                <p>
                  Imported from a Runner directory. Changes in Camp do not write
                  back to the original directory.
                </p>
                <Button
                  onClick={() =>
                    void team.navigate({
                      app: 'library',
                      resourceId: resource.id,
                      commit: source.commit,
                      contextRoomId,
                    })
                  }
                >
                  Open Imported Snapshot
                </Button>
              </section>
            </div>
          </Tabs>
        )}
      </div>
    </section>
  );
}
