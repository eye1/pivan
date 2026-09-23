import { useEffect, useRef, useState } from "react";
import { useStore } from "react-redux";
import type { RootState } from "../store/store";
import { selectOpenTabs } from "../features/editor/state/tabsSelectors";
import {
  cleanupStalePiRpcChildren,
  getMemorySnapshot,
  restartAppForMemoryReclaim,
} from "../services/workspace";
import {
  classifyWebContentMemoryPressure,
  type WebContentMemoryPressure,
} from "../lib/webContentMemoryPressure";

type MemoryReclaimStatus = "idle" | "confirming" | "checking" | "blocked" | "restarting" | "failed";

type WebContentMemoryReclaim = {
  status: MemoryReclaimStatus;
  error: string | null;
  pressure: WebContentMemoryPressure | null;
  stalePiCleanupSummary: string | null;
  requestConfirmation: () => void;
  cancel: () => void;
  confirm: () => Promise<void>;
};

export function useWebContentMemoryReclaim(ready: boolean): WebContentMemoryReclaim {
  const [status, setStatus] = useState<MemoryReclaimStatus>("idle");
  const [error, setError] = useState<string | null>(null);
  const [pressure, setPressure] = useState<WebContentMemoryPressure | null>(null);
  const [stalePiCleanupSummary, setStalePiCleanupSummary] = useState<string | null>(null);
  const store = useStore<RootState>();
  const reclaimAttempt = useRef(0);
  const reclaimInFlight = useRef(false);

  useEffect(
    () => () => {
      reclaimAttempt.current += 1;
    },
    [],
  );

  function requestConfirmation() {
    setStatus("confirming");
  }

  function cancel() {
    reclaimAttempt.current += 1;
    reclaimInFlight.current = false;
    setStatus("idle");
  }

  function currentPressure(snapshot: Awaited<ReturnType<typeof getMemorySnapshot>>) {
    const state = store.getState();
    return classifyWebContentMemoryPressure({
      snapshot,
      piRpcSessions: state.piRpc.sessions,
      registeredCockpitSessionIds: state.harness.piRpcSessionIds,
      openTabs: selectOpenTabs(state),
    });
  }

  async function confirm() {
    if (status !== "confirming" || reclaimInFlight.current) return;
    if (!ready) {
      setStatus("failed");
      return;
    }
    reclaimInFlight.current = true;
    const attempt = ++reclaimAttempt.current;
    setStatus("checking");
    setError(null);
    setStalePiCleanupSummary(null);
    try {
      let snapshot = await getMemorySnapshot();
      if (attempt !== reclaimAttempt.current) return;
      let pressure = currentPressure(snapshot);
      if (!pressure.safeToRestart && pressure.stalePiChildCleanupCandidateCount > 0) {
        const cleanup = await cleanupStalePiRpcChildren(
          snapshot.processes.directPiChildren.map((summary) => summary.pid),
        );
        if (attempt !== reclaimAttempt.current) return;
        snapshot = await getMemorySnapshot();
        if (attempt !== reclaimAttempt.current) return;
        pressure = currentPressure(snapshot);
        setStalePiCleanupSummary(
          `Stale Pi child cleanup signaled ${cleanup.signaledCount}; ${cleanup.remainingCount} still present after resnapshot.`,
        );
      }
      setPressure(pressure);
      if (!pressure.safeToRestart) {
        setStatus("blocked");
        return;
      }
      setStatus("restarting");
      await restartAppForMemoryReclaim();
    } catch (error) {
      if (attempt !== reclaimAttempt.current) return;
      setError(error instanceof Error ? error.message : String(error));
      setStatus("failed");
    } finally {
      if (attempt === reclaimAttempt.current) reclaimInFlight.current = false;
    }
  }

  return { status, error, pressure, stalePiCleanupSummary, requestConfirmation, cancel, confirm };
}
