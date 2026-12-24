import { useEffect, useRef } from 'react';

// Both forms start disabled while their private draft loads. Focus only on
// entry, never on a save retry, in a background window or over a mobile keyboard.
export function useWorkFieldFocus(ready: boolean) {
  const field = useRef<HTMLTextAreaElement>(null);
  const opened = useRef(false);
  useEffect(() => {
    if (!ready || opened.current || !field.current) return;
    opened.current = true;
    if (
      !matchMedia('(pointer: coarse)').matches &&
      document.activeElement === document.body &&
      field.current.closest('.p9-window.is-active') &&
      field.current.getClientRects().length
    )
      field.current.focus({ preventScroll: true });
  }, [ready]);
  return field;
}
