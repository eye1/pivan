import type { RootState } from "../store/store";
import type { RecoveryLease } from "../services/frontendRecovery";
import { admitMemoryReset } from "../services/frontendRecovery";
import { getPiRpcPendingResponseWaitCount } from "../services/piRpc";
import type { MemorySnapshot } from "../shared/diagnostics";
import {
  effectiveMemoryBusy,
  memoryResetObservation,
  memoryResetTier,
} from "../shared/diagnostics/memoryResetPolicy";
import { subscribeMemorySamples } from "../lib/memorySamples";
import {
  frontendResetDomSafe,
  frontendResetOwnersSafe,
  frontendResetSafetyVersion,
} from "../lib/frontendResetSafety";

type Recovery = {
  resetScope: () => RecoveryLease | null;
  resetStartedAt: () => number;
  flushForReset: (scope: RecoveryLease) => Promise<void>;
};
type Ports = {
  admit: typeof admitMemoryReset;
  replace: () => void;
  safe: () => boolean;
  now: () => number;
  diagnostic: (reason: string) => void;
};
const defaults: Ports = {
  admit: admitMemoryReset,
  replace: () => window.location.reload(),
  safe: () => frontendResetOwnersSafe() && frontendResetDomSafe(),
  now: Date.now,
  diagnostic: (reason) => console.warn(`[memory-reset] ${reason}`),
};

async function resetDeadline<T>(operation: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("Memory reset acknowledgement timed out")),
          5_000,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** One app-owned serialized decision lifetime. Native admission survives replacement. */
export function startMemoryReset(
  store: { getState: () => RootState },
  recovery: Recovery,
  overrides: Partial<Ports> = {},
) {
  const ports = { ...defaults, ...overrides };
  let inFlight = false;
  let disposed = false;
  let lastTime = -1;
  let lastSample: string | null = null;
  let identity: string | null = null;
  // Any operator input during awaited work invalidates the attempt, even if cleared.
  let inputGeneration = 0;
  const inputChanged = () => {
    inputGeneration += 1;
  };
  for (const event of ["input", "change", "paste", "pointerdown", "keydown"])
    document.addEventListener(event, inputChanged, true);
  const observe = async (snapshot: MemorySnapshot) => {
    if (disposed || inFlight) return;
    const currentScope = recovery.resetScope();
    if (!currentScope) return;
    const observation = memoryResetObservation(snapshot, ports.now());
    if (
      !observation ||
      observation.measuredAt < recovery.resetStartedAt() ||
      observation.measuredAt <= lastTime ||
      observation.sampleId === lastSample
    )
      return;
    if (identity && identity !== observation.appIdentity) {
      ports.diagnostic("native identity changed");
      return;
    }
    identity = observation.appIdentity;
    lastTime = observation.measuredAt;
    lastSample = observation.sampleId;
    const state = store.getState();
    const root = state.workspace.summary?.root;
    const safe = () =>
      !disposed &&
      recovery.resetScope() === currentScope &&
      store.getState().workspace.summary?.root === root &&
      getPiRpcPendingResponseWaitCount() === 0 &&
      Object.values(store.getState().piRpc.sessions).every(
        (session) => session.isConnected && !session.isRestoringSession,
      ) &&
      !Object.values(store.getState().tabs.byId).some((tab) => "isDirty" in tab && tab.isDirty) &&
      ports.safe();
    const tier = () =>
      memoryResetTier(
        observation.bytes,
        effectiveMemoryBusy(Object.values(store.getState().piRpc.sessions)),
      );
    const below = observation.bytes <= 2_000_000_000;
    if (!below && (!tier() || !safe())) return;
    inFlight = true;
    const input = inputGeneration;
    const safety = frontendResetSafetyVersion();
    try {
      // Every attempt, including failed flush/reload, is latched before any effect.
      const admitted = await resetDeadline(
        ports.admit(currentScope, observation.sampleId, observation.measuredAt, below),
      );
      if (below || !admitted) return;
      if (!safe() || input !== inputGeneration || safety !== frontendResetSafetyVersion()) return;
      await resetDeadline(recovery.flushForReset(currentScope));
      if (
        !memoryResetObservation(snapshot, ports.now()) ||
        !tier() ||
        !safe() ||
        input !== inputGeneration ||
        safety !== frontendResetSafetyVersion()
      )
        return;
      ports.diagnostic(
        `replacing frontend tier=${tier()} sample=${observation.sampleId} document=${currentScope.document}`,
      );
      // No await between the final live-owner check and document replacement.
      ports.replace();
    } catch {
      ports.diagnostic("attempt failed; native work unchanged; automatic retry suppressed");
    } finally {
      inFlight = false;
    }
  };
  const unsubscribe = subscribeMemorySamples((snapshot) => {
    void observe(snapshot);
  });
  return Object.assign(
    () => {
      disposed = true;
      unsubscribe();
      for (const event of ["input", "change", "paste", "pointerdown", "keydown"])
        document.removeEventListener(event, inputChanged, true);
    },
    { observe },
  );
}
