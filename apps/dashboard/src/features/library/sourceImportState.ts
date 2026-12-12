import { useSyncExternalStore } from 'react';
import { APIError } from '../../shared/api/http';
import { runnersApi, type SourceImportInput } from '../runners/api';

export type ImportReceipt =
  | { input: SourceImportInput; importId?: string }
  | { input?: undefined; importId: string };

export function parseImportReceipt(value: string | null): ImportReceipt | null {
  if (!value) return null;
  try {
    const record = JSON.parse(value) as Partial<ImportReceipt>;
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

const memory = new Map<string, ImportReceipt | null>();

const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useImportReceipt(userId: string) {
  return useSyncExternalStore(subscribe, () => readImportReceipt(userId));
}

export function readImportReceipt(userId: string) {
  if (!memory.has(userId)) {
    let saved: ImportReceipt | null = null;
    try {
      saved = parseImportReceipt(
        sessionStorage.getItem(`camp:source-import:${userId}`),
      );
    } catch {
      // The receipt remains available for the lifetime of this tab.
    }
    memory.set(userId, saved);
  }
  return memory.get(userId) ?? null;
}

export function saveImportReceipt(userId: string, value: ImportReceipt | null) {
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
};

const submissions = new Map<string, ImportSubmissions>();

export async function submitImport(userId: string, input: SourceImportInput) {
  const selected = readImportReceipt(userId);
  if (selected && (selected.input !== input || selected.importId)) return;
  let group = submissions.get(userId);
  if (group?.input !== input) {
    group = { input, pending: 0, uncertain: false };
    submissions.set(userId, group);
  }
  group.pending++;
  const attempt = { input };
  saveImportReceipt(userId, attempt);
  try {
    const { sourceImport } = await runnersApi.importSource(input);
    const current = readImportReceipt(userId);
    if (current?.input !== input || current.importId) return;
    saveImportReceipt(userId, { input, importId: sourceImport.id });
    return sourceImport;
  } catch (error) {
    const current = readImportReceipt(userId);
    if (current?.input !== input || current.importId) return;
    const refused =
      error instanceof APIError &&
      [
        'invalid_import',
        'name_conflict',
        'revision_conflict',
        'source_unavailable',
        'runner_unavailable',
      ].includes(error.code);
    if (!refused) group.uncertain = true;
    if (group.pending === 1 && !group.uncertain)
      saveImportReceipt(userId, null);
    if (current === attempt) throw error;
  } finally {
    group.pending--;
    if (group.pending === 0 && submissions.get(userId) === group)
      submissions.delete(userId);
  }
}
