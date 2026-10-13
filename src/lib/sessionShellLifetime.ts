import {
  SESSION_SHELL_LIFETIME_CAPACITY,
  type SessionShellLifetimeRole,
  type SessionShellLifetimeStats,
} from "../shared/diagnostics/memoryDiagnosticExport";

type Reference = Pick<WeakRef<object>, "deref">;

function nativeReference(target: object): Reference {
  return new WeakRef(target);
}

/** Fixed weak windows, no reverse index, finalizer, timer or target payload. */
function createSessionShellLifetimeTracker() {
  const makeReference = typeof WeakRef === "function" ? nativeReference : null;
  const trackingStartedAtMs = Date.now();
  const window = () => ({ observations: 0, references: [] as Reference[] });
  const windows = {
    workspaceSummary: window(),
    renamePiSession: window(),
    openPiSession: window(),
  };

  function observe(role: SessionShellLifetimeRole, target: object | null) {
    if (!makeReference || !target) return;
    const row = windows[role];
    // Only the latest cell is read for idempotence. Do not resurrect every old
    // target for a job on each render; history is sampled only on explicit export.
    if (row.references[row.references.length - 1]?.deref() === target) return;
    if (row.observations === Number.MAX_SAFE_INTEGER) return;
    row.references.push(makeReference(target));
    row.observations += 1;
    if (row.references.length > SESSION_SHELL_LIFETIME_CAPACITY) row.references.shift();
  }

  function sample(): SessionShellLifetimeStats {
    if (!makeReference) return { trackingStartedAtMs, supported: false, counts: null };
    const count = (role: SessionShellLifetimeRole) => {
      const row = windows[role];
      let collected = 0;
      for (const reference of row.references) {
        if (reference.deref() === undefined) collected += 1;
      }
      return {
        observations: row.observations,
        tracked: row.references.length,
        collected,
        notCollected: row.references.length - collected,
        evicted: row.observations - row.references.length,
      };
    };
    return {
      trackingStartedAtMs,
      supported: true,
      counts: {
        workspaceSummary: count("workspaceSummary"),
        renamePiSession: count("renamePiSession"),
        openPiSession: count("openPiSession"),
      },
    };
  }

  return { observe, sample };
}

// Document/module lifetime only. No persistence and no strong reference index.
export const sessionShellLifetime = createSessionShellLifetimeTracker();
