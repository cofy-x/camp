import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { useWindowVisibility } from '@cofy-x/camp-platinum';
import { ReadStore, type ReadSnapshot } from './store';

const Context = createContext<ReadStore | null>(null);
const empty: ReadSnapshot<never> = {
  data: undefined,
  error: '',
  loading: false,
  refreshing: false,
};

export function ReadProvider({
  scope,
  children,
}: {
  scope: string;
  children: ReactNode;
}) {
  return <AccountReads key={scope}>{children}</AccountReads>;
}

function AccountReads({ children }: { children: ReactNode }) {
  const [store] = useState(() => new ReadStore());
  useEffect(() => {
    let pageActive = true;
    const sync = (revalidate = false) => {
      const active = pageActive && document.visibilityState !== 'hidden';
      // Reactivation already revalidates subscribed reads.
      if (active && store.isActive() && revalidate) store.invalidateAll();
      else store.setActive(active);
    };
    const visibilityChanged = () => sync(true);
    const hide = () => {
      pageActive = false;
      sync();
    };
    const show = (event: PageTransitionEvent) => {
      pageActive = true;
      sync(event.persisted);
    };
    document.addEventListener('visibilitychange', visibilityChanged);
    window.addEventListener('pagehide', hide);
    window.addEventListener('pageshow', show);
    sync();
    return () => {
      document.removeEventListener('visibilitychange', visibilityChanged);
      window.removeEventListener('pagehide', hide);
      window.removeEventListener('pageshow', show);
      store.dispose();
    };
  }, [store]);
  return <Context.Provider value={store}>{children}</Context.Provider>;
}

export function useReadStore() {
  const store = useContext(Context);
  if (!store) throw new Error('Shared reads are unavailable.');
  return store;
}

export function useReadVisibility() {
  const store = useReadStore();
  const windowVisible = useWindowVisibility();
  const active = useSyncExternalStore(store.subscribeActivity, store.isActive);
  return windowVisible && active && document.visibilityState !== 'hidden';
}

const noopSubscribe = () => () => {};
const alwaysActive = () => true;

export function useOptionalReadVisibility() {
  const store = useContext(Context);
  const windowVisible = useWindowVisibility();
  const active = useSyncExternalStore(
    store ? store.subscribeActivity : noopSubscribe,
    store ? store.isActive : alwaysActive,
  );
  if (typeof document === 'undefined') return true;
  return windowVisible && active && document.visibilityState !== 'hidden';
}

export function useRead<T>(
  path: string | null,
  { enabled = true }: { enabled?: boolean } = {},
) {
  const store = useReadStore();
  const visible = useReadVisibility();
  const active = enabled && visible;
  const subscribe = useCallback(
    (listener: () => void) =>
      path && active ? store.subscribe(path, listener) : () => {},
    [path, active, store],
  );
  const snapshot = useCallback(
    () =>
      path
        ? active
          ? store.snapshot<T>(path)
          : (store.peek<T>(path) ?? empty)
        : empty,
    [path, active, store],
  );
  const state = useSyncExternalStore(subscribe, snapshot);
  const refresh = useCallback(
    () => (path ? store.refresh(path) : Promise.resolve()),
    [path, store],
  );
  return { ...state, refresh };
}

// Paging keeps the previous cursor on screen until the next cursor is ready.
// A different collection or an access denial must never inherit that fallback.
export function useReadPage<T>(
  path: string | null,
  collection: string,
  options?: { enabled?: boolean },
) {
  const read = useRead<T>(path, options);
  const [previous, setPrevious] = useState<{
    path: string;
    collection: string;
    data: T;
  }>();
  useEffect(() => {
    if (read.accessDenied) setPrevious(undefined);
    else if (path && read.data !== undefined)
      setPrevious({ path, collection, data: read.data });
  }, [collection, path, read.data, read.accessDenied]);
  const displayed =
    !path || read.accessDenied
      ? undefined
      : read.data !== undefined
        ? { path, data: read.data }
        : previous?.collection === collection
          ? previous
          : undefined;
  return { ...read, displayed };
}
