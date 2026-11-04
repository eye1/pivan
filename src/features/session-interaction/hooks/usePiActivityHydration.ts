import { useCallback, useId, useRef } from "react";
import { useAppDispatch, useAppStore } from "../../../store/hooks";
import type { PiRpcActivityEntry } from "../../../shared/piActivity";
import { piRpcLoadSessionActivity, piRpcHydrateActivityEntry } from "../../../services/piRpc";
import { workspaceErrorSet } from "../../../store/slices/uiPrefsSlice";
import { formatError } from "../../../lib/format";
import { hydrateCompactActivity } from "../application/hydrateActivity";
import {
  activityHydrateRefsRestored,
  compactHydrationStarted,
  compactHydrationSucceeded,
  compactHydrationFailed,
  compactHydrationReleased,
} from "../state/piRpcSlice";

/** Session disclosures share the Redux original owner with Debug; no local body cache. */
export function usePiActivityHydration(
  sessionId: string | null,
  activityLog: PiRpcActivityEntry[],
  durableSessionPath: string | null,
) {
  const dispatch = useAppDispatch();
  const store = useAppStore();
  const sequence = useRef(0);
  const ownerId = useId();
  const canHydrateCompactEntry = useCallback(
    (entry: Extract<PiRpcActivityEntry, { type: "compact" }>) =>
      Boolean(entry.hydrateRef || durableSessionPath),
    [durableSessionPath],
  );
  const handleHydrateCompactEntry = useCallback(
    (compactId: string) => {
      if (!sessionId) return;
      const compactEntry = activityLog.find(
        (entry) => entry.type === "compact" && entry.id === compactId,
      );
      if (compactEntry?.type !== "compact") return;
      const requestId = `session:${ownerId}:${++sequence.current}`;
      dispatch(compactHydrationStarted({ sessionId, compactId, requestId }));
      if (compactEntry.hydrateStatus === "loading" || compactEntry.hydratedEntry) return;
      const started = store.getState().piRpc.sessions[sessionId];
      const isCurrent = () => {
        const current = store.getState().piRpc.sessions[sessionId];
        const entry = current?.activityLog.find(
          (item) => item.type === "compact" && item.id === compactId,
        );
        return (
          current?.activityGeneration === started?.activityGeneration &&
          current?.connectionGeneration === started?.connectionGeneration &&
          current?.contextGeneration === started?.contextGeneration &&
          entry?.type === "compact" &&
          entry.hydrateStatus === "loading" &&
          entry.hydrateRequestId === requestId
        );
      };
      void hydrateCompactActivity(
        { compactId, activityLog, sessionPath: durableSessionPath },
        {
          isCurrent,
          loadHistory: piRpcLoadSessionActivity,
          restoreReferences: (history) => {
            if (isCurrent()) dispatch(activityHydrateRefsRestored({ sessionId, ...history }));
          },
          hydrate: piRpcHydrateActivityEntry,
        },
      )
        .then((entry) => {
          if (!isCurrent()) return;
          dispatch(compactHydrationSucceeded({ sessionId, compactId, requestId, entry }));
          dispatch(workspaceErrorSet(null));
        })
        .catch((error: unknown) => {
          if (isCurrent())
            dispatch(
              compactHydrationFailed({
                sessionId,
                compactId,
                requestId,
                error: formatError(error, "hydrate Pi activity entry"),
              }),
            );
        });
    },
    [activityLog, dispatch, durableSessionPath, store, sessionId, ownerId],
  );
  const handleReleaseCompactEntry = useCallback(
    (compactId: string) => {
      if (sessionId) dispatch(compactHydrationReleased({ sessionId, compactId }));
    },
    [dispatch, sessionId],
  );
  return { canHydrateCompactEntry, handleHydrateCompactEntry, handleReleaseCompactEntry };
}
