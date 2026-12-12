let prefix = 'camp:rooms:anonymous:';
const memory = new Map<string, string>();
const listeners = new Map<string, Set<() => void>>();

export function setTabStateOwner(userId: string) {
  const next = `camp:rooms:${userId}:`;
  if (next === prefix) return;
  prefix = next;
  memory.clear();
  listeners.clear();
}

export function subscribeStored(key: string, listener: () => void) {
  const scoped = storageKey(key);
  const group = listeners.get(scoped) ?? new Set<() => void>();
  group.add(listener);
  listeners.set(scoped, group);
  return () => {
    group.delete(listener);
    if (!group.size && listeners.get(scoped) === group)
      listeners.delete(scoped);
  };
}

export function accountTabKey(key: string) {
  return prefix + key;
}

// Frozen conversation fields can already contain their originating account.
function storageKey(key: string) {
  return key.includes('camp:rooms:') ? key : accountTabKey(key);
}

export function readStored(key: string) {
  const scoped = storageKey(key);
  if (memory.has(scoped)) return memory.get(scoped)!;
  try {
    return sessionStorage.getItem(scoped) ?? '';
  } catch {
    return '';
  }
}

export function writeStored(key: string, value: string) {
  const scoped = storageKey(key);
  memory.set(scoped, value);
  listeners.get(scoped)?.forEach((listener) => listener());
  try {
    if (value) sessionStorage.setItem(scoped, value);
    else sessionStorage.removeItem(scoped);
  } catch {
    // Keep mounted drafts when browser storage is unavailable or full.
  }
}
