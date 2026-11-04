import { useCallback, useId, useLayoutEffect, useRef } from "react";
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

/** One selected disclosure owns at most its input/result originals, never a browsing cache. */
export function useCockpitActivityHydration({
  sessionId,
  sessionPath,
  compactIds,
}: {
  sessionId: string | null;
  sessionPath: string | null;
  compactIds: string[];
}) {
  const store = useAppStore();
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
  const activeScope = useRef<string | null>(null);
  const sequence = useRef(0);
  useLayoutEffect(() => {
    activeScope.current = scope;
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
      for (const lease of owned.values()) store.dispatch(compactHydrationReleased(lease));
      owned.clear();
    };
  }, [scope, store, sessionId, sessionPath, ownerId]);

  return useCallback(
    (compactId: string) => {
      if (!sessionId || activeScope.current !== scope || !compactIds.includes(compactId)) return;
      const state = store.getState();
      const session = state.piRpc.sessions[sessionId];
      if (
        selectLivePiRpcSessionId(state) !== sessionId ||
        !session ||
        (session.activeSessionPath ?? null) !== sessionPath
      )
        return;
      const compact = session.activityLog.find(
        (entry): entry is Compact => entry.type === "compact" && entry.id === compactId,
      );
      if (!compact || !isHydratableActivityType(compact.originalType)) return;
      if (!compact.hydrateRef && !sessionPath) return;
      if (compact.hydrateRef && sessionPath && compact.hydrateRef.sessionPath !== sessionPath)
        return;
      if (leases.current.has(compactId) && compact.hydrateStatus === "loading") return;
      const consumerId =
        leases.current.get(compactId)?.consumerId ?? `debug:${ownerId}:${++sequence.current}`;
      const lease = { sessionId, compactId, consumerId };
      leases.current.set(compactId, lease);
      store.dispatch(compactHydrationStarted({ ...lease, requestId: consumerId }));
      // Claim an existing disclosure without duplicating its IO or stealing its request.
      if (compact.hydrateStatus === "loading" || compact.hydratedEntry) return;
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
    },
    [sessionId, sessionPath, scope, compactIds, ownerId, store],
  );
}
