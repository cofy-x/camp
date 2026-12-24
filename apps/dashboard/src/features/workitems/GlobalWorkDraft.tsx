import { createContext, useContext, type ReactNode } from 'react';
import { usePrivateDraft } from '../../team/usePrivateDraft';
import type { CreationDraft } from './creationDraft';

const GlobalWorkDraft = createContext<ReturnType<
  typeof usePrivateDraft<CreationDraft>
> | null>(null);

// Desktop and Work edit one goal, with a single autosave writer per session.
export function GlobalWorkDraftProvider({ children }: { children: ReactNode }) {
  const draft = usePrivateDraft<CreationDraft>(
    'conversation',
    'work-item-create::manual',
    null,
  );
  return (
    <GlobalWorkDraft.Provider value={draft}>
      {children}
    </GlobalWorkDraft.Provider>
  );
}

export function useGlobalWorkDraft() {
  const draft = useContext(GlobalWorkDraft);
  if (!draft) throw new Error('Missing global work draft');
  return draft;
}
