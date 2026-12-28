import type { WorkItemInput } from './api';

export type CreateDraft = Omit<WorkItemInput, 'requestId'> & {
  delegate?: boolean;
  expiryEdited?: boolean;
  projectDefaultsPending?: boolean;
  customDefaults?: WorkDefaultsFields;
};

type UnassignedDraft = {
  goal: string;
  rooms: Record<string, Omit<CreateDraft, 'goal'>>;
};

export type CreationDraft = CreateDraft | UnassignedDraft | null;

// A draft may still hold execution choices after the user switches back to
// tracking. Only include the context the user can review in tracking mode.
export function recordingInput(
  {
    goal,
    completionCriteria,
    dueAt,
    evidenceIds,
    follow,
  }: Omit<WorkItemInput, 'requestId'>,
  messageId?: string,
  sourceEventId?: string,
): Omit<WorkItemInput, 'requestId'> {
  return {
    goal,
    completionCriteria,
    dueAt,
    evidenceIds,
    messageId,
    sourceEventId,
    follow: messageId || sourceEventId ? follow : undefined,
    start: false,
  };
}

export type WorkDefaultsFields = Pick<
  WorkItemInput,
  | 'completionMode'
  | 'participantAgentIds'
  | 'firstAgentId'
  | 'budget'
  | 'githubDelivery'
>;

export function workDefaultsFields({
  completionMode,
  participantAgentIds,
  firstAgentId,
  budget,
  githubDelivery,
}: WorkDefaultsFields): WorkDefaultsFields {
  return {
    completionMode,
    participantAgentIds,
    firstAgentId,
    budget,
    githubDelivery,
  };
}

export function matchesWorkDefaults(
  values: WorkDefaultsFields,
  defaults: WorkDefaultsFields,
) {
  return (
    canonicalJSON(workDefaultsFields(values)) ===
    canonicalJSON(workDefaultsFields(defaults))
  );
}

/** Deterministic JSON serialization with sorted object keys at every depth. */
export function canonicalJSON(value: unknown) {
  return JSON.stringify(value, (_key, entry: unknown) =>
    entry && typeof entry === 'object' && !Array.isArray(entry)
      ? Object.fromEntries(
          Object.entries(entry).sort(([left], [right]) =>
            left < right ? -1 : left > right ? 1 : 0,
          ),
        )
      : entry,
  );
}

// Private JSON may return with reordered keys after storage. Cleanup must
// recognize the submitted draft without treating another draft as expendable.
export function matchesCreationDraft(current: unknown, snapshot?: string) {
  if (snapshot === undefined) return false;
  try {
    return canonicalJSON(current) === canonicalJSON(JSON.parse(snapshot));
  } catch {
    return false;
  }
}
