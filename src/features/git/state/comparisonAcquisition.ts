import type { store } from "../../../store/store";
import type { GitComparisonContext } from "../../../shared/git";
import { gitClock } from "../adapters/clock";
import type { GitClock } from "../application/statusRuntime";
import { readTaskComparisons } from "./gitThunks";

type ComparisonStore = Pick<typeof store, "getState" | "subscribe" | "dispatch">;
type Roots = Parameters<typeof readTaskComparisons>[0]["roots"];

function canRead(context: GitComparisonContext | undefined): context is GitComparisonContext {
  return Boolean(
    context?.active && !context.requestId && !context.targetRequestId && !context.contentRequestId,
  );
}

function startAcquisition(
  store: ComparisonStore,
  contextId: string,
  roots: Roots,
  clock: GitClock,
) {
  const current = () => store.getState().git.comparisonContexts[contextId];
  let previous: GitComparisonContext | undefined;
  let queuedAt: number | undefined;
  let requestedEpoch: number | undefined;
  let pending: (() => void) | undefined;
  const cancelPending = () => {
    pending?.();
    pending = undefined;
  };
  const update = () => {
    const context = current();
    if (context === previous) return;
    previous = context;
    cancelPending();
    if (!context?.active) {
      queuedAt = undefined;
      if (!context) requestedEpoch = undefined;
      return;
    }
    if (!canRead(context) || requestedEpoch === context.invalidationRevision) return;
    const now = clock.now();
    queuedAt ??= now;
    const delay = Math.max(0, Math.min(50, queuedAt + 250 - now));
    const cancel = clock.schedule(() => {
      if (pending !== cancel) return;
      pending = undefined;
      queuedAt = undefined;
      const context = current();
      if (!canRead(context)) return;
      requestedEpoch = context.invalidationRevision;
      void store.dispatch(
        readTaskComparisons({ contextId, roots, refreshTarget: context.refreshTarget }),
      );
    }, delay);
    pending = cancel;
  };
  const unsubscribe = store.subscribe(update);
  update();
  return () => {
    unsubscribe();
    cancelPending();
  };
}

const acquisitions = new WeakMap<ComparisonStore, Map<string, { users: number; stop(): void }>>();

export function observeComparisonAcquisition(
  store: ComparisonStore,
  contextId: string,
  roots: Roots,
  clock: GitClock = gitClock,
) {
  let contexts = acquisitions.get(store);
  if (!contexts) acquisitions.set(store, (contexts = new Map()));
  const acquisition = contexts.get(contextId) ?? {
    users: 0,
    stop: startAcquisition(store, contextId, roots, clock),
  };
  contexts.set(contextId, acquisition);
  acquisition.users += 1;
  return () => {
    acquisition.users -= 1;
    if (acquisition.users > 0) return;
    acquisition.stop();
    contexts.delete(contextId);
  };
}
