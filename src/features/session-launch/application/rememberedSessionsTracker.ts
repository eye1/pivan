import {
  REMEMBERED_SESSIONS_VERSION,
  reconcileRememberedSessions,
  type RememberedSession,
  type RememberedSessionsRecord,
  type SessionRestoreTabFact,
} from "../domain/sessionRestore";

const REMEMBERED_SESSIONS_COALESCE_MS = 250;

export interface RememberedSessionsTrackerPorts {
  save(record: RememberedSessionsRecord): void;
  schedule(run: () => void, delayMs: number): () => void;
}

export interface RememberedSessionsTracker {
  update(facts: readonly SessionRestoreTabFact[]): void;
  markObserved(paths: readonly string[]): void;
  flush(): void;
  dispose(): void;
}

export function createRememberedSessionsTracker(
  input: { workspaceRoot: string; backendId: string; stored: readonly RememberedSession[] },
  ports: RememberedSessionsTrackerPorts,
): RememberedSessionsTracker {
  let stored = [...input.stored];
  let observed: ReadonlySet<string> = new Set();
  let facts: readonly SessionRestoreTabFact[] = [];
  let lastSaved = JSON.stringify(stored);
  let cancel: (() => void) | null = null;
  let disposed = false;

  function flush() {
    cancel = null;
    if (disposed) return;
    const next = reconcileRememberedSessions({ facts, stored, observed });
    observed = next.observed;
    stored = next.entries;
    const serialized = JSON.stringify(stored);
    if (serialized === lastSaved) return;
    lastSaved = serialized;
    ports.save({
      version: REMEMBERED_SESSIONS_VERSION,
      workspaceRoot: input.workspaceRoot,
      backendId: input.backendId,
      entries: stored,
    });
  }

  return {
    update(next) {
      facts = next;
      if (disposed || cancel) return;
      cancel = ports.schedule(flush, REMEMBERED_SESSIONS_COALESCE_MS);
    },
    markObserved(paths) {
      observed = new Set([...observed, ...paths]);
    },
    flush() {
      cancel?.();
      flush();
    },
    dispose() {
      disposed = true;
      cancel?.();
      cancel = null;
    },
  };
}
