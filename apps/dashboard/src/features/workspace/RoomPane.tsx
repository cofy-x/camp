import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { WindowVisibilityScope, type DesktopAPI } from '@cofy-x/camp-platinum';
import type { Room } from './api';

const unavailableOverlay = AbortSignal.abort();

// The toolbar and mounted pane share the same selected Room lifetime. A
// catalog refresh for the same Room preserves its open menus and dialogs.
export function useRoomOverlays(desktop: DesktopAPI, scope: string | null) {
  const [owner, setOwner] = useState<{ scope: string; signal: AbortSignal }>();
  useLayoutEffect(() => {
    if (scope === null) return;
    const controller = new AbortController();
    setOwner({ scope, signal: controller.signal });
    return () => controller.abort();
  }, [scope]);
  const signal = owner?.scope === scope ? owner.signal : unavailableOverlay;
  const scopedDesktop = useMemo<DesktopAPI>(() => {
    const lifetime = (other?: AbortSignal) =>
      other ? AbortSignal.any([signal, other]) : signal;
    return {
      ...desktop,
      contextMenu: (items, point, other) =>
        desktop.contextMenu(items, point, lifetime(other)),
      dialog: (options, other) => desktop.dialog(options, lifetime(other)),
    };
  }, [desktop, signal]);
  return { desktop: scopedDesktop, signal };
}

// Preserve the same Room's private writers and in-flight receipts during a
// catalog denial. Only the current catalog can attach its controls to the DOM.
export function RoomPane({
  room,
  denied,
  desktop,
  children,
}: {
  room?: Room;
  denied: boolean;
  desktop: DesktopAPI;
  children: (room: Room, desktop: DesktopAPI) => ReactNode;
}) {
  const [previous, setPrevious] = useState(room);
  if (!denied && previous !== room) setPrevious(room);
  const retained = room ?? (denied ? previous : undefined);
  const [host] = useState(() => {
    const element = document.createElement('div');
    element.style.display = 'contents';
    return element;
  });
  const attach = useCallback(
    (marker: HTMLSpanElement | null) => {
      if (!marker) return;
      marker.after(host);
      return () => host.remove();
    },
    [host],
  );
  return (
    <>
      {room && <span hidden ref={attach} />}
      {retained &&
        createPortal(
          <WindowVisibilityScope visible={Boolean(room)}>
            {children(retained, desktop)}
          </WindowVisibilityScope>,
          host,
        )}
    </>
  );
}
