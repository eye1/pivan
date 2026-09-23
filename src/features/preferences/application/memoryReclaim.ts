import type { MemorySnapshot, StalePiChildCleanupResult } from "../../../shared/diagnostics";
import {
  classifyWebContentMemoryPressure,
  type WebContentMemoryPressure,
} from "../domain/webContentMemoryPressure";

type MemoryReclaimStatus = "idle" | "confirming" | "checking" | "blocked" | "restarting" | "failed";
export type MemoryReclaimFacts = {
  status: MemoryReclaimStatus;
  error: string | null;
  pressure: WebContentMemoryPressure | null;
  stalePiCleanupSummary: string | null;
};

type SafetyState = Omit<Parameters<typeof classifyWebContentMemoryPressure>[0], "snapshot">;
type MemoryReclaimCapabilities = {
  snapshot: () => Promise<MemorySnapshot>;
  safetyState: () => SafetyState;
  cleanup: (pids: number[]) => Promise<StalePiChildCleanupResult>;
  restart: () => Promise<void>;
  publish: (facts: Partial<MemoryReclaimFacts>) => void;
};

// Owns attempt lifetime only; visible state remains with the mounted adapter.
export function createMemoryReclaim(capabilities: MemoryReclaimCapabilities) {
  let attempt = 0;
  let inFlight = false;
  const pressureFor = (snapshot: MemorySnapshot) =>
    classifyWebContentMemoryPressure({ snapshot, ...capabilities.safetyState() });
  return {
    dispose() {
      attempt += 1;
    },
    cancel() {
      attempt += 1;
      inFlight = false;
      capabilities.publish({ status: "idle" });
    },
    async confirm(confirming: boolean, ready: boolean) {
      if (!confirming || inFlight) return;
      if (!ready) {
        capabilities.publish({ status: "failed" });
        return;
      }
      inFlight = true;
      const current = ++attempt;
      capabilities.publish({ status: "checking", error: null, stalePiCleanupSummary: null });
      try {
        let snapshot = await capabilities.snapshot();
        if (current !== attempt) return;
        let pressure = pressureFor(snapshot);
        if (!pressure.safeToRestart && pressure.stalePiChildCleanupCandidateCount > 0) {
          const cleanup = await capabilities.cleanup(
            snapshot.processes.directPiChildren.map((summary) => summary.pid),
          );
          if (current !== attempt) return;
          snapshot = await capabilities.snapshot();
          if (current !== attempt) return;
          pressure = pressureFor(snapshot);
          capabilities.publish({
            stalePiCleanupSummary: `Stale Pi child cleanup signaled ${cleanup.signaledCount}; ${cleanup.remainingCount} still present after resnapshot.`,
          });
        }
        capabilities.publish({ pressure });
        if (!pressure.safeToRestart) {
          capabilities.publish({ status: "blocked" });
          return;
        }
        capabilities.publish({ status: "restarting" });
        await capabilities.restart();
      } catch (error) {
        if (current !== attempt) return;
        capabilities.publish({
          error: error instanceof Error ? error.message : String(error),
          status: "failed",
        });
      } finally {
        if (current === attempt) inFlight = false;
      }
    },
  };
}
