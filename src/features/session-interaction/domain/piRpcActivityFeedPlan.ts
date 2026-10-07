import type { PiRpcActivityEntry } from "../../../shared/piActivity";

export interface ActivityFeedRenderPlan {
  latestUserInputIdx: number;
  pairedResultIndexByToolUseIndex: Map<number, number>;
  pairedResultIndexes: Set<number>;
  hiddenStreamingToolIndexes: Set<number>;
  hiddenStatusIndexes: Set<number>;
}

const ACTIONABLE_STATUS_PATTERN =
  /\b(error|errors|failed|failure|failures|exception|denied|refused|abort|aborted|cancelled|canceled|interrupted|disconnected|unavailable|unresponsive|offline|stalled|blocked|needs-operator|guardrail|security|auth|authentication|authorization|prerequisite)\b|manual recovery|ctrl\+c|escape/i;

const QUIET_RUN_RECONCILE_STATUS =
  "pi is quiet; checking rpc state. if it stays unresponsive, use ctrl+c or escape for manual recovery.";

const ROUTINE_EXACT_STATUSES = new Set([
  "connected",
  "idle",
  "pi run started",
  "pi is compacting",
  "pi low-level run ended; awaiting settlement",
  "pi low-level run ended; retrying",
  "turn ended; awaiting pi settlement",
  "pi low-level run ended; awaiting pi settlement",
  "compaction complete; awaiting pi settlement",
  "compaction complete; awaiting settlement",
  "compaction complete; retrying...",
  QUIET_RUN_RECONCILE_STATUS,
]);

const ROUTINE_STATUS_PATTERNS = [
  /^running$/i,
  /^queue updated:/i,
  /^pi progress(?:\b|$)/i,
  /^pi is still active(?:\s+·\s+\d+\s+pending)?$/i,
  /^attempt \d+(?:\/\d+)?$/i,
  /^.*\battempt \d+(?:\/\d+)?(?:\b|$).*$/i,
  /^.*\bdelay \d+ms(?:\b|$).*$/i,
  /^context overflow detected, auto-compacting\.\.\.$/i,
  /^auto-compacting\.\.\.$/i,
  /^compacting(?:\b|$)/i,
];

function shouldRenderStatusActivity(status: string): boolean {
  const trimmed = status.trim();
  if (!trimmed) return false;

  const normalized = trimmed.toLowerCase();
  if (ROUTINE_EXACT_STATUSES.has(normalized)) return false;
  if (ACTIONABLE_STATUS_PATTERN.test(trimmed)) return true;
  if (ROUTINE_STATUS_PATTERNS.some((pattern) => pattern.test(trimmed))) return false;

  return true;
}

function shouldRenderActivityEntry(entry: PiRpcActivityEntry): boolean {
  if (entry.type === "status") return shouldRenderStatusActivity(entry.status);
  if (entry.type === "compact" && entry.originalType === "status") {
    return shouldRenderStatusActivity(entry.detail ?? entry.title);
  }
  return true;
}

export function buildActivityFeedRenderPlan(
  activityLog: PiRpcActivityEntry[],
): ActivityFeedRenderPlan {
  const pairedResultIndexByToolUseIndex = new Map<number, number>();
  const pairedResultIndexes = new Set<number>();
  const pendingToolUseIndexesById = new Map<string, number[]>();
  const hiddenStatusIndexes = new Set<number>();
  let latestUserInputIdx = -1;

  for (let i = 0; i < activityLog.length; i += 1) {
    const entry = activityLog[i];
    if (!shouldRenderActivityEntry(entry)) {
      hiddenStatusIndexes.add(i);
    }
    if (
      entry.type === "user-input" ||
      (entry.type === "compact" && entry.originalType === "user-input")
    ) {
      latestUserInputIdx = i;
      continue;
    }
    if (entry.type === "tool-use") {
      const pending = pendingToolUseIndexesById.get(entry.id) ?? [];
      pending.push(i);
      pendingToolUseIndexesById.set(entry.id, pending);
      continue;
    }
    if (entry.type === "tool-result") {
      const pending = pendingToolUseIndexesById.get(entry.toolUseId);
      const toolUseIndex = pending?.shift();
      if (toolUseIndex !== undefined) {
        pairedResultIndexByToolUseIndex.set(toolUseIndex, i);
        pairedResultIndexes.add(i);
      }
      if (pending && pending.length === 0) {
        pendingToolUseIndexesById.delete(entry.toolUseId);
      }
    }
  }

  const laterResolvedToolIds = new Set<string>();
  const hiddenStreamingToolIndexes = new Set<number>();
  for (let i = activityLog.length - 1; i >= 0; i -= 1) {
    const entry = activityLog[i];
    if (entry.type === "tool-call-streaming") {
      if (laterResolvedToolIds.has(entry.id)) {
        hiddenStreamingToolIndexes.add(i);
      }
      continue;
    }
    if (entry.type === "tool-output-streaming") {
      if (laterResolvedToolIds.has(entry.toolUseId)) {
        hiddenStreamingToolIndexes.add(i);
      }
      continue;
    }
    if (entry.type === "tool-use") {
      laterResolvedToolIds.add(entry.id);
      continue;
    }
    if (entry.type === "tool-result") {
      laterResolvedToolIds.add(entry.toolUseId);
    }
  }

  return {
    latestUserInputIdx,
    pairedResultIndexByToolUseIndex,
    pairedResultIndexes,
    hiddenStreamingToolIndexes,
    hiddenStatusIndexes,
  };
}
