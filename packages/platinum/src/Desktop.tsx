import { useLayoutEffect, useRef } from 'react';
import type { CSSProperties } from 'react';
import { ICON_SIZE, overviewGrid, frameBounds, windowSlot } from './model';
import { WindowPicker } from './desktop/WindowPicker';
import { DialogOverlay, MenuOverlay } from './overlays';
import type { DesktopProps, MenuGroup } from './types';
import { ControlStrip } from './desktop/ControlStrip';
import { DesktopCanvas } from './desktop/DesktopCanvas';
import { MenuBar } from './desktop/MenuBar';
import { WindowFrame } from './desktop/WindowFrame';
import { createDesktopContextMenu, createDesktopMenus } from './desktop/menus';
import { useDesktopController } from './desktop/useDesktopController';
import { useDesktopGestures } from './desktop/useDesktopGestures';
import { useViewport } from './desktop/useViewport';

export function Desktop(props: DesktopProps) {
  const menuBar = useRef<HTMLDivElement>(null);
  const viewport = useViewport();
  const mobile = viewport.width < 600;
  const controller = useDesktopController(props);
  const { layout, overview, setOverview, api, menu, dialogRequest } =
    controller;
  const picked = useRef(false);
  const activeFrame = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (overview || !picked.current) return;
    picked.current = false;
    activeFrame.current?.focus({ preventScroll: true });
  }, [overview]);
  const home = props.apps.find((app) => app.home);
  const homeWindow = layout.windows.find((win) => win.appId === home?.id);
  const parked =
    !!home &&
    (!layout.activeWindowId || layout.activeWindowId === homeWindow?.id);
  const showingHome = parked && !!homeWindow;
  const occupied =
    showingHome && home ? frameBounds(homeWindow, home, viewport) : undefined;
  const showIcons =
    !occupied ||
    (!mobile &&
      (homeWindow?.shaded ||
        Math.max(occupied.x, viewport.width - occupied.x - occupied.width) >=
          ICON_SIZE.width + 12));
  const desktopItems = (ids: string[]) =>
    createDesktopContextMenu(props, api, ids);
  const gestures = useDesktopGestures({
    occupied:
      occupied && homeWindow?.shaded ? { ...occupied, height: 24 } : occupied,
    props,
    layout,
    setLayout: controller.setLayout,
    viewport,
    mobile,
    overview,
    setOverview,
    overlayActive: !!menu || !!dialogRequest,
    api,
    activateWindow: controller.activateWindow,
    focusDesktop: controller.focusDesktop,
    desktopItems,
  });
  const frames = layout.windows.flatMap((win) => {
    const app = props.apps.find((item) => item.id === win.appId);
    if (!app || app === home) return [];
    const bounds =
      gestures.windowPreview[win.id] ?? frameBounds(win, app, viewport);
    return [{ win, app, bounds }];
  });
  const frameActions = {
    api,
    mobile,
    activateWindow: controller.activateWindow,
    beginWindowGesture: gestures.beginWindowGesture,
    toggleShade: controller.toggleShade,
    toggleZoom: controller.toggleZoom,
  };
  const grid = overview
    ? overviewGrid(
        frames.map((frame) => frame.bounds),
        viewport,
      )
    : null;
  const { groups, windowItems } = createDesktopMenus(
    props,
    api,
    layout.activeWindowId ? [] : gestures.selection,
  );
  const activeWindow = layout.windows.find(
    (win) => win.id === layout.activeWindowId,
  );
  const activeApp = props.apps.find((app) => app.id === activeWindow?.appId);
  const shortcuts = frames
    .filter(({ win }) => win.id !== layout.activeWindowId)
    .map(({ win, app }) => ({ id: win.id, title: win.title, icon: app.icon }));
  const applicationMenu: MenuGroup = {
    id: 'platinum-applications',
    label: 'Applications',
    items: windowItems,
  };
  const openMenuGroup = (
    group: MenuGroup,
    opener: HTMLButtonElement,
    initialSelection: 'first' | 'last' = 'first',
  ) => {
    opener.focus({ preventScroll: true });
    const rect = opener.getBoundingClientRect();
    controller.openMenu({
      items: group.items,
      point: { x: rect.left, y: rect.bottom },
      opener,
      menuBarId: group.id,
      initialSelection,
    });
  };
  const switchMenu = (direction: -1 | 1) => {
    const allGroups = [...groups, applicationMenu];
    const index = allGroups.findIndex((group) => group.id === menu?.menuBarId);
    if (index < 0) return;
    const next =
      allGroups[(index + direction + allGroups.length) % allGroups.length];
    const opener = Array.from(
      menuBar.current?.querySelectorAll<HTMLButtonElement>('[data-menu-id]') ??
        [],
    ).find((button) => button.dataset.menuId === next.id);
    if (opener) openMenuGroup(next, opener);
  };
  return (
    <div
      className={`p9-desktop p9-wallpaper-${props.wallpaper ?? 'lavender'} ${mobile ? 'is-mobile' : ''} ${overview ? 'is-overview' : ''}`}
      style={
        { '--p9-viewport-height': `${viewport.height}px` } as CSSProperties
      }
    >
      <MenuBar
        elementRef={menuBar}
        groups={groups}
        systemMenuIcon={props.systemMenuIcon}
        applicationMenu={applicationMenu}
        activeApp={activeApp?.home ? undefined : activeApp}
        connectionStatus={props.connectionStatus}
        activeMenuId={menu?.menuBarId}
        menuElementId={menu ? `p9-menu-${menu.id}` : undefined}
        dismissMenu={controller.dismissMenu}
        overview={overview}
        hasWindows={frames.length > 0}
        onShowAllWindows={api.showAllWindows}
        openMenu={openMenuGroup}
      />
      {(!home || (parked && showIcons)) && (
        <DesktopCanvas
          icons={props.icons}
          onTrashIcons={props.onTrashIcons}
          gestures={gestures}
        />
      )}
      {home && showingHome && occupied && !overview && (
        <WindowFrame
          win={homeWindow}
          app={home}
          index={0}
          {...frameActions}
          bounds={gestures.windowPreview[homeWindow.id] ?? occupied}
          parked={false}
        />
      )}
      {grid && (
        <WindowPicker
          grid={grid}
          frames={frames}
          activeId={layout.activeWindowId}
          onCancel={(opener) => {
            setOverview(false);
            // A change to portrait can hide the toolbar button while picking.
            const target = opener?.getClientRects().length
              ? opener
              : menuBar.current?.querySelector<HTMLButtonElement>(
                  '[data-menu-id="window"]',
                );
            target?.focus({ preventScroll: true });
          }}
          onPick={(id) => {
            picked.current = true;
            api.focusWindow(id);
          }}
        />
      )}
      {frames.map(({ win, app, bounds }, index) => (
        <WindowFrame
          key={windowSlot(win, props.apps)}
          ref={win.id === layout.activeWindowId ? activeFrame : undefined}
          win={win}
          app={app}
          index={index}
          {...frameActions}
          bounds={bounds}
          parked={parked}
          overview={grid?.cells[index].transform}
        />
      ))}
      {!overview && (frames.length > 0 || (home && !showingHome)) && (
        <ControlStrip
          shortcuts={shortcuts}
          showDesktop={home && !showingHome ? api.showDesktop : undefined}
          focusWindow={api.focusWindow}
          controlStrip={props.controlStrip}
          onControlStripChange={props.onControlStripChange}
        />
      )}
      {menu && (
        <MenuOverlay
          key={menu.id}
          request={menu}
          close={controller.dismissMenu}
          switchMenu={menu.menuBarId ? switchMenu : undefined}
        />
      )}
      {dialogRequest && (
        <DialogOverlay
          key={dialogRequest.id}
          options={dialogRequest.options}
          resolve={dialogRequest.resolve}
        />
      )}
    </div>
  );
}
