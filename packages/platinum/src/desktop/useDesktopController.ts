import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  initialIconPosition,
  sanitizeLayout,
  windowIdentity,
  windowSlot,
  openWindow,
} from '../model';
import type { MenuRequest } from '../overlays';
import type {
  DesktopAPI,
  DesktopLayout,
  DesktopProps,
  DialogOptions,
  MenuItem,
  Point,
  WindowParams,
} from '../types';
import { viewportSize } from './useViewport';
import { DialogQueue } from './dialogQueue';
import type { DialogRequest } from './dialogQueue';

/** Owns the persisted layout and stable commands shared by every application. */
export function useDesktopController(props: DesktopProps) {
  const [layout, setLayout] = useState<DesktopLayout>(() => {
    const initial = sanitizeLayout(props.initialLayout, props.apps);
    const home = props.apps.find((app) => app.home);
    return home && !initial.activeWindowId
      ? openWindow(initial, props.apps, home, {}, viewportSize())
      : initial;
  });
  const propsRef = useRef(props);
  const activationRevision = useRef(0);
  const getActivationRevision = useCallback(
    () => activationRevision.current,
    [],
  );
  propsRef.current = props;
  const [overview, setOverview] = useState(false);
  const [menu, setMenu] = useState<MenuRequest | null>(null);
  const menuCounter = useRef(0);
  const [dialogRequest, setDialogRequest] = useState<DialogRequest>();
  const [dialogs] = useState(() => new DialogQueue(setDialogRequest));
  useEffect(() => () => dialogs.cancelAll(), [dialogs]);
  useLayoutEffect(() => {
    const signal = menu?.signal;
    if (!signal) return;
    const cancel = () =>
      setMenu((current) => (current === menu ? null : current));
    if (signal.aborted) cancel();
    else signal.addEventListener('abort', cancel);
    return () => signal.removeEventListener('abort', cancel);
  }, [menu]);
  const closeHandlers = useRef(
    new Map<string, () => boolean | Promise<boolean>>(),
  );
  const closing = useRef(new Set<string>());
  useEffect(() => {
    propsRef.current.onLayoutChange?.(layout);
  }, [layout]);

  const activateWindow = useCallback((id: string, reveal = false) => {
    activationRevision.current++;
    setOverview(false);
    setLayout((current) => {
      const target = current.windows.find((item) => item.id === id);
      if (!target) return current;
      if (
        current.activeWindowId === id &&
        (!target.shaded || !reveal) &&
        current.windows.at(-1)?.id === id
      )
        return current;
      return {
        ...current,
        activeWindowId: id,
        windows: [
          ...current.windows.filter((item) => item.id !== id),
          {
            ...target,
            shaded: reveal ? false : target.shaded,
          },
        ],
      };
    });
  }, []);
  const focusWindow = useCallback(
    (id: string) => activateWindow(id, true),
    [activateWindow],
  );
  const focusDesktop = useCallback(() => {
    activationRevision.current++;
    setLayout((current) =>
      current.activeWindowId === null
        ? current
        : { ...current, activeWindowId: null },
    );
  }, []);
  const openApp = useCallback(
    (
      appId: string,
      params: WindowParams = {},
      options?: { title?: string },
    ) => {
      const app = propsRef.current.apps.find(
        (candidate) => candidate.id === appId,
      );
      if (!app) return '';
      activationRevision.current++;
      const id = windowIdentity(app, params);
      setOverview(false);
      const viewport = viewportSize();
      setLayout((current) =>
        openWindow(
          current,
          propsRef.current.apps,
          app,
          params,
          viewport,
          options?.title,
        ),
      );
      return id;
    },
    [],
  );
  const showDesktop = useCallback(() => {
    setOverview(false);
    setMenu(null);
    const id = propsRef.current.apps.find((app) => app.home)?.id;
    if (id) openApp(id);
    else focusDesktop();
  }, [focusDesktop, openApp]);
  const currentWindows = useRef(layout.windows);
  currentWindows.current = layout.windows;
  const closeWindow = useCallback(async (id: string): Promise<boolean> => {
    const win = currentWindows.current.find((item) => item.id === id);
    if (!win) return false;
    const apps = propsRef.current.apps;
    const slot = windowSlot(win, apps);
    if (closing.current.has(slot)) return false;
    activationRevision.current++;
    closing.current.add(slot);
    try {
      const { stack, home } = apps.find((app) => app.id === win.appId) ?? {};
      const ids = stack
        ? apps
            .filter((app) => app.stack === stack)
            .map((app) => windowIdentity(app))
        : [id];
      for (const pageId of ids) {
        const handler = closeHandlers.current.get(pageId);
        if (handler && !(await handler())) return false;
      }
      if (!currentWindows.current.some((item) => item.id === id)) return false;
      setOverview(false);
      setLayout((current) => {
        const remaining = current.windows.filter((item) => item.id !== id);
        return {
          ...current,
          windows: remaining,
          activeWindowId:
            current.activeWindowId === id
              ? home
                ? null
                : (remaining.at(-1)?.id ?? null)
              : current.activeWindowId,
        };
      });
      return true;
    } finally {
      closing.current.delete(slot);
    }
  }, []);
  const setTitle = useCallback(
    (id: string, title: string) =>
      setLayout((current) =>
        !current.windows.some((win) => win.id === id && win.title !== title)
          ? current
          : {
              ...current,
              windows: current.windows.map((win) =>
                win.id === id ? { ...win, title } : win,
              ),
            },
      ),
    [],
  );
  const arrangeIcons = useCallback(
    () =>
      setLayout((current) => ({
        ...current,
        icons: Object.fromEntries(
          propsRef.current.icons.map((icon, index) => [
            icon.id,
            initialIconPosition(index, viewportSize()),
          ]),
        ),
      })),
    [],
  );
  const openMenu = useCallback((request: Omit<MenuRequest, 'id'>) => {
    if (request.items.length && !request.signal?.aborted)
      setMenu({
        ...request,
        id: ++menuCounter.current,
      });
  }, []);
  const contextMenu = useCallback(
    (items: MenuItem[], point: Point, signal?: AbortSignal) => {
      openMenu({
        items,
        point,
        signal,
        opener:
          document.activeElement instanceof HTMLElement
            ? document.activeElement
            : null,
      });
    },
    [openMenu],
  );
  const dialog = useCallback(
    (options: DialogOptions, signal?: AbortSignal) => {
      if (!signal?.aborted) setMenu(null);
      return dialogs.open(options, signal);
    },
    [dialogs],
  );
  const beforeClose = useCallback(
    (id: string, handler: () => boolean | Promise<boolean>) => {
      closeHandlers.current.set(id, handler);
      return () => {
        if (closeHandlers.current.get(id) === handler)
          closeHandlers.current.delete(id);
      };
    },
    [],
  );
  const api = useMemo<DesktopAPI>(
    () => ({
      windows: layout.windows,
      activeWindowId: layout.activeWindowId,
      getActivationRevision,
      openApp,
      closeWindow,
      focusWindow,
      setTitle,
      arrangeIcons,
      contextMenu,
      dialog,
      beforeClose,
      showDesktop,
      showAllWindows: () => {
        activationRevision.current++;
        setOverview((current) => !current);
      },
    }),
    [
      layout.windows,
      layout.activeWindowId,
      showDesktop,
      getActivationRevision,
      openApp,
      closeWindow,
      focusWindow,
      setTitle,
      arrangeIcons,
      contextMenu,
      dialog,
      beforeClose,
    ],
  );
  useEffect(() => {
    propsRef.current.onReady?.(api);
  }, [api]);
  const toggleShade = (id: string) =>
    setLayout((current) => ({
      ...current,
      windows: current.windows.map((win) =>
        win.id === id ? { ...win, shaded: !win.shaded } : win,
      ),
    }));
  const toggleZoom = (id: string) =>
    setLayout((current) => ({
      ...current,
      windows: current.windows.map((win) =>
        win.id !== id ? win : { ...win, zoomed: !win.zoomed, shaded: false },
      ),
    }));
  return {
    layout,
    setLayout,
    overview,
    setOverview,
    menu,
    openMenu,
    dismissMenu: () =>
      setMenu((current) => (current === menu ? null : current)),
    dialogRequest,
    api,
    activateWindow,
    focusDesktop,
    toggleShade,
    toggleZoom,
  };
}
