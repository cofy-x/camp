import { useLayoutEffect, useRef, type MouseEvent } from 'react';

interface ReadingPosition {
  key: string;
  id: string;
  index: number;
  offset: number;
  atTop: boolean;
  items: readonly { id: string }[];
  restoredTop?: number;
}

// Save the row, not just scrollTop. A refresh can reorder work or remove a
// resolved decision while the detail is open.
export function useWorkListPosition(
  key: string,
  visible: boolean,
  items: readonly { id: string }[] | undefined,
) {
  const pane = useRef<HTMLElement>(null);
  const position = useRef<ReadingPosition | null>(null);
  const previous = useRef<string | null>(null);

  function remember(event: MouseEvent) {
    const container = pane.current;
    const row = (event.target as HTMLElement).closest<HTMLElement>(
      '[data-work-row]',
    );
    if (!row || !container || !items) return;
    const id = row.dataset.workRow!;
    position.current = {
      key,
      id,
      items,
      index: Array.from(container.querySelectorAll('[data-work-row]')).indexOf(
        row,
      ),
      atTop: container.scrollTop === 0,
      offset:
        row.getBoundingClientRect().top - container.getBoundingClientRect().top,
    };
  }

  useLayoutEffect(() => {
    const container = pane.current;
    if (!container) return;
    if (!visible) {
      if (previous.current !== null) container.scrollTop = 0;
      if (position.current?.restoredTop !== undefined) position.current = null;
      previous.current = null;
      return;
    }
    if (!items) return;
    const saved = position.current;
    const samePage = previous.current === key;
    if (samePage && saved?.restoredTop === undefined) return;
    previous.current = key;
    position.current = null;
    if (!samePage) container.scrollTop = 0;
    if (!saved || saved.key !== key) return;

    // A cached page can paint before its resumed read completes. Follow the
    // selected row through that refresh only if the reader has not moved on.
    if (samePage) {
      const focus = document.activeElement;
      if (container.scrollTop !== saved.restoredTop) return;
      if (
        focus !== document.body &&
        focus?.getAttribute('data-work-row') !== saved.id
      )
        return;
    }

    const rows = Array.from(
      container.querySelectorAll<HTMLElement>('[data-work-row]'),
    );
    const target =
      rows.find((row) => row.dataset.workRow === saved.id) ??
      rows[Math.min(saved.index, rows.length - 1)];
    if (!target) return;
    const offset = Math.min(
      Math.max(0, saved.offset),
      Math.max(0, container.clientHeight - target.offsetHeight),
    );
    const rowTop =
      container.scrollTop +
      target.getBoundingClientRect().top -
      container.getBoundingClientRect().top;
    // A wider title or a newly visible queue cause can add lines above this
    // row while the detail is open. Preserve the top when both still fit.
    container.scrollTop =
      saved.atTop && rowTop + target.offsetHeight <= container.clientHeight
        ? 0
        : rowTop - offset;
    if (!samePage && items === saved.items) {
      saved.restoredTop = container.scrollTop;
      position.current = saved;
    }
    if (
      container.closest('.p9-window.is-active') &&
      document.activeElement === document.body
    )
      target.focus({ preventScroll: true });
  }, [key, visible, items]);
  useLayoutEffect(() => {
    const container = pane.current;
    if (!visible || !container) return;
    // Window resizing reflows rows after React has restored keyboard focus.
    // Scroll this pane only, leaving unrelated windows and focus alone.
    const observer = new ResizeObserver(() => {
      const focused = document.activeElement;
      if (
        !focused?.matches('[data-work-row]') ||
        !container.contains(focused) ||
        !container.closest('.p9-window.is-active')
      )
        return;
      const row = focused.getBoundingClientRect();
      const bounds = container.getBoundingClientRect();
      if (row.top < bounds.top) container.scrollTop += row.top - bounds.top;
      else if (row.bottom > bounds.bottom)
        container.scrollTop += Math.min(
          row.top - bounds.top,
          row.bottom - bounds.bottom,
        );
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, [visible]);
  return { pane, remember };
}
