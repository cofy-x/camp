import {
  Button,
  PixelIcon,
  Select,
  type AppWindowProps,
} from '@cofy-x/camp-platinum';
import { useWorkListPosition } from './useWorkListPosition';
import { WorkItemDetail } from './WorkItemDetail';
import { ProjectSettings } from './ProjectSettings';
import { WorkItemForm } from './WorkItemForm';
import { TaskDetail } from '../collaboration/TaskDetail';
import { RunInspector } from '../workspace/RunInspector';
import { useWorkController, type WorkView } from './useWorkController';
import { WorkList } from './WorkList';
import { WorkSearch } from './WorkSearch';
import { useAccount } from '../../team/AuthContext';
import '../../shared/content/record-layout.css';
import './workitems.css';
import './work-list.css';

export function Work(props: AppWindowProps) {
  const work = useWorkController(props);
  const { selection, inspection, context } = work;
  const index = selection.kind === 'list' && !inspection.taskId;
  const { pane, remember } = useWorkListPosition(
    work.pageKey,
    index,
    work.listing?.items,
  );
  const creating = selection.kind === 'create';
  const editingDefaults = selection.kind === 'project';
  const sources =
    creating && Boolean(selection.sourceMessage || selection.sourceEvent);
  const { user } = useAccount();
  const recent =
    work.home && !work.listing?.hasMore
      ? work.finished?.items.filter((item) =>
          ['completed', 'cancelled'].includes(item.status),
        )
      : undefined;
  const defaultAgentId =
    context?.members.find(
      (agent) =>
        agent.enabled &&
        agent.ownerUserId === user.id &&
        agent.preferredRunnerId,
    )?.id ||
    work.room?.defaultAgentId ||
    (context?.members.filter((member) => member.enabled).length === 1
      ? context.members.find((member) => member.enabled)?.id
      : undefined);
  const showRooms = !!work.roomFilter || work.rooms.length > 1;
  const hideRoom = !showRooms || !!work.roomFilter;
  const openRoom = () => void work.team.navigate({ roomId: work.activeRoomId });

  return (
    <div className="work-app">
      <div className="app-toolbar work-app-toolbar" hidden={!index}>
        <Select
          label="View"
          value={work.view}
          onChange={(event) => work.changeView(event.target.value as WorkView)}
        >
          <option value="mine">My work</option>
          <option value="completed">Completed</option>
          <option value="all">All work</option>
        </Select>
        {showRooms && (
          <Select
            label="Room"
            value={work.roomFilter}
            onChange={(event) => work.changeRoom(event.target.value)}
          >
            <option value="">All rooms</option>
            {work.roomFilter &&
              !work.rooms.some((room) => room.id === work.roomFilter) && (
                <option value={work.roomFilter}>Loading Room…</option>
              )}
            {work.rooms.map((room) => (
              <option key={room.id} value={room.id}>
                {room.name}
              </option>
            ))}
          </Select>
        )}
        <WorkSearch
          key={work.search}
          query={work.search}
          onSearch={work.find}
        />
        <div className="app-actions">
          <Button
            variant="text"
            aria-label="More work list actions"
            aria-haspopup="menu"
            onClick={(event) => {
              const rect = event.currentTarget.getBoundingClientRect();
              props.desktop.contextMenu(
                [
                  { label: 'New work…', action: work.newWork },
                  { label: 'My Work defaults…', action: work.projectSettings },
                  { separator: true },
                  { label: 'Refresh', action: work.refresh },
                ],
                { x: rect.left, y: rect.bottom },
              );
            }}
          >
            More
          </Button>
        </div>
      </div>
      {(creating || editingDefaults) && (
        <div className="app-toolbar work-app-toolbar work-create-toolbar">
          <Button variant="text" onClick={work.back}>
            {work.backLabel}
          </Button>
          <Select
            label="Room"
            required
            value={selection.roomId}
            disabled={sources}
            onChange={(event) => work.creationRoom(event.target.value)}
          >
            <option value="" disabled>
              Choose a Room
            </option>
            {selection.roomId &&
              !work.rooms.some((room) => room.id === selection.roomId) && (
                <option value={selection.roomId}>Loading Room…</option>
              )}
            {work.rooms.map((room) => (
              <option key={room.id} value={room.id}>
                {room.name}
              </option>
            ))}
          </Select>
        </div>
      )}
      <main
        ref={pane}
        className={`work-app-body${creating ? ' work-create-body' : editingDefaults ? ' work-defaults-body' : ''}`}
      >
        <section className="work-items" aria-label="Work items">
          {work.actionError && (
            <p className="app-error" role="alert">
              {work.actionError}
            </p>
          )}
          {work.roomsError && (
            <p className="app-error" role="alert">
              {work.roomsError}{' '}
              <Button onClick={work.refresh}>Retry Rooms</Button>
            </p>
          )}
          <div
            className="work-item-index"
            hidden={!index}
            onClickCapture={remember}
          >
            {work.home && work.defaultRoomId && (
              <section className="work-capture">
                {showRooms && !work.roomFilter && work.room && (
                  <header>
                    <h2>New work</h2>
                    <span>in {work.room.name}</span>
                  </header>
                )}
                <WorkItemForm
                  compact
                  key={work.roomFilter}
                  globalDraft={!work.roomFilter}
                  roomId={work.defaultRoomId}
                  contextReady={Boolean(context)}
                  members={context?.members ?? []}
                  policies={context?.policies ?? []}
                  defaultAgentId={defaultAgentId}
                  availability={work.availability}
                  onCreated={(item, fromRoom) =>
                    work.created(item, 'manual', fromRoom)
                  }
                />
              </section>
            )}
            {work.error && (
              <p className="app-error" role="alert">
                {work.error} <Button onClick={work.refresh}>Retry work</Button>
              </p>
            )}
            {!work.listing && !work.error && <p role="status">Loading work…</p>}
            {work.listing &&
              !work.listing.items.length &&
              !work.error &&
              !recent?.length && (
                <div className="camp-empty work-list-empty">
                  <PixelIcon name="checklist" size={32} />
                  <p>
                    {work.search
                      ? 'No matching goals in this view.'
                      : work.view === 'completed'
                        ? 'No completed work yet.'
                        : work.home
                          ? 'No open work.'
                          : 'No work in this view.'}
                  </p>
                </div>
              )}
            {work.listing && (
              <WorkList
                items={work.listing.items}
                grouped={work.view === 'mine'}
                showCounts={!work.listing.hasMore && !work.pageStart}
                hideRoom={hideRoom}
                onSelect={work.selectItem}
              />
            )}
            {work.listing && !!recent?.length && (
              <section className="work-group work-recent">
                <header>
                  <h2>Recently finished</h2>
                  <Button
                    variant="text"
                    onClick={() => work.changeView('completed')}
                  >
                    View completed
                  </Button>
                </header>
                <WorkList
                  items={recent}
                  grouped={false}
                  hideRoom={hideRoom}
                  onSelect={work.selectItem}
                />
              </section>
            )}
            {work.listing && (work.pageStart > 0 || work.listing.hasMore) && (
              <nav className="work-pages" aria-label="Work pages">
                {work.pageStart > 0 && (
                  <Button onClick={work.previousPage}>Previous</Button>
                )}
                {work.listing.items.length > 0 && (
                  <span aria-live="polite">
                    {work.pageStart + 1}
                    {work.listing.items.length > 1 &&
                      `–${work.pageStart + work.listing.items.length}`}
                  </span>
                )}
                {work.listing.hasMore && (
                  <Button onClick={work.nextPage}>Next</Button>
                )}
              </nav>
            )}
          </div>
          {editingDefaults && !selection.roomId && (
            <p className="project-settings-placeholder">
              Choose a Room to edit its Work defaults.
            </p>
          )}
          {editingDefaults && selection.roomId && context && (
            <ProjectSettings
              key={selection.roomId}
              roomId={selection.roomId}
              members={context.members}
              policies={context.policies}
            />
          )}
          {creating && (
            <div className="work-create">
              <WorkItemForm
                key={`create:${selection.globalDraft ? 'unassigned' : selection.roomId}:${selection.sourceMessage?.id ?? selection.sourceEvent?.id ?? 'manual'}:${selection.request ?? ''}`}
                roomId={selection.roomId}
                globalDraft={selection.globalDraft}
                assignedAgentId={selection.agentId}
                contextReady={Boolean(context)}
                members={context?.members ?? []}
                policies={context?.policies ?? []}
                defaultAgentId={defaultAgentId}
                availability={work.availability}
                sourceMessage={selection.sourceMessage}
                sourceEvent={selection.sourceEvent}
                onCreated={(item, fromRoom) =>
                  work.created(
                    item,
                    selection.sourceMessage?.id ??
                      selection.sourceEvent?.id ??
                      'manual',
                    fromRoom,
                  )
                }
              />
            </div>
          )}
          {selection.kind === 'item' && (
            <div hidden={Boolean(inspection.taskId)}>
              {work.itemError && (
                <p role="alert" className="app-error">
                  {work.itemError}{' '}
                  <Button onClick={work.refresh}>Retry work</Button>
                </p>
              )}
              {!selection.roomId && !work.itemError && (
                <p role="status">Loading work…</p>
              )}
              {!selection.roomId && (
                <div className="app-actions">
                  <Button variant="text" onClick={work.back}>
                    {work.backLabel}
                  </Button>
                </div>
              )}
              {selection.roomId && (
                <WorkItemDetail
                  active={!inspection.taskId}
                  desktop={props.desktop}
                  key={selection.id}
                  id={selection.id}
                  initialRequest={selection.request}
                  members={context?.members ?? []}
                  policies={context?.policies ?? []}
                  contextReady={Boolean(context)}
                  defaultAgentId={defaultAgentId}
                  availability={work.availability}
                  onBack={work.back}
                  backLabel={work.backLabel}
                  returnTo={selection.returnTo}
                  suggestedFile={selection.suggestedFile}
                  onCreateFile={work.createDocument}
                  onOpenTask={work.openTask}
                  onViewProgress={work.viewProgress}
                  onOpenRoom={openRoom}
                  onReviewRule={(sourceId) =>
                    void work.team.navigate({
                      roomId: selection.roomId,
                      ruleSourceId: sourceId ?? 'room',
                    })
                  }
                  onProjectSettings={work.projectSettings}
                />
              )}
            </div>
          )}
          {work.activeRoomId &&
            !context &&
            !work.contextError &&
            !inspection.taskId && <p role="status">Loading Room settings…</p>}
          {work.contextError && (
            <p className="app-error" role="alert">
              {work.contextError}{' '}
              <Button onClick={work.retryContext}>Retry Room settings</Button>
            </p>
          )}
          {inspection.taskId && !work.inspectionReady && (
            <div className="work-item-detail">
              <div className="workspace-panel-heading">
                <Button onClick={work.closeTask}>
                  {selection.kind === 'item'
                    ? 'Back to Work Item'
                    : 'Back to Work'}
                </Button>
              </div>
              {work.taskError ? (
                <p className="app-error" role="alert">
                  {work.taskError}{' '}
                  <Button onClick={work.refresh}>
                    {inspection.fromItem
                      ? 'Retry progress'
                      : 'Retry collaboration'}
                  </Button>
                </p>
              ) : (
                <p role="status">
                  {inspection.fromItem
                    ? 'Loading progress…'
                    : 'Loading collaboration…'}
                </p>
              )}
            </div>
          )}
          {inspection.taskId &&
            work.inspectionReady &&
            !inspection.fromItem && (
              <div hidden={Boolean(inspection.runId)}>
                <TaskDetail
                  key={inspection.taskId}
                  id={inspection.taskId}
                  desktop={props.desktop}
                  backLabel={
                    selection.kind === 'item'
                      ? 'Back to Work Item'
                      : 'Back to Work'
                  }
                  onClose={work.closeTask}
                  onInspect={work.inspectRun}
                />
              </div>
            )}
          {inspection.runId && work.inspectionReady && (
            <RunInspector
              key={inspection.runId}
              id={inspection.runId}
              backLabel={
                inspection.fromItem
                  ? 'Back to Work Item'
                  : 'Back to Collaboration'
              }
              onClose={work.closeRun}
              onOpenTask={work.openTask}
              onReference={(reference) =>
                void work.team.navigate({
                  roomId: work.activeRoomId,
                  reference,
                })
              }
              onAsk={(run) => void work.ask(run)}
              onSource={(messageId) =>
                void work.team.navigate({
                  roomId: work.activeRoomId,
                  messageId,
                })
              }
            />
          )}
        </section>
      </main>
    </div>
  );
}
