import {
  Button,
  PixelIcon,
  Select,
  StatusBar,
  type AppWindowProps,
} from '@cofy-x/camp-platinum';
import { formatTimestamp } from '../../shared/content/formatTime';
import { FileDetail } from './FileDetail';
import { DocumentEditor } from './DocumentEditor';
import { VersionComparison } from './VersionComparison';
import { VersionHistory } from './VersionHistory';
import { EnvironmentEditor } from './ResourceEnvironment';
import { RequestReview } from '../reviews/RequestReview';
import { RunnerImport } from './RunnerImport';
import { useLibraryController } from './useLibraryController';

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
  const draftPaths = new Set<string>();
  const repeatedPaths = new Set<string>();
  for (const draft of drafts) {
    if (draftPaths.has(draft.path)) repeatedPaths.add(draft.path);
    draftPaths.add(draft.path);
  }
  const sourceGroups = [
    { title: 'Working files', items: folders },
    { title: 'Originals', items: roomOriginals, room: sourceRoom },
    {
      title: roomOriginals.length ? 'Other originals' : 'Originals',
      items: sourceRoom
        ? originals.filter((item) => item.uploadRoomId !== sourceRoom.id)
        : originals,
    },
  ];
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
        {sourcesOpen && !importOpen && !configuring && (
          <button
            type="button"
            className="camp-library-nav-backdrop"
            aria-label="Close Files sources"
            tabIndex={-1}
            onPointerDown={(event) => event.preventDefault()}
            onClick={closeSources}
          />
        )}
        <aside
          hidden={!sourcesOpen || importOpen || configuring}
          className="camp-resource-nav app-control-nav"
          aria-label="Files resources"
          id={sourcesId}
          ref={sourcesPanel}
          onBlur={(event) => {
            if (
              sourcesOpen &&
              event.relatedTarget instanceof Node &&
              !event.currentTarget.contains(event.relatedTarget)
            )
              setSourcesPane(null);
          }}
        >
          <header className="camp-library-sources-heading">
            <h2>Sources</h2>
            <Button onClick={closeSources}>Done</Button>
          </header>
          <div className="camp-library-source-list">
            {sourceGroups.map(({ title, items, room }) => {
              if (!items.length) return null;
              return (
                <section key={title}>
                  <h3>
                    {title}
                    {room && ` · ${room.name}`}
                  </h3>
                  {items.map((item) => {
                    const owner = room
                      ? undefined
                      : rooms.find((entry) =>
                          item.immutable
                            ? entry.id === item.uploadRoomId
                            : entry.resourceId === item.id,
                        );
                    return (
                      <button
                        type="button"
                        key={item.id}
                        aria-current={
                          resourceId === item.id ? 'true' : undefined
                        }
                        className={resourceId === item.id ? 'selected' : ''}
                        onClick={() => void selectResource(item.id)}
                      >
                        <PixelIcon
                          name={item.immutable ? 'document' : 'folder'}
                          size={22}
                        />
                        <span>
                          {item.name}
                          {owner &&
                            item.name.toLowerCase() !==
                              `${owner.name} files`.toLowerCase() && (
                              <small>{owner.name}</small>
                            )}
                        </span>
                      </button>
                    );
                  })}
                </section>
              );
            })}
            {drafts.length > 0 && (
              <section data-drafts>
                <h3>Your drafts</h3>
                {drafts.map((item) => {
                  const owner = repeatedPaths.has(item.path)
                    ? resources.find((target) => target.id === item.resourceId)
                        ?.name
                    : undefined;
                  return (
                    <button
                      type="button"
                      key={item.key}
                      onClick={() => void openDraft(item)}
                    >
                      <PixelIcon name="notes" size={20} />
                      <span>
                        {item.path}
                        {owner && <small>{owner}</small>}
                      </span>
                    </button>
                  );
                })}
              </section>
            )}
            {draftsError && (
              <p data-drafts className="app-error" role="alert">
                {draftsError}{' '}
                <Button onClick={() => void retryDrafts()}>Retry Drafts</Button>
              </p>
            )}
          </div>
          <footer className="camp-library-sources-footer">
            <Button onClick={() => void openImport()}>
              Import from Runner…
            </Button>
            {user.role === 'admin' && (
              <Button
                onClick={() =>
                  void team
                    .navigate({ app: 'settings', section: 'storage' })
                    .then((opened) => {
                      if (opened) setSourcesPane(null);
                    })
                }
              >
                Storage Settings…
              </Button>
            )}
          </footer>
        </aside>
        <main className="camp-library-main">
          {!importOpen && (
            <>
              <div
                className="app-toolbar camp-library-toolbar"
                hidden={configuring}
              >
                {onBackToWork && (
                  <Button
                    className="camp-library-back"
                    disabled={pending}
                    onClick={() => void onBackToWork()}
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
                  onClick={() => setSourcesPane('folders')}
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
                    onChange={(event) =>
                      void selectResource(event.target.value)
                    }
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
                      Boolean(requestReview)
                    }
                    onClick={() => void edit(true)}
                  >
                    New<span> Document</span>
                  </Button>
                  <Button
                    disabled={!resource || Boolean(requestReview) || importOpen}
                    onClick={() => void toggleHistory()}
                  >
                    {history ? 'Back to Files' : 'History'}
                  </Button>
                  <Button
                    ref={libraryActions}
                    aria-label="More Files actions"
                    aria-haspopup="menu"
                    onClick={(event) => openLibraryActions(event.currentTarget)}
                    onKeyDown={(event) => {
                      if (event.key !== 'ArrowDown') return;
                      event.preventDefault();
                      openLibraryActions(event.currentTarget);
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
                  <Button
                    onClick={() => {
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
                  >
                    View Saved Version
                  </Button>
                </div>
              )}
              {error && (
                <p className="app-error" role="alert">
                  {error}
                </p>
              )}
              {libraryError && (
                <p className="app-error" role="alert">
                  {libraryError}{' '}
                  <Button onClick={refresh}>Retry Sources</Button>
                </p>
              )}
              {loading && !resources.length && (
                <div className="camp-empty" role="status">
                  Opening Files…
                </div>
              )}
            </>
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
              <Button onClick={returnToLatest}>Return to Latest</Button>
            </span>
          ) : (
            <span>
              {!resource
                ? 'Shared files'
                : filesLoading
                  ? 'Loading files…'
                  : filesError
                    ? 'Files unavailable'
                    : `${files.length} ${files.length === 1 ? 'file' : 'files'}`}
            </span>
          )}
          {!editor && (drafts.length > 0 || draftsError) && (
            <Button
              ref={draftsToggle}
              variant="text"
              aria-controls={sourcesId}
              aria-expanded={sourcesOpen}
              onClick={() => setSourcesPane('drafts')}
            >
              {draftsError
                ? 'Check drafts…'
                : drafts.length === 1
                  ? '1 private draft'
                  : `${drafts.length} private drafts`}
            </Button>
          )}
        </StatusBar>
      )}
    </div>
  );
}
