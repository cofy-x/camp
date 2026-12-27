import type { WorkActionInput, WorkActionName } from './api';

export type WorkActionDraft = Omit<WorkActionInput, 'requestId'> & {
  intent?: WorkActionName | '';
  section?: string;
  instruction?: string;
};

const management: Record<string, string> = {
  completion: 'completion',
  wait: 'reminder',
  attach: 'context',
  follow: 'context',
  delegate: 'automatic',
  stop: 'stop',
  input: 'input',
  answer_continue: 'continue',
};

export function workManagementForIntent(intent: WorkActionName | '') {
  return management[intent] ?? '';
}

export function workSectionIntent(
  section: string,
  saved: WorkActionName | '',
): WorkActionName | '' {
  const intents: Record<string, WorkActionName> = {
    reminder: 'wait',
    context: saved === 'follow' ? 'follow' : 'attach',
    automatic: 'delegate',
    stop: 'stop',
    input: 'input',
    reply: 'answer',
    continue: 'answer_continue',
    start: 'start',
    changes: 'start',
    complete: 'complete',
    completion: 'completion',
  };
  return intents[section] ?? '';
}

export function workActionDraftPreview(draft: WorkActionDraft | null) {
  if (!draft) return '';
  if (draft.intent === 'input') return draft.instruction ?? '';
  if (draft.intent === 'complete') return draft.comment ?? '';
  return (
    draft.content ||
    draft.comment ||
    draft.waitCondition ||
    (draft.evidenceIds ?? []).join('\n')
  );
}
