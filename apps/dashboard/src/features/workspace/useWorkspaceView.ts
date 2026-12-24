import { useCallback, useState } from 'react';

type Screen =
  | { kind: 'chat' | 'agents' | 'automation' | 'memory' }
  | {
      kind: 'reviews';
      id: string;
      entry?: number;
      revision?: number;
      commit?: string;
    };

type State = { screen: Screen; inspect: string };

export function useWorkspaceView() {
  const [view, setView] = useState<State>({
    screen: { kind: 'chat' },
    inspect: '',
  });
  const setPanel = useCallback(
    (kind: Screen['kind']) =>
      setView((current) => ({
        screen:
          current.screen.kind === kind
            ? current.screen
            : kind === 'reviews'
              ? { kind, id: '' }
              : { kind },
        inspect: '',
      })),
    [],
  );
  const setReviewId = useCallback(
    (id: string, entry?: number, revision?: number, commit?: string) =>
      setView((current) =>
        id
          ? {
              screen: { kind: 'reviews', id, entry, revision, commit },
              inspect: '',
            }
          : current.screen.kind === 'reviews'
            ? { ...current, screen: { kind: 'reviews', id: '' } }
            : current,
      ),
    [],
  );
  const setInspect = useCallback(
    (inspect: string) => setView((current) => ({ ...current, inspect })),
    [],
  );
  return {
    panel: view.screen.kind,
    reviewId: view.screen.kind === 'reviews' ? view.screen.id : '',
    reviewEntry: view.screen.kind === 'reviews' ? view.screen.entry : undefined,
    reviewRevision:
      view.screen.kind === 'reviews' ? view.screen.revision : undefined,
    reviewCommit:
      view.screen.kind === 'reviews' ? view.screen.commit : undefined,
    inspect: view.inspect,
    setPanel,
    setReviewId,
    setInspect,
  };
}
