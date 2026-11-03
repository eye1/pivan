import type { AppDispatch, RootState } from "../../../store/store";
import { piRpcSlice } from "./piRpcSlice";
import {
  projectSessionTiming,
  validTimingTotals,
  type PiSessionTiming,
  type PiTimingPhase,
} from "../../../shared/piSessionTiming";
import {
  readSessionTiming,
  writeSessionTiming,
  type SavedSessionTiming,
} from "../../../services/sessionTiming";

type Totals = Record<PiTimingPhase, number>;
type Store = {
  getState(): RootState;
  dispatch: AppDispatch;
  subscribe(listener: () => void): () => void;
};
type Entry = {
  id: string;
  path: string;
  generation: number;
  timing?: PiSessionTiming;
  loaded: Promise<void>;
  saved?: SavedSessionTiming;
  failed: boolean;
  timer?: ReturnType<typeof setTimeout>;
  signature?: string;
  written?: string;
  pending?: Totals;
  writing?: Promise<void>;
};
let departure: (id: string) => Promise<void> = async () => {};
/** Best-effort observed departure; storage failure must not block legitimate session operations. */
export const flushSessionTiming = (id: string) => departure(id);

/** One adapter for the existing accumulator. No token/view-tick IO and no second clock owner. */
export function startSessionTimingPersistence(
  store: Store,
  recovering: (id: string) => boolean = () => false,
) {
  const entries = new Map<string, Entry>();
  let disposed = false;
  let retry: ReturnType<typeof setTimeout> | undefined;
  const current = (entry: Entry) => !disposed && entries.get(entry.id) === entry;
  const fail = (entry: Entry) => {
    entry.failed = true;
    clearTimeout(entry.timer);
    // No paths, transcript data or provider diagnostics.
    console.warn("Session timing checkpoint unavailable; uncovered history remains Unknown.");
  };
  const pump = (entry: Entry): Promise<void> => {
    if (entry.writing) return entry.writing;
    entry.writing = (async () => {
      while (entry.pending && entry.saved && !entry.failed) {
        const totals = entry.pending;
        entry.pending = undefined;
        const signature = JSON.stringify(totals);
        if (signature === entry.written) continue;
        try {
          const revision = await writeSessionTiming(entry.id, entry.path, {
            lease: entry.saved.lease,
            revision: entry.saved.revision,
            totals,
          });
          entry.saved = { ...entry.saved, revision, totals };
          entry.written = signature;
        } catch {
          fail(entry);
        }
      }
    })().finally(() => {
      entry.writing = undefined;
    });
    return entry.writing;
  };
  const capture = (entry: Entry, at = Date.now()) => {
    if (!entry.saved || entry.failed || entry.timing?.observed === false) return;
    const totals = projectSessionTiming(entry.timing, at);
    if (totals && validTimingTotals(totals)) {
      entry.pending = totals;
      return pump(entry);
    }
  };
  const schedule = (entry: Entry) => {
    if (entry.timer || entry.failed) return;
    entry.timer = setTimeout(() => {
      entry.timer = undefined;
      if (current(entry)) void capture(entry);
    }, 2000);
  };
  const scan = () => {
    if (disposed) return;
    const sessions = store.getState().piRpc.sessions;
    for (const [id, entry] of entries) {
      const session = sessions[id];
      if (
        !session?.isConnected ||
        session.activeSessionPath !== entry.path ||
        session.connectionGeneration !== entry.generation
      ) {
        // Disconnect already froze its boundary. Never extrapolate an old entry after removal/switch.
        if (session?.activeSessionPath === entry.path && !session.isConnected) {
          entry.timing = session.sessionTiming;
          void capture(entry);
        }
        clearTimeout(entry.timer);
        entries.delete(id);
      }
    }
    for (const session of Object.values(sessions)) {
      const { sessionId: id, activeSessionPath: path, connectionGeneration: generation } = session;
      if (
        !session.isConnected ||
        session.status === "connecting" ||
        !path ||
        generation === undefined
      )
        continue;
      if (session.isRestoringSession || recovering(id)) {
        if (!retry)
          retry = setTimeout(() => {
            retry = undefined;
            scan();
          }, 250);
        continue;
      }
      let entry = entries.get(id);
      if (!entry) {
        entry = { id, path, generation, failed: false, loaded: Promise.resolve() };
        entries.set(id, entry);
        const target = entry;
        target.loaded = readSessionTiming(id, path)
          .then((saved) => {
            if (!current(target)) return;
            if (
              !saved ||
              typeof saved.lease !== "string" ||
              !saved.lease.length ||
              saved.lease.length > 32 ||
              !Number.isSafeInteger(saved.revision) ||
              saved.revision < 0 ||
              (saved.totals !== null && !validTimingTotals(saved.totals))
            ) {
              fail(target);
              return;
            }
            target.saved = saved;
            target.written = saved.totals ? JSON.stringify(saved.totals) : undefined;
            store.dispatch(
              piRpcSlice.actions.durableTimingReceived({
                sessionId: id,
                sessionPath: path,
                connectionGeneration: generation,
                totals: saved.totals,
              }),
            );
            if (!store.getState().piRpc.sessions[id]?.timingRestoreApplied) {
              fail(target);
              return;
            }
            scan();
          })
          .catch(() => {
            if (current(target)) fail(target);
          });
      }
      entry.timing = session.sessionTiming;
      if (!entry.saved || entry.failed) continue;
      const timing = session.sessionTiming;
      const signature = timing
        ? JSON.stringify([timing.totals, timing.phase, timing.boundaryAt, timing.observed])
        : "";
      if (signature !== entry.signature) {
        entry.signature = signature;
        schedule(entry);
      }
    }
  };
  const flush = async (id: string) => {
    const entry = entries.get(id);
    if (!entry) return;
    if (!entry.saved) await entry.loaded;
    if (!current(entry)) return;
    entry.timing = store.getState().piRpc.sessions[id]?.sessionTiming;
    clearTimeout(entry.timer);
    entry.timer = undefined;
    await capture(entry);
    // A newer queued observation, if any, drains through the same serialized writer.
    if (entry.pending) await pump(entry);
  };
  departure = flush;
  const unsubscribe = store.subscribe(scan);
  // Long active phases otherwise have no semantic boundary; 6 checkpoints/minute at most.
  // Idle and absent/unavailable coverage perform no periodic writes.
  const checkpoint = setInterval(() => {
    scan();
    for (const entry of entries.values())
      if (entry.timing?.phase && entry.timing.phase !== "idle") void capture(entry);
  }, 10_000);
  scan();
  return () => {
    disposed = true;
    unsubscribe();
    clearInterval(checkpoint);
    clearTimeout(retry);
    for (const entry of entries.values()) clearTimeout(entry.timer);
    entries.clear();
    if (departure === flush) departure = async () => {};
  };
}
