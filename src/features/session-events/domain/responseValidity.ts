import { normalizeContextPct } from "../../../shared/piSessionStatus";
import type { PiRpcResponsePayload } from "../../../types/piRpc";

export type UsageIdentity = { id: string | null; path: string | null };
export type ContextUsageReads = { after: number | null; latest: number; latestState: number };

export function usageIdentity(data: unknown): UsageIdentity {
  const fields = typeof data === "object" && data !== null ? (data as Record<string, unknown>) : {};
  const literal = (value: unknown) => (typeof value === "string" && value.trim() ? value : null);
  return { id: literal(fields.sessionId), path: literal(fields.sessionFile) };
}

export function isForeignUsageIdentity(
  received: UsageIdentity,
  expected?: UsageIdentity | null,
): boolean {
  return Boolean(
    expected &&
    ((received.id && expected.id && received.id !== expected.id) ||
      (received.path && expected.path && received.path !== expected.path)),
  );
}

export function matchesUsageIdentity(received: UsageIdentity, expected: UsageIdentity): boolean {
  return (
    Boolean(expected.id || expected.path) &&
    (!expected.id || received.id === expected.id) &&
    (!expected.path || received.path === expected.path)
  );
}

export function contextPercentFromState(data: unknown): number | null {
  if (typeof data !== "object" || data === null) return null;
  const { tokensUsed, contextWindow } = data as Record<string, unknown>;
  const used = normalizeContextPct(tokensUsed);
  return used !== null &&
    typeof contextWindow === "number" &&
    Number.isFinite(contextWindow) &&
    contextWindow > 0
    ? normalizeContextPct(Math.round((used / contextWindow) * 100))
    : null;
}

export function contextReadSequence(responseId: unknown): number | null {
  const match = typeof responseId === "string" ? /^context-usage-(\d+)$/.exec(responseId) : null;
  const sequence = match ? Number(match[1]) : null;
  return Number.isSafeInteger(sequence) ? sequence : null;
}

export function contextReadFreshness(
  payload: PiRpcResponsePayload,
  reads?: ContextUsageReads,
  expected?: UsageIdentity | null,
): { sample: boolean; identity: boolean; latest?: number; latestState?: number } {
  const { command, responseId } = payload;
  if ((command !== "get_state" && command !== "get_session_stats") || reads?.after == null)
    return { sample: true, identity: true };
  const sequence = contextReadSequence(responseId);
  if (
    sequence === null ||
    sequence <= reads.after ||
    (command === "get_state" && sequence <= reads.latestState) ||
    (command === "get_session_stats" &&
      isForeignUsageIdentity(usageIdentity(payload.data), expected))
  )
    return { sample: false, identity: false };
  const sample = sequence > reads.latest;
  const data = payload.data as { contextUsage?: { percent?: unknown } } | null;
  const percent =
    command === "get_session_stats"
      ? normalizeContextPct(data?.contextUsage?.percent)
      : contextPercentFromState(payload.data);
  return {
    sample,
    identity: true,
    latestState: command === "get_state" ? sequence : undefined,
    latest: sample && payload.success !== false && percent !== null ? sequence : undefined,
  };
}

export function livenessSnapshot(data: unknown): "active" | "inactive" | "unknown" {
  if (!data || typeof data !== "object" || Array.isArray(data)) return "unknown";
  const snapshot = data as Record<string, unknown>;
  if (
    typeof snapshot.isStreaming !== "boolean" ||
    typeof snapshot.isCompacting !== "boolean" ||
    typeof snapshot.pendingMessageCount !== "number" ||
    !Number.isSafeInteger(snapshot.pendingMessageCount) ||
    snapshot.pendingMessageCount < 0
  )
    return "unknown";
  return snapshot.isStreaming || snapshot.isCompacting || snapshot.pendingMessageCount > 0
    ? "active"
    : "inactive";
}
