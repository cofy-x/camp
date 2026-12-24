import { useLayoutEffect, useRef, type KeyboardEvent } from 'react';
import { PixelIcon } from '../controls';
import type { overviewGrid } from '../model';
import type { AppDefinition, DesktopWindow } from '../types';

export function WindowPicker({
  grid,
  frames,
  activeId,
  onCancel,
  onPick,
}: {
  grid: ReturnType<typeof overviewGrid>;
  frames: { win: DesktopWindow; app: AppDefinition }[];
  activeId: string | null;
  onCancel: (opener: HTMLElement | null) => void;
  onPick: (id: string) => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);

  useLayoutEffect(() => {
    const current = document.activeElement;
    if (current instanceof HTMLElement && !panel.current?.contains(current))
      opener.current = current;
    const target =
      panel.current?.querySelector<HTMLButtonElement>(
        '[aria-current="true"]',
      ) ?? panel.current?.querySelector('button');
    target?.focus({ preventScroll: true });
  }, []);

  function navigate(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const count = frames.length;
    const { columns } = grid;
    let next = index;
    switch (event.key) {
      case 'Escape':
        event.preventDefault();
        event.stopPropagation();
        onCancel(opener.current);
        return;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = count - 1;
        break;
      case 'ArrowDown':
        if (Math.floor(index / columns) < Math.floor((count - 1) / columns))
          next = Math.min(index + columns, count - 1);
        break;
      case 'ArrowUp':
        if (index >= columns) next -= columns;
        break;
      case 'Tab':
        next += event.shiftKey ? -1 : 1;
        break;
      case 'ArrowLeft':
        next--;
        break;
      case 'ArrowRight':
        next++;
        break;
      default:
        return;
    }
    event.preventDefault();
    panel.current
      ?.querySelectorAll('button')
      [(next + count) % count]?.focus({ preventScroll: true });
  }

  return (
    <div
      ref={panel}
      className="p9-window-picker"
      role="group"
      aria-label="Choose a window"
      onClick={(event) => {
        if (event.target === event.currentTarget) onCancel(opener.current);
      }}
    >
      {frames.map(({ win, app }, index) => {
        const { left, top, width, height } = grid.cells[index];
        const short =
          width < 220 &&
          !frames.some(
            (frame) => frame.win.id !== win.id && frame.app.id === app.id,
          );
        return (
          <button
            type="button"
            key={win.id}
            className="p9-overview-pick"
            title={win.title}
            aria-label={`Switch to ${win.title}`}
            aria-current={activeId === win.id ? 'true' : undefined}
            style={{ left, top, width, height }}
            onKeyDown={(event) => navigate(event, index)}
            onClick={() => onPick(win.id)}
          >
            <span>
              <PixelIcon name={app.icon} size={16} />
              <span>{short ? app.title : win.title}</span>
            </span>
          </button>
        );
      })}
      <span className="p9-overview-hint">
        Choose a window · Escape to return
      </span>
    </div>
  );
}
