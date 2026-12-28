import type { FocusEvent, RefObject } from 'react';
import { Button, PixelIcon } from '@cofy-x/camp-platinum';
import type { PrivateDraftSummary } from '../../team/api';
import type { Room } from '../workspace/api';
import type { LibraryResource } from './api';

export function LibrarySourcesPane({
  sourcesOpen,
  importOpen,
  configuring,
  sourcesId,
  sourcesPanel,
  resourceId,
  resources,
  rooms,
  sourceRoom,
  drafts,
  draftsError,
  isAdmin,
  onCloseSources,
  onBlurOutside,
  onSelectResource,
  onOpenDraft,
  onRetryDrafts,
  onOpenImport,
  onOpenStorageSettings,
}: {
  sourcesOpen: boolean;
  importOpen: boolean;
  configuring: boolean;
  sourcesId: string;
  sourcesPanel: RefObject<HTMLElement | null>;
  resourceId: string;
  resources: LibraryResource[];
  rooms: Room[];
  sourceRoom?: Room;
  drafts: PrivateDraftSummary[];
  draftsError: string;
  isAdmin: boolean;
  onCloseSources: () => void;
  onBlurOutside: (event: FocusEvent<HTMLElement>) => void;
  onSelectResource: (id: string) => void;
  onOpenDraft: (item: PrivateDraftSummary) => void;
  onRetryDrafts: () => void;
  onOpenImport: () => void;
  onOpenStorageSettings: () => void;
}) {
  const folders = resources.filter((item) => !item.immutable);
  const originals = resources.filter((item) => item.immutable);
  const roomOriginals = sourceRoom
    ? originals.filter((item) => item.uploadRoomId === sourceRoom.id)
    : [];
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
    <>
      {sourcesOpen && !importOpen && !configuring && (
        <button
          type="button"
          className="camp-library-nav-backdrop"
          aria-label="Close Files sources"
          tabIndex={-1}
          onPointerDown={(event) => event.preventDefault()}
          onClick={onCloseSources}
        />
      )}
      <aside
        hidden={!sourcesOpen || importOpen || configuring}
        className="camp-resource-nav app-control-nav"
        aria-label="Files resources"
        id={sourcesId}
        ref={sourcesPanel}
        onBlur={onBlurOutside}
      >
        <header className="camp-library-sources-heading">
          <h2>Sources</h2>
          <Button onClick={onCloseSources}>Done</Button>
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
                      aria-current={resourceId === item.id ? 'true' : undefined}
                      className={resourceId === item.id ? 'selected' : ''}
                      onClick={() => onSelectResource(item.id)}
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
                    onClick={() => onOpenDraft(item)}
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
              <Button onClick={onRetryDrafts}>Retry Drafts</Button>
            </p>
          )}
        </div>
        <footer className="camp-library-sources-footer">
          <Button onClick={onOpenImport}>Import from Runner…</Button>
          {isAdmin && (
            <Button onClick={onOpenStorageSettings}>Storage Settings…</Button>
          )}
        </footer>
      </aside>
    </>
  );
}
