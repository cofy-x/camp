import {
  Button,
  PixelIcon,
  Select,
  type AppWindowProps,
} from '@cofy-x/camp-platinum';
import { RequestReview } from '../reviews/RequestReview';
import { DocumentEditor } from './DocumentEditor';
import { FileDetail } from './FileDetail';
import { LibrarySourcesPane } from './LibrarySourcesPane';
import { LibraryStatusBar, LibraryToolbar } from './LibraryToolbar';
import { EnvironmentEditor } from './ResourceEnvironment';
import { RunnerImport } from './RunnerImport';
import { useLibraryController } from './useLibraryController';
import { VersionComparison } from './VersionComparison';
import { VersionHistory } from './VersionHistory';

export function Library({ desktop, window }: AppWindowProps) {
  const {
    team,
    sourcesOpen,
    setSourcesPane,
    importOpen,
    setImportOpen,
    sourcesId,
    sourcesToggle,
    draftsToggle,
    libraryActions,
    fileSelection,
    sourcesPanel,
    closeSources,
    requestReview,
    setRequestReview,
    user,
    resources,
    drafts,
    draftsError,
    retryDrafts,
    rooms,
    resourceId,
    path,
    files,
    commit,
    publications,
    history,
    environmentOpen,
    setEnvironmentOpen,
    version,
    returnToLatest,
    comparison,
    setComparison,
    editor,
    contextRoomId,
    reviewsOpen,
    closeFileReviews,
    error,
    libraryError,
    filesError,
    loading,
    filesLoading,
    historyLoading,
    historyError,
    retryHistory,
    pending,
    publicationOperation,
    refresh,
    openLibraryActions,
    onBackToWork,
    resource,
    sourceRoom,
    reference,
    selectResource,
    createWorkingCopy,
    edit,
    openDraft,
    openImport,
    toggleHistory,
    closeReview,
    closeEditor,
    selectFile,
    viewVersion,
    compareVersion,
    restore,
  } = useLibraryController({ desktop, window });
  const configuring = environmentOpen && Boolean(resource);
  const pinnedVersion = !history && resource ? version : null;
  const folders = resources.filter((item) => !item.immutable);
  const originals = resources.filter((item) => item.immutable);
  const roomOriginals = sourceRoom
    ? originals.filter((item) => item.uploadRoomId === sourceRoom.id)
    : [];
  const choices = resource?.immutable
    ? roomOriginals
    : files.map((name) => ({ id: name, name }));
  const firstOriginal =
    !resource?.immutable && !version && !libraryError
      ? roomOriginals[0]
      : undefined;

  return (
    <div className="camp-library">
      <div
        className="camp-library-body"
        onKeyDown={(event) => {
          if (event.key === 'Escape' && sourcesOpen) {
            event.preventDefault();
            event.stopPropagation();
            closeSources();
          }
        }}
      >
        <LibrarySourcesPane
          sourcesOpen={sourcesOpen}
          importOpen={importOpen}
          configuring={configuring}
          sourcesId={sourcesId}
          sourcesPanel={sourcesPanel}
          resourceId={resourceId}
          resources={resources}
          rooms={rooms}
          sourceRoom={sourceRoom}
          drafts={drafts}
          draftsError={draftsError}
          isAdmin={user.role === 'admin'}
          onCloseSources={closeSources}
          onBlurOutside={(event) => {
            if (
              sourcesOpen &&
              event.relatedTarget instanceof Node &&
              !event.currentTarget.contains(event.relatedTarget)
            )
              setSourcesPane(null);
          }}
          onSelectResource={(id) => void selectResource(id)}
          onOpenDraft={(item) => void openDraft(item)}
          onRetryDrafts={() => void retryDrafts()}
          onOpenImport={() => void openImport()}
          onOpenStorageSettings={() =>
            void team
              .navigate({ app: 'settings', section: 'storage' })
              .then((opened) => {
                if (opened) setSourcesPane(null);
              })
          }
        />
        <main className="camp-library-main">
          {!importOpen && (
            <LibraryToolbar
              configuring={configuring}
              importOpen={importOpen}
              onBackToWork={
                onBackToWork ? () => void onBackToWork() : undefined
              }
              pending={pending}
              sourcesToggle={sourcesToggle}
              sourcesId={sourcesId}
              sourcesOpen={sourcesOpen}
              onOpenSources={() => setSourcesPane('folders')}
              resource={resource}
              folders={folders}
              onSelectResource={(id) => void selectResource(id)}
              version={version}
              requestReviewOpen={Boolean(requestReview)}
              onNewDocument={() => void edit(true)}
              history={history}
              onToggleHistory={() => void toggleHistory()}
              libraryActions={libraryActions}
              onOpenActions={openLibraryActions}
              publicationOperation={publicationOperation}
              onViewSavedVersion={() => {
                const saved = publicationOperation.confirmed?.publication;
                if (!saved) return;
                void team
                  .navigate({
                    app: 'library',
                    resourceId: saved.resourceId,
                    commit: saved.commit,
                    path: saved.path,
                  })
                  .then((opened) => {
                    if (opened) publicationOperation.dismiss();
                  });
              }}
              error={error}
              libraryError={libraryError}
              loading={loading}
              hasResources={resources.length > 0}
              onRefresh={refresh}
            />
          )}
          {importOpen ? (
            <RunnerImport
              onClose={(restoreFocus) => {
                setImportOpen(false);
                if (restoreFocus)
                  requestAnimationFrame(() =>
                    sourcesToggle.current?.focus({ preventScroll: true }),
                  );
              }}
            />
          ) : requestReview ? (
            <div
              className="camp-library-review-request"
              hidden={resource?.id !== requestReview.resourceId}
            >
              <RequestReview
                key={`${requestReview.roomId}:${requestReview.resourceId}:${requestReview.path}:${requestReview.commit}`}
                {...requestReview}
                desktop={desktop}
                showHeading={false}
                currentCommit={
                  resources.find((item) => item.id === requestReview.resourceId)
                    ?.currentCommit
                }
                onClose={() => void closeReview()}
                onCreated={(review) => {
                  void team
                    .navigate({ roomId: review.roomId, reviewId: review.id })
                    .then((opened) => {
                      if (opened) setRequestReview(null);
                    });
                }}
              />
            </div>
          ) : editor && editor.resourceId === resourceId ? (
            <DocumentEditor
              key={`${editor.resourceId}:${editor.path}`}
              resourceId={editor.resourceId}
              visible={Boolean(resource)}
              path={editor.path}
              content={editor.content}
              baseCommit={editor.baseCommit}
              onPublished={refresh}
              onAttach={
                onBackToWork ? (commit) => void onBackToWork(commit) : undefined
              }
              onClose={(published) => void closeEditor(published)}
            />
          ) : environmentOpen ? (
            <EnvironmentEditor
              key={resourceId}
              resource={resource}
              onChange={refresh}
              onClose={() => {
                setEnvironmentOpen(false);
                requestAnimationFrame(() =>
                  libraryActions.current?.focus({ preventScroll: true }),
                );
              }}
            />
          ) : (
            resource &&
            (comparison ? (
              <VersionComparison
                key={comparison.id}
                resourceId={resource.id}
                publication={comparison}
                onClose={() => setComparison(null)}
              />
            ) : history ? (
              <VersionHistory
                key={resource.id}
                desktop={desktop}
                resource={resource}
                publications={publications}
                roomId={
                  rooms.find((room) => room.resourceId === resource.id)?.id
                }
                pending={pending || Boolean(publicationOperation.pending)}
                error={historyError}
                loading={historyLoading}
                onRetry={retryHistory}
                onView={viewVersion}
                onCompare={compareVersion}
                onRestore={restore}
              />
            ) : filesError ? (
              <div className="camp-empty" role="alert">
                <p>{filesError}</p>
                <Button onClick={refresh}>Retry Files</Button>
              </div>
            ) : filesLoading ||
              commit !== (version?.commit ?? resource.currentCommit) ? (
              <div className="camp-empty" role="status">
                Loading shared files…
              </div>
            ) : (
              <div className="camp-library-content">
                {files.length > 1 && (
                  <nav className="camp-file-list" aria-label="Resource files">
                    <h2>Files</h2>
                    {files.map((file) => (
                      <button
                        type="button"
                        key={file}
                        className={file === path ? 'selected' : ''}
                        aria-current={file === path ? 'true' : undefined}
                        onClick={() => void selectFile(file)}
                      >
                        <PixelIcon name="document" size={18} />
                        <span>{file}</span>
                      </button>
                    ))}
                  </nav>
                )}
                <div
                  className="camp-file-selection"
                  ref={fileSelection}
                  role="group"
                  aria-label={path || resource.name}
                  tabIndex={-1}
                >
                  {reference ? (
                    <FileDetail
                      resource={resource}
                      reference={reference}
                      reviewsOpen={reviewsOpen}
                      onCloseReviews={closeFileReviews}
                      contextRoomId={contextRoomId}
                      historical={Boolean(version)}
                      pending={pending}
                      onCreateWorkingCopy={createWorkingCopy}
                      filePicker={
                        choices.length > 1 && (
                          <Select
                            aria-label={
                              resource.immutable ? 'Original' : 'File'
                            }
                            title={resource.immutable ? resource.name : path}
                            value={resource.immutable ? resource.id : path}
                            onChange={(event) => {
                              const choose = resource.immutable
                                ? selectResource
                                : selectFile;
                              void choose(event.target.value);
                            }}
                          >
                            {choices.map((item) => (
                              <option key={item.id} value={item.id}>
                                {item.name}
                              </option>
                            ))}
                          </Select>
                        )
                      }
                      onEdit={() => void edit()}
                    />
                  ) : (
                    <div className="camp-library-empty">
                      <PixelIcon name="folder" />
                      {firstOriginal ? (
                        <>
                          <p>No working files in this Room</p>
                          <Button
                            onClick={() =>
                              void selectResource(firstOriginal.id)
                            }
                          >
                            Show originals…
                          </Button>
                        </>
                      ) : (
                        <p>No files yet</p>
                      )}
                    </div>
                  )}
                </div>
              </div>
            ))
          )}
        </main>
      </div>
      {!importOpen && !configuring && (
        <LibraryStatusBar
          pinnedVersion={pinnedVersion}
          resource={resource}
          filesLoading={filesLoading}
          filesError={filesError}
          filesCount={files.length}
          editorOpen={Boolean(editor)}
          drafts={drafts}
          draftsError={draftsError}
          draftsToggle={draftsToggle}
          sourcesId={sourcesId}
          sourcesOpen={sourcesOpen}
          onReturnToLatest={returnToLatest}
          onOpenDrafts={() => setSourcesPane('drafts')}
        />
      )}
    </div>
  );
}
