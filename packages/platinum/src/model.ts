import type {
  AppDefinition,
  Bounds,
  DesktopLayout,
  DesktopWindow,
  DesktopViewport,
  MenuGroup,
  Point,
  Size,
  WindowParams,
} from './types';

export const MENU_HEIGHT = 20;
export const STRIP_HEIGHT = 24;
export const ICON_SIZE = { width: 88, height: 74 };

/** Applications replace matching menus and insert additional menus after their preceding contribution. */
export function mergeMenuGroups(
  defaults: MenuGroup[],
  contributions: MenuGroup[],
): MenuGroup[] {
  const groups = [...defaults];
  let insertion = Math.max(
    0,
    groups.findIndex((group) => group.id === 'window'),
  );
  if (!insertion) insertion = groups.length;
  for (const group of contributions) {
    const existing = groups.findIndex((candidate) => candidate.id === group.id);
    if (existing >= 0) {
      groups[existing] = group;
      insertion = existing + 1;
    } else {
      groups.splice(insertion, 0, group);
      insertion += 1;
    }
  }
  return groups;
}

export function windowIdentity(
  app: AppDefinition,
  params: WindowParams = {},
): string {
  return `${app.id}:${app.windowKey?.(params) ?? 'main'}`;
}

/** Keep every title bar reachable without destroying a stored large-screen layout. */
export function visibleBounds(
  bounds: Bounds,
  viewport: DesktopViewport,
  minSize: Size = { width: 240, height: 160 },
): Bounds {
  const menuHeight = viewport.menuHeight ?? MENU_HEIGHT;
  const stripHeight = viewport.stripHeight ?? STRIP_HEIGHT;
  const availableWidth = Math.max(1, viewport.width - 8);
  const availableHeight = Math.max(
    1,
    viewport.height - menuHeight - stripHeight - 16,
  );
  const width = Math.min(availableWidth, Math.max(minSize.width, bounds.width));
  const height = Math.min(
    availableHeight,
    Math.max(minSize.height, bounds.height),
  );
  return {
    x: Math.round(
      Math.min(Math.max(4, bounds.x), Math.max(4, viewport.width - width - 4)),
    ),
    y: Math.round(
      Math.min(
        Math.max(menuHeight + 6, bounds.y),
        Math.max(menuHeight + 6, viewport.height - height - stripHeight - 8),
      ),
    ),
    width: Math.round(width),
    height: Math.round(height),
  };
}

export function resizeBounds(
  bounds: Bounds,
  delta: Point,
  edge: string,
  minSize: Size,
  viewport: DesktopViewport,
): Bounds {
  const next = { ...bounds };
  if (edge.includes('e')) next.width += delta.x;
  if (edge.includes('s')) next.height += delta.y;
  if (edge.includes('w')) {
    next.x += delta.x;
    next.width -= delta.x;
  }
  if (edge.includes('n')) {
    next.y += delta.y;
    next.height -= delta.y;
  }
  if (next.width < minSize.width) {
    if (edge.includes('w')) next.x -= minSize.width - next.width;
    next.width = minSize.width;
  }
  if (next.height < minSize.height) {
    if (edge.includes('n')) next.y -= minSize.height - next.height;
    next.height = minSize.height;
  }
  return visibleBounds(next, viewport, minSize);
}

export function selectionAfterClick(
  current: string[],
  id: string,
  additive: boolean,
): string[] {
  if (!additive) return [id];
  return current.includes(id)
    ? current.filter((item) => item !== id)
    : [...current, id];
}

export function intersects(a: Bounds, b: Bounds): boolean {
  return (
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y
  );
}

export function marqueeBounds(start: Point, end: Point): Bounds {
  return {
    x: Math.min(start.x, end.x),
    y: Math.min(start.y, end.y),
    width: Math.abs(end.x - start.x),
    height: Math.abs(end.y - start.y),
  };
}

/** Clamp one shared movement vector so selected icons retain their spacing. */
export function moveIconGroup(
  positions: Record<string, Point>,
  ids: string[],
  delta: Point,
  viewport: DesktopViewport,
  snap = false,
): Record<string, Point> {
  const selected = ids.filter((id) => positions[id]);
  if (!selected.length) return {};
  const points = selected.map((id) => positions[id]);
  const anchor = points[0];
  const dx = snap
    ? Math.round((anchor.x + delta.x) / 8) * 8 - anchor.x
    : delta.x;
  const dy = snap
    ? Math.round((anchor.y + delta.y) / 8) * 8 - anchor.y
    : delta.y;
  const x = Math.min(
    Math.max(dx, -Math.min(...points.map((point) => point.x))),
    viewport.width -
      ICON_SIZE.width -
      Math.max(...points.map((point) => point.x)),
  );
  const y = Math.min(
    Math.max(
      dy,
      (viewport.menuHeight ?? MENU_HEIGHT) +
        6 -
        Math.min(...points.map((point) => point.y)),
    ),
    viewport.height -
      ICON_SIZE.height -
      (viewport.stripHeight ?? STRIP_HEIGHT) -
      8 -
      Math.max(...points.map((point) => point.y)),
  );
  return Object.fromEntries(
    selected.map((id) => [
      id,
      { x: positions[id].x + x, y: positions[id].y + y },
    ]),
  );
}

export function initialIconPosition(
  index: number,
  viewport: DesktopViewport,
): Point {
  const menuHeight = viewport.menuHeight ?? MENU_HEIGHT;
  const stripHeight = viewport.stripHeight ?? STRIP_HEIGHT;
  const rows = Math.max(
    1,
    Math.floor(
      (viewport.height - menuHeight - stripHeight - 30) / ICON_SIZE.height,
    ),
  );
  return {
    x: Math.max(8, viewport.width - 100 - Math.floor(index / rows) * 94),
    y: menuHeight + 20 + (index % rows) * ICON_SIZE.height,
  };
}

/** Place newly registered icons around saved positions without rearranging them. */
export function resolvedIconPositions(
  ids: string[],
  saved: Record<string, Point>,
  viewport: DesktopViewport,
  reserved?: Bounds,
): Record<string, Point> {
  const bounds = (point: Point): Bounds => ({
    x: Math.max(0, Math.min(point.x, viewport.width - ICON_SIZE.width)),
    y: Math.max(
      (viewport.menuHeight ?? MENU_HEIGHT) + 6,
      Math.min(
        point.y,
        viewport.height -
          ICON_SIZE.height -
          (viewport.stripHeight ?? STRIP_HEIGHT) -
          8,
      ),
    ),
    ...ICON_SIZE,
  });
  const occupied = reserved ? [reserved] : [];
  const positions: Record<string, Point> = {};
  for (const id of ids) {
    if (!Object.hasOwn(saved, id)) continue;
    const candidate = bounds(saved[id]);
    if (occupied.some((other) => intersects(candidate, other))) continue;
    positions[id] = saved[id];
    occupied.push(candidate);
  }
  let slot = 0;
  for (const id of ids) {
    if (Object.hasOwn(positions, id)) continue;
    let candidate = initialIconPosition(slot++, viewport);
    // Small viewports can have fewer grid slots than icons; keep placement bounded.
    for (let attempts = 0; attempts < ids.length * 4; attempts++) {
      if (!occupied.some((other) => intersects(bounds(candidate), other)))
        break;
      candidate = initialIconPosition(slot++, viewport);
    }
    positions[id] = candidate;
    occupied.push(bounds(candidate));
  }
  return positions;
}

// Keep a full-size caption below each preview, even on a short display.
// Center the last row so one extra window does not sit alone in a corner.
export function overviewGrid(windows: Bounds[], viewport: DesktopViewport) {
  const count = windows.length;
  const top = (viewport.menuHeight ?? MENU_HEIGHT) + 6;
  const bottom = (viewport.stripHeight ?? STRIP_HEIGHT) + 16;
  const width = Math.max(1, viewport.width - 16);
  const height = Math.max(1, viewport.height - top - bottom);
  const aspect = Math.min(1.5, Math.max(0.5, width / height / 1.65));
  const capacity = Math.max(1, Math.ceil(Math.sqrt(count * aspect)));
  const rows = Math.max(1, Math.ceil(count / capacity));
  const columns = Math.max(1, Math.ceil(count / rows));
  const cellWidth = width / columns;
  const cellHeight = height / rows;
  const cells = windows.map((bounds, index) => {
    const row = Math.floor(index / columns);
    const items = Math.min(columns, count - row * columns);
    const centerX =
      viewport.width / 2 + ((index % columns) - (items - 1) / 2) * cellWidth;
    const centerY = top + (row + 0.5) * cellHeight;
    const scale = Math.max(
      0,
      Math.min(
        (cellWidth - 28) / bounds.width,
        (cellHeight - 50) / bounds.height,
        1,
      ),
    );
    const previewWidth = bounds.width * scale;
    const previewHeight = bounds.height * scale;
    const x = Math.round(centerX - previewWidth / 2 - bounds.x);
    const y = Math.round(centerY - previewHeight / 2 - 11 - bounds.y);
    const width = Math.min(cellWidth - 8, Math.max(240, previewWidth + 20));
    const height = previewHeight + 42;
    return {
      left: centerX - width / 2,
      top: centerY - height / 2,
      width,
      height,
      transform: `translate(${x}px, ${y}px) scale(${scale})`,
    };
  });
  return { columns, cells };
}

export function sanitizeLayout(
  layout: DesktopLayout | undefined,
  apps: AppDefinition[],
): DesktopLayout {
  const valid = layout?.version === 1 && Array.isArray(layout.windows);
  const windows: DesktopWindow[] = [];
  if (valid)
    for (const candidate of layout.windows) {
      if (
        !candidate ||
        !apps.some((app) => app.id === candidate.appId) ||
        typeof candidate.id !== 'string' ||
        windows.some((win) => win.id === candidate.id)
      )
        continue;
      if (
        ![candidate.x, candidate.y, candidate.width, candidate.height].every(
          Number.isFinite,
        )
      )
        continue;
      const prior = windows.findIndex(
        (win) => windowSlot(win, apps) === windowSlot(candidate, apps),
      );
      if (prior >= 0) windows.splice(prior, 1);
      windows.push({
        ...candidate,
        title: String(candidate.title || candidate.appId),
        params: Object.fromEntries(
          Object.entries(candidate.params || {}).filter(
            ([, value]) => typeof value === 'string',
          ),
        ),
        shaded: Boolean(candidate.shaded),
        zoomed: Boolean(candidate.zoomed),
      });
    }
  const icons = Object.fromEntries(
    Object.entries(layout?.icons || {}).filter(
      ([, point]) =>
        point && Number.isFinite(point.x) && Number.isFinite(point.y),
    ),
  );
  return {
    version: 1,
    windows,
    icons,
    activeWindowId:
      layout?.activeWindowId === null
        ? null
        : windows.some((win) => win.id === layout?.activeWindowId)
          ? layout!.activeWindowId
          : (windows.at(-1)?.id ?? null),
  };
}

/** A stack has one actual window. Its selected page owns the title and commands. */
export function windowSlot(
  win: Pick<DesktopWindow, 'id' | 'appId'>,
  apps: AppDefinition[],
) {
  const stack = apps.find((item) => item.id === win.appId)?.stack;
  return stack ? 'stack:' + stack : win.id;
}

function centeredBounds(app: AppDefinition, viewport: DesktopViewport) {
  const { width, height } = app.defaultSize ?? { width: 540, height: 360 };
  return visibleBounds(
    {
      // Leave the desktop icon column and Control Strip a little more room.
      x: viewport.width * (app.home ? 0.49 : 0.5) - width / 2,
      y: viewport.height * (app.home ? 0.47 : 0.5) - height / 2,
      width,
      height,
    },
    viewport,
    app.minSize,
  );
}

/** Zoom and responsive centering never overwrite the user's normal bounds. */
export function frameBounds(
  win: DesktopWindow,
  app: AppDefinition,
  viewport: DesktopViewport,
) {
  if (viewport.width < 600 || win.zoomed)
    return visibleBounds(
      { x: 0, y: 0, width: viewport.width, height: viewport.height },
      viewport,
      app.minSize,
    );
  return win.automatic
    ? centeredBounds(app, viewport)
    : visibleBounds(win, viewport, app.minSize);
}

export function openWindow(
  layout: DesktopLayout,
  apps: AppDefinition[],
  app: AppDefinition,
  params: WindowParams,
  viewport: DesktopViewport,
  title?: string,
): DesktopLayout {
  const id = windowIdentity(app, params);
  const slot = windowSlot({ id, appId: app.id }, apps);
  const current = layout.windows.find((win) => windowSlot(win, apps) === slot);
  const next: DesktopWindow = {
    ...(current ?? {
      ...centeredBounds(app, viewport),
      automatic: true,
      zoomed: false,
    }),
    id,
    appId: app.id,
    shaded: false,
    params: current?.id === id ? current.params : params,
    title: title ?? (current?.id === id ? current.title : app.title),
  };
  return {
    ...layout,
    activeWindowId: id,
    windows: [...layout.windows.filter((win) => win !== current), next],
  };
}
