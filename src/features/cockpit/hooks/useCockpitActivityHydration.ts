import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef } from "react";
import { useAppSelector, useAppStore } from "../../../store/hooks";
import { selectLivePiRpcSessionId } from "../../../store/selectors/harnessSelectors";
import { sanitizePiDiagnostic } from "../../../lib/piDiagnostic";
import { piRpcLoadSessionActivity, piRpcHydrateActivityEntry } from "../../../services/piRpc";
import { hydrateCompactActivity } from "../../session-interaction/application/hydrateActivity";
import {
  activityHydrateRefsRestored,
  compactHydrationStarted,
  compactHydrationSucceeded,
  compactHydrationFailed,
  compactHydrationReleased,
} from "../../session-interaction/state/piRpcSlice";
import type { PiRpcActivityEntry } from "../../../shared/piActivity";

import { isHydratableActivityType } from "../../../shared/piRpcActivityLog";

type Compact = Extract<PiRpcActivityEntry, { type: "compact" }>;

/**
 * The selected Debug entry owns at most its input/result originals, never a browsing cache.
 * Selection starts the guarded read automatically; the returned callback is the explicit retry.
 */
export function useCockpitActivityHydration({
  sessionId,
  sessionPath,
  compactIds: selectedCompactIds,
}: {
  sessionId: string | null;
  sessionPath: string | null;
  compactIds: string[];
}) {
  const store = useAppStore();
  // Callers build a fresh array per render; key effects on the IDs' value instead.
  const idsKey = JSON.stringify(selectedCompactIds);
  const compactIds = useMemo(() => JSON.parse(idsKey) as string[], [idsKey]);
  const leases = useRef(
    new Map<string, { sessionId: string; compactId: string; consumerId: string }>(),
  );
  const ownerId = useId();
  const generations = useAppSelector((state) => {
    const session = sessionId ? state.piRpc.sessions[sessionId] : undefined;
    return JSON.stringify([
      session?.activityGeneration,
      session?.connectionGeneration,
      session?.contextGeneration,
    ]);
  });
  const scope = JSON.stringify([sessionId, sessionPath, compactIds, generations]);
  // Only identity-relevant facts: a status change must not re-run the automatic attempt.
  const eligibility = useAppSelector((state) => {
    const log = sessionId ? state.piRpc.sessions[sessionId]?.activityLog : undefined;
    return JSON.stringify(
      compactIds.map((compactId) => {
        const entry = log?.find((item) => item.type === "compact" && item.id === compactId);
        return entry?.type === "compact" ? [Boolean(entry.hydrateRef), entry.originalType] : null;
      }),
    );
  });
  const activeScope = useRef<string | null>(null);
  // Compact IDs already attempted automatically in this scope; failures wait for explicit retry.
  const attempted = useRef(new Set<string>());
  const sequence = useRef(0);
  useLayoutEffect(() => {
    activeScope.current = scope;
    const attemptedIds = attempted.current;
    const owned = leases.current;
    const state = store.getState();
    const session = sessionId ? state.piRpc.sessions[sessionId] : undefined;
    if (
      sessionId &&
      selectLivePiRpcSessionId(state) === sessionId &&
      (session?.activeSessionPath ?? null) === sessionPath
    ) {
      // A selected original already opened by Session is visible here without
      // another Expand button. Claim its existing body/read, never start new IO.
      const selectedIds = JSON.parse(scope)[2] as string[];
      for (const compactId of selectedIds) {
        const entry = session?.activityLog.find(
          (item) => item.type === "compact" && item.id === compactId,
        );
        if (
          entry?.type !== "compact" ||
          (!entry.hydratedEntry && entry.hydrateStatus !== "loading")
        )
          continue;
        const consumerId = `debug:${ownerId}:${++sequence.current}`;
        const lease = { sessionId, compactId, consumerId };
        owned.set(compactId, lease);
        store.dispatch(compactHydrationStarted({ ...lease, requestId: consumerId }));
      }
    }
    return () => {
      activeScope.current = null;
      attemptedIds.clear();
      for (const lease of owned.values()) store.dispatch(compactHydrationReleased(lease));
      owned.clear();
    };
  }, [scope, store, sessionId, sessionPath, ownerId]);

  const hydrate = useCallback(
    (compactId: string): boolean => {
      if (!sessionId || activeScope.current !== scope || !compactIds.includes(compactId))
        return false;
      const state = store.getState();
      const session = state.piRpc.sessions[sessionId];
      if (
        selectLivePiRpcSessionId(state) !== sessionId ||
        !session ||
        (session.activeSessionPath ?? null) !== sessionPath
      )
        return false;
      const compact = session.activityLog.find(
        (entry): entry is Compact => entry.type === "compact" && entry.id === compactId,
      );
      if (!compact || !isHydratableActivityType(compact.originalType)) return false;
      if (!compact.hydrateRef && !sessionPath) return false;
      if (compact.hydrateRef && sessionPath && compact.hydrateRef.sessionPath !== sessionPath)
        return false;
      if (leases.current.has(compactId) && compact.hydrateStatus === "loading") return false;
      const consumerId =
        leases.current.get(compactId)?.consumerId ?? `debug:${ownerId}:${++sequence.current}`;
      const lease = { sessionId, compactId, consumerId };
      leases.current.set(compactId, lease);
      store.dispatch(compactHydrationStarted({ ...lease, requestId: consumerId }));
      // Claim an existing disclosure without duplicating its IO or stealing its request.
      if (compact.hydrateStatus === "loading" || compact.hydratedEntry) return true;
      const connection = session.connectionGeneration;
      const history = session.activityGeneration;
      const context = session.contextGeneration;
      const selection = state.uiPrefs.cockpitAiSelection;
      const isCurrent = () => {
        const current = store.getState();
        const live = current.piRpc.sessions[sessionId];
        const entry = live?.activityLog.find(
          (item) => item.type === "compact" && item.id === compactId,
        );
        return (
          activeScope.current === scope &&
          leases.current.get(compactId) === lease &&
          selectLivePiRpcSessionId(current) === sessionId &&
          current.uiPrefs.cockpitAiSelection === selection &&
          (live?.activeSessionPath ?? null) === sessionPath &&
          live?.connectionGeneration === connection &&
          live?.activityGeneration === history &&
          live?.contextGeneration === context &&
          entry?.type === "compact" &&
          entry.hydrateRequestId === consumerId &&
          entry.hydrateStatus === "loading"
        );
      };
      void hydrateCompactActivity(
        { compactId, activityLog: session.activityLog, sessionPath },
        {
          isCurrent,
          loadHistory: piRpcLoadSessionActivity,
          restoreReferences: (loaded) => {
            if (isCurrent()) store.dispatch(activityHydrateRefsRestored({ sessionId, ...loaded }));
          },
          hydrate: async (ref, originalType) => {
            const result = await piRpcHydrateActivityEntry(ref, originalType);
            if (result.sessionPath !== ref.sessionPath)
              throw new Error("Saved original belongs to a different AI session.");
            return result;
          },
        },
      )
        .then((entry) => {
          if (isCurrent())
            store.dispatch(compactHydrationSucceeded({ ...lease, requestId: consumerId, entry }));
        })
        .catch((error: unknown) => {
          if (isCurrent())
            store.dispatch(
              compactHydrationFailed({
                ...lease,
                requestId: consumerId,
                error: sanitizePiDiagnostic(error instanceof Error ? error.message : String(error)),
              }),
            );
        });
      return true;
    },
    [sessionId, sessionPath, scope, compactIds, ownerId, store],
  );

  useEffect(() => {
    // `eligibility` re-runs this when a selected entry gains a reference or becomes compact.
    void eligibility;
    for (const compactId of compactIds) {
      if (attempted.current.has(compactId)) continue;
      if (hydrate(compactId)) attempted.current.add(compactId);
    }
  }, [hydrate, compactIds, eligibility]);

  return useCallback((compactId: string) => void hydrate(compactId), [hydrate]);
}
