type PiSessionRuntimeStatus =
  "disconnected" | "connecting" | "connected" | "idle" | "running" | "error";

export interface PiSessionUsage {
  input: number;
  cacheRead: number;
  cacheWrite: number;
}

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

export function normalizeSessionCompactionCount(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

export function normalizeSessionUserMessageCount(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

export type PiConnectionRecoveryPhase = "waiting" | "resuming";

export const CONNECTION_RECOVERY_LABELS: Record<PiConnectionRecoveryPhase, string> = {
  waiting: "Connection lost · waiting for network",
  resuming: "Resuming…",
};

export interface PiSessionStatusSnapshot {
  status: PiSessionRuntimeStatus;
  waitingForModel?: boolean;
  connectionRecovery?: PiConnectionRecoveryPhase;
  currentModel: string | null;
  contextWindow?: number | null;
  currentThinkingLevel: string | null;
  contextPct: number | null;
  turnCount: number;
  sessionCost: number | null;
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

export function normalizeContextPct(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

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

export function deriveSessionRangeElapsed(
  range: import("./piActivity").PiSessionActivityRange | null | undefined,
): PiSessionElapsed | null {
  if (!validActivityRange(range) || range.activityCount < 2) return null;
  const ms = range.endMs! - range.startMs!;
  return { ms, label: formatSessionElapsedMs(ms) };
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
