import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
} from 'react';
import type { DesktopAPI } from '@cofy-x/camp-platinum';
import { flushPrivateDrafts } from '../../team/draftRegistry';
import { useTeam } from '../../team/TeamContext';

/**
 * Coordinates async view transitions with local request revisions,
 * team navigation revisions, and desktop window activation revisions.
 */
export function useSafeTransition(
  desktop: DesktopAPI,
  onInvalidate?: () => void,
) {
  const team = useTeam();
  const revision = useRef(0);
  const onInvalidateRef = useRef(onInvalidate);
  useLayoutEffect(() => {
    onInvalidateRef.current = onInvalidate;
  });
  useEffect(
    () => () => {
      revision.current += 1;
    },
    [],
  );

  const invalidate = useCallback(() => {
    revision.current += 1;
    onInvalidateRef.current?.();
  }, []);

  const track = useCallback(() => {
    const expected = revision.current;
    const teamRevision = team.getNavigationRevision();
    const activationRevision = desktop.getActivationRevision();
    return () =>
      revision.current === expected &&
      team.getNavigationRevision() === teamRevision &&
      desktop.getActivationRevision() === activationRevision;
  }, [desktop, team]);

  const begin = useCallback(() => {
    team.cancelNavigation();
    invalidate();
    return track();
  }, [invalidate, team, track]);

  const flush = useCallback(async () => {
    const isCurrent = begin();
    const saved = await flushPrivateDrafts();
    return { saved, current: isCurrent() };
  }, [begin]);

  return useMemo(
    () => ({ invalidate, track, begin, flush }),
    [begin, flush, invalidate, track],
  );
}
