import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEventHandler,
  type PointerEventHandler,
} from 'react';
import { readStored, writeStored } from '../../shared/tabState';
import type { Message, RunTimeline } from './api';
import type { useWorkspace } from './useWorkspace';

export function useTimelineScroll({
  key,
  messages,
  runs,
  threadId,
  history,
  sourceId,
  sourceRequest,
}: {
  key: string;
  messages: Message[];
  runs: RunTimeline[];
  threadId: string;
  history: ReturnType<typeof useWorkspace>['history'];
  sourceId: string;
  sourceRequest: number;
}) {
  const scroll = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const initialized = useRef(false);
  const focusedSource = useRef(-1);
  const activity = useRef('');
  const lastSequence = useRef(0);
  const knownRuns = useRef(new Map<string, string>());
  const hadNewer = useRef(false);
  const acceptedPosition = useRef('');
  const scrollIntent = useRef(false);
  const scrollFrame = useRef<number | null>(null);
  const [newActivity, setNewActivity] = useState(false);

  useEffect(
    () => () => {
      if (scrollFrame.current !== null)
        window.cancelAnimationFrame(scrollFrame.current);
    },
    [],
  );

  useLayoutEffect(() => {
    const node = scroll.current;
    if (!node) return;
    const conversationRuns = runs.filter(
      (run) => run.threadRootId === threadId,
    );
    const signature = `${messages.at(-1)?.id ?? ''}:${messages.at(-1)?.updatedAt ?? ''}:${conversationRuns.map((run) => `${run.id}:${run.updatedAt}:${run.status}`).join(',')}`;
    const changed = signature !== activity.current;
    const last = messages.at(-1)?.seq ?? 0;
    const runStates = new Map(
      conversationRuns.map((run) => [run.id, `${run.updatedAt}:${run.status}`]),
    );
    const arrived =
      (lastSequence.current > 0 && last > lastSequence.current) ||
      conversationRuns.some(
        (run) =>
          knownRuns.current.has(run.id) &&
          knownRuns.current.get(run.id) !== runStates.get(run.id),
      ) ||
      (!hadNewer.current && history.hasNewer);
    activity.current = signature;
    lastSequence.current = last;
    knownRuns.current = runStates;
    hadNewer.current = history.hasNewer;
    const moved = acceptedPosition.current !== history.position;
    if (!initialized.current || moved) {
      if (!messages.length && !conversationRuns.length) return;
      const saved = readStored(`window-anchor:${key}`);
      let restored = false;
      if (saved) {
        try {
          const anchor = JSON.parse(saved) as { id: string; offset: number };
          const target = node.querySelector<HTMLElement>(
            `[data-message-id="${CSS.escape(anchor.id)}"]`,
          );
          if (target && Number.isFinite(anchor.offset)) {
            node.scrollTop +=
              target.getBoundingClientRect().top -
              node.getBoundingClientRect().top -
              anchor.offset;
            restored = true;
          }
        } catch {
          /* Ignore an obsolete reading position. */
        }
      }
      if (!restored)
        node.scrollTop =
          moved && initialized.current && history.position.includes('&after=')
            ? 0
            : node.scrollHeight;
      acceptedPosition.current = history.position;
      scrollIntent.current = false;
      follow.current =
        !history.anchored &&
        node.scrollHeight - node.clientHeight - node.scrollTop < 80;
      initialized.current = true;
      setNewActivity(false);
    } else if (follow.current && changed) node.scrollTop = node.scrollHeight;
    else if (arrived) setNewActivity(true);
  }, [
    messages,
    runs,
    threadId,
    key,
    history.position,
    history.anchored,
    history.hasNewer,
  ]);

  useLayoutEffect(() => {
    const node = scroll.current;
    if (!node) return;
    // Follow the latest message as the composer or window changes size.
    // Explicit history navigation keeps its own reading position.
    const observer = new ResizeObserver(() => {
      if (initialized.current && follow.current && !history.anchored)
        node.scrollTop = node.scrollHeight;
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [history.anchored]);

  useLayoutEffect(() => {
    if (!sourceId || focusedSource.current === sourceRequest) return;
    const node = scroll.current?.querySelector<HTMLElement>(
      `[data-message-id="${CSS.escape(sourceId)}"]`,
    );
    if (node) {
      focusedSource.current = sourceRequest;
      node.scrollIntoView({ block: 'center' });
      node.focus({ preventScroll: true });
    }
  }, [sourceId, sourceRequest, messages]);

  function bottom() {
    if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
    follow.current = true;
    setNewActivity(false);
    history.latest();
  }

  function followLatest() {
    follow.current = true;
  }

  const onPointerDown: PointerEventHandler<HTMLDivElement> = (event) => {
    // The scrollbar targets its scroll container. Buttons and previews
    // may move it programmatically without choosing a historical window.
    scrollIntent.current = event.target === event.currentTarget;
  };

  const onKeyDown: KeyboardEventHandler<HTMLDivElement> = (event) => {
    scrollIntent.current =
      !event.defaultPrevented &&
      !(
        event.target instanceof HTMLElement &&
        event.target.closest(
          'input,textarea,select,[contenteditable="true"],[role="textbox"]',
        )
      ) &&
      ['PageUp', 'PageDown', 'Home', 'End', 'ArrowUp', 'ArrowDown'].includes(
        event.key,
      );
  };

  function onScroll() {
    if (scrollFrame.current !== null) return;
    scrollFrame.current = window.requestAnimationFrame(() => {
      scrollFrame.current = null;
      const node = scroll.current;
      if (!node) return;
      const top = node.getBoundingClientRect().top;
      const anchor = [
        ...node.querySelectorAll<HTMLElement>('[data-message-id]'),
      ].find((item) => item.getBoundingClientRect().bottom > top);
      if (anchor)
        writeStored(
          `window-anchor:${key}`,
          JSON.stringify({
            id: anchor.dataset.messageId,
            offset: anchor.getBoundingClientRect().top - top,
          }),
        );
      follow.current =
        node.scrollHeight - node.clientHeight - node.scrollTop < 80;
      if (follow.current) setNewActivity(false);
      else if (scrollIntent.current) history.pin();
    });
  }

  return {
    scrollRef: scroll,
    newActivity,
    bottom,
    followLatest,
    scrollProps: {
      onWheel: () => {
        scrollIntent.current = true;
      },
      onTouchMove: () => {
        scrollIntent.current = true;
      },
      onPointerDown,
      onKeyDown,
      onScroll,
    },
  };
}
