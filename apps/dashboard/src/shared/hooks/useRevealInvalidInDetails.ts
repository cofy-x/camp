import { useCallback, useRef, type FormEventHandler } from 'react';

/**
 * Opens an enclosing <details> disclosure when native form validation fires on
 * a hidden field, then moves focus into it on the next frame (WebKit-safe).
 */
export function useRevealInvalidInDetails(
  selector = 'details',
): FormEventHandler<HTMLElement> {
  const revealing = useRef(false);
  return useCallback(
    (event) => {
      const field = event.target;
      if (revealing.current || !(field instanceof HTMLElement)) return;
      const section = field.closest<HTMLDetailsElement>(selector);
      if (!section) return;
      revealing.current = true;
      section.open = true;
      requestAnimationFrame(() => {
        revealing.current = false;
        if (field.isConnected && section.open) field.focus();
      });
    },
    [selector],
  );
}
