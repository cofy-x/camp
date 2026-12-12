import { useSyncExternalStore } from 'react';
import { APIError } from '../../shared/api/http';
import {
  runnersApi,
  type RunnerSource,
  type SourceImportInput,
} from '../runners/api';

export type ImportReceipt =
  | { input: SourceImportInput; importId?: string }
  | { input?: undefined; importId: string };

export type ImportFields = Pick<
  SourceImportInput,
  'runnerId' | 'sourceId' | 'roomName'
>;

type ImportDraft = ImportFields & { error: string };
type ImportState = ImportReceipt | { draft: ImportDraft };

export function parseImportState(value: string | null): ImportState | null {
  if (!value) return null;
  try {
    const record = JSON.parse(value) as Partial<ImportReceipt> & {
      draft?: Partial<ImportDraft>;
    };
    if (
      record.draft &&
      record.input === undefined &&
      record.importId === undefined
    ) {
      const { runnerId, sourceId, roomName, error } = record.draft;
      if (
        typeof runnerId !== 'string' ||
        typeof sourceId !== 'string' ||
        typeof roomName !== 'string' ||
        typeof error !== 'string' ||
        !error
      )
        return null;
      return { draft: { runnerId, sourceId, roomName, error } };
    }
    const input = record.input;
    if (!input && typeof record.importId === 'string' && record.importId)
      return { importId: record.importId };
    if (
      !input ||
      typeof input.requestId !== 'string' ||
      !input.requestId ||
      typeof input.runnerId !== 'string' ||
      !input.runnerId ||
      typeof input.sourceId !== 'string' ||
      !input.sourceId ||
      typeof input.expectedSourceRevision !== 'string' ||
      !input.expectedSourceRevision ||
      typeof input.roomName !== 'string' ||
      !input.roomName.trim() ||
      (record.importId !== undefined && typeof record.importId !== 'string')
    )
      return null;
    return { input, importId: record.importId };
  } catch {
    return null;
  }
}

const memory = new Map<string, ImportState | null>();

const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useImportState(userId: string) {
  return useSyncExternalStore(subscribe, () => readImportState(userId));
}

export function readImportState(userId: string) {
  if (!memory.has(userId)) {
    let saved: ImportState | null = null;
    try {
      saved = parseImportState(
        sessionStorage.getItem(`camp:source-import:${userId}`),
      );
    } catch {
      // The receipt remains available for the lifetime of this tab.
    }
    memory.set(userId, saved);
  }
  return memory.get(userId) ?? null;
}

export function readImportReceipt(userId: string) {
  const state = readImportState(userId);
  return state && 'draft' in state ? null : state;
}

export function saveImportState(userId: string, value: ImportState | null) {
  memory.set(userId, value);
  try {
    if (value)
      sessionStorage.setItem(
        `camp:source-import:${userId}`,
        JSON.stringify(value),
      );
    else sessionStorage.removeItem(`camp:source-import:${userId}`);
  } catch {
    // Preserve receipt identity across window closes when storage is unavailable.
  }
  for (const listener of listeners) listener();
}

// A reopened panel can replay the same frozen input while an earlier POST is
// pending. All overlapping replies must refuse admission before the form can reopen.
type ImportSubmissions = {
  input: SourceImportInput;
  pending: number;
  uncertain: boolean;
  sourceRefused: boolean;
  nameRefusal?: string;
  catalogs: Set<RunnerSource[]>;
};

const submissions = new Map<string, ImportSubmissions>();
const rejectedCatalogs = new WeakSet<RunnerSource[]>();

// A new scoped GET supplies a new observation, even when the source list is
// unchanged. Reopening the panel alone cannot make a rejected observation fresh.
export function currentImportSources(catalog: RunnerSource[] | undefined) {
  return catalog && !rejectedCatalogs.has(catalog) ? catalog : undefined;
}

export async function submitImport(
  userId: string,
  input: SourceImportInput,
  catalog?: RunnerSource[],
) {
  const selected = readImportReceipt(userId);
  if (selected && (selected.input !== input || selected.importId)) return;
  let group = submissions.get(userId);
  if (group?.input !== input) {
    group = {
      input,
      pending: 0,
      uncertain: false,
      sourceRefused: false,
      catalogs: new Set(),
    };
    submissions.set(userId, group);
  }
  if (
    catalog?.some(
      (source) =>
        source.id === input.sourceId &&
        source.revision === input.expectedSourceRevision,
    )
  )
    group.catalogs.add(catalog);
  group.pending++;
  const attempt = { input };
  saveImportState(userId, attempt);
  try {
    const { sourceImport } = await runnersApi.importSource(input);
    const current = readImportReceipt(userId);
    if (current?.input !== input || current.importId) return;
    saveImportState(userId, { input, importId: sourceImport.id });
    return sourceImport;
  } catch (error) {
    const current = readImportReceipt(userId);
    if (current?.input !== input || current.importId) return;
    const code = error instanceof APIError ? error.code : '';
    if (
      [
        'revision_conflict',
        'source_unavailable',
        'runner_unavailable',
      ].includes(code)
    )
      group.sourceRefused = true;
    else if (error instanceof APIError && code === 'name_conflict')
      group.nameRefusal = error.message;
    else if (code !== 'invalid_import') group.uncertain = true;
    if (group.pending === 1 && !group.uncertain) {
      if (group.sourceRefused)
        for (const observation of group.catalogs)
          rejectedCatalogs.add(observation);
      const { runnerId, sourceId, roomName } = input;
      saveImportState(
        userId,
        group.nameRefusal
          ? {
              draft: { runnerId, sourceId, roomName, error: group.nameRefusal },
            }
          : null,
      );
    }
    if (current === attempt) throw error;
  } finally {
    group.pending--;
    if (group.pending === 0 && submissions.get(userId) === group)
      submissions.delete(userId);
  }
}
