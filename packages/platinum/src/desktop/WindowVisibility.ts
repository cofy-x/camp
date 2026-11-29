import {
  createContext,
  createElement,
  useContext,
  type ReactNode,
} from 'react';

// Hidden windows retain their local state; readers can suspend their work.
export const WindowVisibility = createContext(true);

export function useWindowVisibility() {
  return useContext(WindowVisibility);
}

export function WindowVisibilityScope({
  visible,
  children,
}: {
  visible: boolean;
  children: ReactNode;
}) {
  const parentVisible = useWindowVisibility();
  return createElement(
    WindowVisibility.Provider,
    { value: parentVisible && visible },
    children,
  );
}
