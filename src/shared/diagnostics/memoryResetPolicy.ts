import type { MemorySnapshot } from "../diagnostics";

const MEMORY_RESET_MAX_AGE_MS = 30_000;
export type MemoryResetTier = "idle" | "busy";
export function memoryResetTier(bytes: number, busy: boolean): MemoryResetTier | null {
  if (!Number.isSafeInteger(bytes) || bytes < 0) return null;
  if (bytes > 3_000_000_000) return "busy";
  return bytes > 2_000_000_000 && !busy ? "idle" : null;
}

type Session = {
  isConnected: boolean;
  isRestoringSession?: boolean;
  isRunning: boolean;
  activeQuestion?: unknown;
  liveResponse?: { phase: string; tools: Record<string, string>; compacting: boolean };
};
/** Includes hidden sessions; a question alone is idle, never a concurrent tool or stream. */
export function effectiveMemoryBusy(sessions: readonly Session[]): boolean {
  return sessions.some((session) => {
    if (!session.isConnected || session.isRestoringSession) return true;
    const live = session.liveResponse;
    if (live?.compacting || Object.values(live?.tools ?? {}).includes("executing")) return true;
    if (!session.isRunning) return false;
    return !(session.activeQuestion && live?.phase === "paused");
  });
}

/** No last-good display fallback: only fresh verified renderer physical footprint. */
export function memoryResetObservation(snapshot: MemorySnapshot, now: number) {
  const kb = snapshot.webContentFootprint.totalKb;
  const measuredAt = snapshot.measuredAtMs;
  const age = snapshot.footprintAgeMs;
  if (
    snapshot.attributionStatus !== "verified" ||
    !snapshot.appIdentity ||
    !snapshot.sampleId ||
    snapshot.primaryFootprintStatus !== "available" ||
    !Number.isSafeInteger(snapshot.webContentCount) ||
    snapshot.webContentCount < 1 ||
    snapshot.webContentFootprint.count !== snapshot.webContentCount ||
    kb === null ||
    !Number.isSafeInteger(kb * 1024) ||
    kb < 0 ||
    measuredAt === null ||
    !Number.isSafeInteger(measuredAt) ||
    measuredAt < 0 ||
    measuredAt > now ||
    now - measuredAt > MEMORY_RESET_MAX_AGE_MS ||
    age === null ||
    !Number.isFinite(age) ||
    age < 0 ||
    age > MEMORY_RESET_MAX_AGE_MS
  )
    return null;
  return {
    bytes: kb * 1024,
    measuredAt,
    sampleId: snapshot.sampleId,
    appIdentity: snapshot.appIdentity,
  };
}
