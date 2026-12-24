import { useState, type PointerEvent, type Ref } from 'react';
import { WindowVisibility, WindowVisibilityScope } from './WindowVisibility';
import type {
  AppDefinition,
  Bounds,
  DesktopAPI,
  DesktopWindow,
} from '../types';

interface WindowFrameProps {
  ref?: Ref<HTMLElement>;
  win: DesktopWindow;
  app: AppDefinition;
  index: number;
  api: DesktopAPI;
  bounds: Bounds;
  mobile: boolean;
  parked: boolean;
  overview?: string;
  activateWindow: (id: string) => void;
  beginWindowGesture: (
    event: PointerEvent,
    win: DesktopWindow,
    edge?: string,
  ) => void;
  toggleShade: (id: string) => void;
  toggleZoom: (id: string) => void;
}

/** Keep content mounted while shaded, inactive on mobile, or shown in overview. */
export function WindowFrame({
  ref,
  win,
  app,
  index,
  api,
  bounds,
  mobile,
  parked,
  overview,
  activateWindow,
  beginWindowGesture,
  toggleShade,
  toggleZoom,
}: WindowFrameProps) {
  const active = api.activeWindowId === win.id;
  const Content = app.component;
  return (
    <section
      ref={ref}
      inert={Boolean(overview)}
      tabIndex={-1}
      data-window-id={win.id}
      data-app-id={win.appId}
      role="region"
      aria-label={win.title}
      className={`p9-window ${active ? 'is-active' : ''} ${win.shaded && !overview ? 'is-shaded' : ''}`}
      style={{
        left: bounds.x,
        top: bounds.y,
        width: bounds.width,
        height: win.shaded && !overview ? 24 : bounds.height,
        zIndex: (overview ? 400 : 100) + index,
        display:
          (parked || (mobile && !active)) && !overview ? 'none' : undefined,
        transform: overview,
      }}
      onPointerDownCapture={() => {
        if (!overview) activateWindow(win.id);
      }}
    >
      <div
        className="p9-window-titlebar"
        onPointerDown={(event) => {
          if (!(event.target as HTMLElement).closest('button'))
            beginWindowGesture(event, win);
        }}
        onDoubleClick={(event) => {
          if (!(event.target as HTMLElement).closest('button'))
            toggleShade(win.id);
        }}
      >
        <button
          type="button"
          className="p9-window-control p9-close"
          aria-label={`Close ${win.title}`}
          onClick={(event) => {
            event.currentTarget.focus({ preventScroll: true });
            void api.closeWindow(win.id);
          }}
        />
        <div className="p9-title-stripes" aria-hidden="true">
          <i />
          <i />
          <i />
          <i />
        </div>
        <span className="p9-window-title">{win.title}</span>
        <div className="p9-title-stripes" aria-hidden="true">
          <i />
          <i />
          <i />
          <i />
        </div>
        <button
          type="button"
          className="p9-window-control p9-zoom"
          disabled={mobile}
          aria-label={`${win.zoomed ? 'Restore' : 'Zoom'} ${win.title}`}
          onClick={(event) => {
            event.currentTarget.focus({ preventScroll: true });
            toggleZoom(win.id);
          }}
        />
        <button
          type="button"
          className="p9-window-control p9-shade"
          aria-label={`${win.shaded ? 'Expand' : 'Collapse'} ${win.title}`}
          onClick={(event) => {
            event.currentTarget.focus({ preventScroll: true });
            toggleShade(win.id);
          }}
        />
      </div>
      <div className="p9-window-content" hidden={win.shaded && !overview}>
        <WindowVisibility.Provider
          value={!parked && !win.shaded && !overview && (!mobile || active)}
        >
          {app.stack ? (
            <StackPages app={app} win={win} api={api} />
          ) : (
            <Content window={win} desktop={api} />
          )}
        </WindowVisibility.Provider>
      </div>
      {!win.shaded &&
        !mobile &&
        !overview &&
        ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'].map((edge) => (
          <div
            key={edge}
            className={`p9-resize p9-resize-${edge}`}
            data-resize={edge}
            aria-hidden="true"
            onPointerDown={(event) => beginWindowGesture(event, win, edge)}
          />
        ))}
    </section>
  );
}

// Retain only pages the user has visited. The frame, resize handles, menus and
// overview all operate on the single front page in the desktop layout.
function StackPages({
  app,
  win,
  api,
}: Pick<WindowFrameProps, 'app' | 'win' | 'api'>) {
  const [pages, setPages] = useState(() => [{ app, win }]);
  if (!pages.some((page) => page.win.id === win.id)) {
    setPages([...pages, { app, win }]);
  }
  return pages.map((page) => {
    const visible = page.win.id === win.id;
    const Content = page.app.component;
    return (
      <div key={page.win.id} hidden={!visible} style={{ height: '100%' }}>
        <WindowVisibilityScope visible={visible}>
          <Content desktop={api} window={visible ? win : page.win} />
        </WindowVisibilityScope>
      </div>
    );
  });
}
