import type { PiRpcActivityEntry } from "./piActivity";

type PiSessionRuntimeStatus =
  "disconnected" | "connecting" | "connected" | "idle" | "running" | "error";

export interface PiSessionUsage {
  input: number;
  cacheRead: number;
  cacheWrite: number;
}

/** Pi's aggregate recorded input usage; missing/invalid components are not zero. */
export function normalizeSessionUsage(value: unknown): PiSessionUsage | null {
  if (typeof value !== "object" || value === null) return null;
  const { input, cacheRead, cacheWrite } = value as Record<string, unknown>;
  const valid = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0;
  if (!valid(input) || !valid(cacheRead) || !valid(cacheWrite)) return null;
  if (!Number.isFinite(input + cacheRead + cacheWrite)) return null;
  return { input, cacheRead, cacheWrite };
}

export function deriveCacheHitRate(value: unknown): number | null {
  const usage = normalizeSessionUsage(value);
  if (!usage) return null;
  const denominator = usage.input + usage.cacheRead + usage.cacheWrite;
  return denominator > 0 ? (usage.cacheRead / denominator) * 100 : null;
}

/** Saved structural total; absence is unavailable, not a known zero. */
export function normalizeSessionCompactionCount(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

/** Raw whole-saved-file user-message total, before the presentation's one subtraction. */
export function normalizeSessionUserMessageCount(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

export interface PiSessionStatusSnapshot {
  status: PiSessionRuntimeStatus;
  /** Absent for legacy/history-only snapshots; never inferred from silence. */
  waitingForModel?: boolean;
  currentModel: string | null;
  /** Authoritative current-model token capacity; absent in legacy/history snapshots. */
  contextWindow?: number | null;
  currentThinkingLevel: string | null;
  /** Null only when successful compaction explicitly invalidated the measurement. */
  contextPct: number | null;
  turnCount: number;
  sessionCost: number | null;
  /** Authoritative aggregate usage from the selected Pi session, not display activity. */
  sessionUsage?: PiSessionUsage | null;
  sessionCompactionCount?: number | null;
  sessionUserMessageCount?: number | null;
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
  sessionUsage: null,
  sessionCompactionCount: null,
  sessionUserMessageCount: null,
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

/** An unavailable reading is not zero; valid values retain the existing render clamp. */
export function normalizeContextPct(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

/** Clamp context % to [0, 100]; non-finite values render as 0 (General-tab semantics). */
export function clampContextPct(contextPct: number): number {
  if (!Number.isFinite(contextPct)) return 0;
  return Math.max(0, Math.min(contextPct, 100));
}

export function validActivityRange(
  value: import("./piActivity").PiSessionActivityRange | null | undefined,
): value is import("./piActivity").PiSessionActivityRange {
  const safe = (n: unknown): n is number =>
    typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
  return Boolean(
    value &&
    value.complete === true &&
    (value.sessionId === null ||
      (typeof value.sessionId === "string" && value.sessionId.length > 0)) &&
    (value.stopMessageId === null || typeof value.stopMessageId === "string") &&
    safe(value.activityCount) &&
    value.activityCount > 0 &&
    safe(value.startMs) &&
    safe(value.endMs) &&
    value.endMs >= value.startMs,
  );
}

/** Session-wide projection used by both surfaces; missing metadata is not a tail fallback. */
export function deriveSessionRangeElapsed(
  range: import("./piActivity").PiSessionActivityRange | null | undefined,
): PiSessionElapsed | null {
  if (!validActivityRange(range) || range.activityCount < 2) return null;
  const ms = range.endMs! - range.startMs!;
  return { ms, label: formatSessionElapsedMs(ms) };
}

/** Retained-window helper for diagnostics only, never labeled session-wide. */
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
