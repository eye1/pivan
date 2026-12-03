import {
  getPivanStorageItem,
  removePivanStorageItem,
  setPivanStorageItem,
} from "../../../lib/pivanStorage";
import {
  parseRememberedSessions,
  type RememberedSessionsRead,
  type RememberedSessionsRecord,
} from "../domain/sessionRestore";

function storageKey(workspaceRoot: string): string {
  return `open-ai-sessions.${encodeURIComponent(workspaceRoot)}`;
}

export function loadRememberedSessions(workspaceRoot: string): RememberedSessionsRead {
  return parseRememberedSessions(getPivanStorageItem(storageKey(workspaceRoot)), workspaceRoot);
}

export function saveRememberedSessions(record: RememberedSessionsRecord): void {
  setPivanStorageItem(storageKey(record.workspaceRoot), JSON.stringify(record));
}

export function clearRememberedSessions(workspaceRoot: string): void {
  removePivanStorageItem(storageKey(workspaceRoot));
}
