import { getPivanStorageItem, setPivanStorageItem } from "../../../lib/pivanStorage";
import { PINNED_SESSIONS_VERSION, type PinnedSession } from "../domain/pinnedSessions";

const listeners = new Set<() => void>();

function storageKey(workspaceRoot: string): string {
  return `pinned-ai-sessions.${encodeURIComponent(workspaceRoot)}`;
}

export function subscribeToPinnedSessions(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function readPinnedSessions(workspaceRoot: string): string | null {
  return getPivanStorageItem(storageKey(workspaceRoot));
}

export function savePinnedSessions(
  workspaceRoot: string,
  entries: readonly PinnedSession[],
): boolean {
  const raw = JSON.stringify({ version: PINNED_SESSIONS_VERSION, workspaceRoot, entries });
  const key = storageKey(workspaceRoot);
  setPivanStorageItem(key, raw);
  if (getPivanStorageItem(key) !== raw) return false;
  for (const listener of listeners) listener();
  return true;
}
