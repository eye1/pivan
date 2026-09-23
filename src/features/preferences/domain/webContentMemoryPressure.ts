import type { MemorySnapshot } from "../../../shared/diagnostics";
import { selectMemoryDisplay } from "../../../shared/diagnostics/memoryDisplay";
import type { OpenTab } from "../../../shared/editorTabs";

type SessionLike = {
  isConnected?: boolean;
  isRunning?: boolean;
  activeQuestion?: unknown;
};

type WebContentMemoryPressureLevel = "normal" | "elevated" | "high" | "critical";

export type WebContentMemoryPressure = {
  level: WebContentMemoryPressureLevel;
  webContentFootprintKb: number | null;
  largestWebContentPid: number | null;
  safeToRestart: boolean;
  blockers: string[];
  stalePiChildCleanupCandidateCount: number;
  reason: string;
};

const WEB_CONTENT_MEMORY_PRESSURE_THRESHOLDS_KB = {
  elevated: 1_048_576,
  high: 2_097_152,
  critical: 5_242_880,
};

function classifyFootprint(footprintKb: number | null): WebContentMemoryPressureLevel {
  if (footprintKb === null) return "normal";
  if (footprintKb >= WEB_CONTENT_MEMORY_PRESSURE_THRESHOLDS_KB.critical) return "critical";
  if (footprintKb >= WEB_CONTENT_MEMORY_PRESSURE_THRESHOLDS_KB.high) return "high";
  if (footprintKb >= WEB_CONTENT_MEMORY_PRESSURE_THRESHOLDS_KB.elevated) return "elevated";
  return "normal";
}

function activeSessionCount(piRpcSessions: Record<string, SessionLike>) {
  return Object.values(piRpcSessions).filter(
    (session) => session.isConnected || session.isRunning || session.activeQuestion,
  ).length;
}

function dirtyTabs(openTabs: OpenTab[]) {
  return openTabs.filter((tab) => !tab.isReadOnly && tab.isDirty);
}

function largestWebContentPid(snapshot: MemorySnapshot) {
  if (!selectMemoryDisplay(snapshot)) return null;
  const largest = snapshot.processes.webContent
    .filter(
      (process) =>
        process.footprintKb != null &&
        Number.isFinite(process.footprintKb) &&
        process.footprintKb >= 0,
    )
    .sort((left, right) => (right.footprintKb ?? 0) - (left.footprintKb ?? 0))[0];
  return largest?.pid ?? null;
}

export function classifyWebContentMemoryPressure(input: {
  snapshot: MemorySnapshot;
  piRpcSessions: Record<string, SessionLike>;
  registeredCockpitSessionIds: number[];
  openTabs: OpenTab[];
}): WebContentMemoryPressure {
  const webContentFootprintKb = selectMemoryDisplay(input.snapshot)
    ? input.snapshot.webContentFootprint.totalKb
    : null;
  const level = classifyFootprint(webContentFootprintKb);
  const blockers: string[] = [];
  const activeSessions = activeSessionCount(input.piRpcSessions);
  const dirty = dirtyTabs(input.openTabs);

  if (activeSessions > 0) {
    blockers.push(`${activeSessions} active AI session${activeSessions === 1 ? "" : "s"}`);
  }
  if (input.registeredCockpitSessionIds.length > 0) {
    blockers.push(
      `${input.registeredCockpitSessionIds.length} displayed Pi tab${
        input.registeredCockpitSessionIds.length === 1 ? "" : "s"
      }`,
    );
  }
  const canAttemptStalePiChildCleanup =
    activeSessions === 0 &&
    input.registeredCockpitSessionIds.length === 0 &&
    dirty.length === 0 &&
    input.snapshot.directPiChildren.count > 0;

  if (input.snapshot.directPiChildren.count > 0) {
    blockers.push(
      canAttemptStalePiChildCleanup
        ? `${input.snapshot.directPiChildren.count} stale or orphaned app-owned Pi child process${
            input.snapshot.directPiChildren.count === 1 ? "" : "es"
          } awaiting cleanup`
        : `${input.snapshot.directPiChildren.count} live Pi child process${
            input.snapshot.directPiChildren.count === 1 ? "" : "es"
          }`,
    );
  }
  if (dirty.length > 0) {
    blockers.push(`${dirty.length} dirty editor tab${dirty.length === 1 ? "" : "s"}`);
  }

  const safeToRestart = blockers.length === 0;
  const footprintLabel =
    webContentFootprintKb === null
      ? "unknown WebContent physical footprint"
      : `${Math.round(webContentFootprintKb / 1024)} MB WebContent physical footprint`;
  const reason = safeToRestart
    ? `Safe to restart Pivan to reclaim ${footprintLabel}; no sessions, dirty tabs, or live Pi children are active.`
    : `Cannot safely reclaim ${footprintLabel} yet: ${blockers.join(", ")}.`;

  return {
    level,
    webContentFootprintKb,
    largestWebContentPid: largestWebContentPid(input.snapshot),
    safeToRestart,
    blockers,
    stalePiChildCleanupCandidateCount: canAttemptStalePiChildCleanup
      ? input.snapshot.directPiChildren.count
      : 0,
    reason,
  };
}
