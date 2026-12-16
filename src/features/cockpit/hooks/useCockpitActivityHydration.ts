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
import {
  eligibleDebugHydration,
  findDebugCompact,
  isDebugHydrationCurrent,
} from "../domain/debugHydrationRules";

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
  const eligibility = useAppSelector((state) => {
    const log = sessionId ? state.piRpc.sessions[sessionId]?.activityLog : undefined;
    return JSON.stringify(
      compactIds.map((compactId) => {
        const entry = findDebugCompact(log, compactId);
        return entry ? [Boolean(entry.hydrateRef), entry.originalType] : null;
      }),
    );
  });
  const activeScope = useRef<string | null>(null);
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
      const selectedIds = JSON.parse(scope)[2] as string[];
      for (const compactId of selectedIds) {
        const entry = findDebugCompact(session?.activityLog, compactId);
        if (!entry || (!entry.hydratedEntry && entry.hydrateStatus !== "loading")) continue;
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
      const state = store.getState();
      const owned = leases.current.get(compactId);
      const target = eligibleDebugHydration({
        sessionId,
        liveSessionId: selectLivePiRpcSessionId(state),
        session: sessionId ? state.piRpc.sessions[sessionId] : undefined,
        sessionPath,
        activeScope: activeScope.current,
        scope,
        compactIds,
        compactId,
        hasLease: Boolean(owned),
      });
      if (!target) return false;
      const { session, compact, sessionId: targetId } = target;
      const consumerId = owned?.consumerId ?? `debug:${ownerId}:${++sequence.current}`;
      const lease = { sessionId: targetId, compactId, consumerId };
      leases.current.set(compactId, lease);
      store.dispatch(compactHydrationStarted({ ...lease, requestId: consumerId }));
      if (compact.hydrateStatus === "loading" || compact.hydratedEntry) return true;
      const { connectionGeneration, activityGeneration, contextGeneration } = session;
      const request = {
        scope,
        sessionId: targetId,
        sessionPath,
        selection: state.uiPrefs.cockpitAiSelection,
        connectionGeneration,
        activityGeneration,
        contextGeneration,
        requestId: consumerId,
      };
      const isCurrent = () => {
        const current = store.getState();
        const live = current.piRpc.sessions[targetId];
        return isDebugHydrationCurrent(request, {
          scope: activeScope.current,
          ownsLease: leases.current.get(compactId) === lease,
          sessionId: selectLivePiRpcSessionId(current),
          selection: current.uiPrefs.cockpitAiSelection,
          session: live,
          compact: findDebugCompact(live?.activityLog, compactId),
        });
      };
      void hydrateCompactActivity(
        { compactId, activityLog: session.activityLog, sessionPath },
        {
          isCurrent,
          loadHistory: piRpcLoadSessionActivity,
          restoreReferences: (loaded) => {
            if (isCurrent())
              store.dispatch(activityHydrateRefsRestored({ sessionId: targetId, ...loaded }));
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
    void eligibility;
    for (const compactId of compactIds) {
      if (attempted.current.has(compactId)) continue;
      if (hydrate(compactId)) attempted.current.add(compactId);
    }
  }, [hydrate, compactIds, eligibility]);

  return useCallback((compactId: string) => void hydrate(compactId), [hydrate]);
}
