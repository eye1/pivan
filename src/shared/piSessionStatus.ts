import type { PiRpcActivityEntry } from "./piActivity";

type PiSessionRuntimeStatus =
  | "disconnected"
  | "connecting"
  | "connected"
  | "idle"
  | "running"
  | "error";

export interface PiSessionStatusSnapshot {
  status: PiSessionRuntimeStatus;
  /** Absent for legacy/history-only snapshots; never inferred from silence. */
  waitingForModel?: boolean;
  currentModel: string | null;
  /** Authoritative current-model token capacity; absent in legacy/history snapshots. */
  contextWindow?: number | null;
  currentThinkingLevel: string | null;
  contextPct: number;
  turnCount: number;
  sessionCost: number;
}

export const MODEL_WAIT_LABEL = "Waiting for model…";

export interface PiSessionElapsed {
  label: string;
  ms: number;
}

export const EMPTY_PI_SESSION_STATUS_SNAPSHOT: PiSessionStatusSnapshot = {
  status: "disconnected",
  currentModel: null,
  contextWindow: null,
  currentThinkingLevel: null,
  contextPct: 0,
  turnCount: 0,
  sessionCost: 0,
};

/** Validate untrusted model metadata without coercing strings or guessing from usage. */
export function normalizeContextWindow(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && Number.isInteger(value) && value > 0
    ? value
    : null;
}

export function formatContextWindow(value: unknown): string | null {
  const tokens = normalizeContextWindow(value);
  if (tokens === null) return null;
  if (tokens >= 1_000_000) return `${Math.round(tokens / 1_000_000)}M`;
  if (tokens >= 1_000) return `${Math.round(tokens / 1_000)}K`;
  return String(tokens);
}

/** Clamp context % to [0, 100]; non-finite values render as 0 (General-tab semantics). */
export function clampContextPct(contextPct: number): number {
  if (!Number.isFinite(contextPct)) return 0;
  return Math.max(0, Math.min(contextPct, 100));
}

function isReliableTimestamp(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export function formatSessionElapsedMs(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000);
  const seconds = totalSeconds % 60;
  const totalMinutes = Math.floor(totalSeconds / 60);
  const minutes = totalMinutes % 60;
  const hours = Math.floor(totalMinutes / 60);

  if (hours > 0) {
    return `${hours}h ${minutes.toString().padStart(2, "0")}m`;
  }
  if (minutes > 0) {
    return `${minutes}m ${seconds.toString().padStart(2, "0")}s`;
  }
  return `${seconds}s`;
}

export function deriveSessionElapsed(activityLog: PiRpcActivityEntry[]): PiSessionElapsed | null {
  const timestamps = activityLog.map((entry) => entry.ts).filter(isReliableTimestamp);
  if (timestamps.length < 2) return null;

  const first = timestamps[0];
  const last = timestamps[timestamps.length - 1];
  const ms = last - first;
  if (!Number.isFinite(ms) || ms < 0) return null;

  return {
    ms,
    label: formatSessionElapsedMs(ms),
  };
}
