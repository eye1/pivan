import type { PiRpcActivityEntry } from "../../../shared/piActivity";
import { isReadEquivalentTool } from "../../../shared/pi";
import { parsePivanQuestionnaireMessageParts } from "./questionnaire";

export interface ActivityFeedRenderPlan {
  latestUserInputIdx: number;
  pairedResultIndexByToolUseIndex: Map<number, number>;
  pairedResultIndexes: Set<number>;
  hiddenStreamingToolIndexes: Set<number>;
  hiddenStatusIndexes: Set<number>;
}

const COMPLETED_ASSISTANT_WINDOW = 10;
const RECENT_VISIBLE_NON_USER_WINDOW = 40;

export type QuestionnaireMessageParts = NonNullable<
  ReturnType<typeof parsePivanQuestionnaireMessageParts>
>;

export function buildActivityFeedExpansionPlan(
  activityLog: PiRpcActivityEntry[],
  renderPlan: ActivityFeedRenderPlan,
  isRunning: boolean,
  hideThinking = false,
) {
  const visibleNonUserIndexes: number[] = [];
  const streamingIndexes = new Set<number>();
  const completedAssistantIndexes: number[] = [];
  const protocolPartsByIndex = new Map<number, QuestionnaireMessageParts>();
  const toolUseIndexByResultIndex = new Map(
    Array.from(renderPlan.pairedResultIndexByToolUseIndex, ([use, result]) => [result, use]),
  );
  const currentTurnStart = Math.max(0, renderPlan.latestUserInputIdx);
  let completedActivityIndex = -1;

  for (let i = 0; i < activityLog.length; i++) {
    const entry = activityLog[i];
    const isStreaming =
      isRunning &&
      i >= currentTurnStart &&
      (entry.type === "text" || (entry.type === "thinking" && !entry.complete));
    if (isStreaming) streamingIndexes.add(i);

    if (entry.type === "tool-result") {
      const useIndex = toolUseIndexByResultIndex.get(i);
      const use = useIndex === undefined ? undefined : activityLog[useIndex];
      completedActivityIndex =
        use?.type === "tool-use" && !isReadEquivalentTool(use.name) && use.name !== "questionnaire"
          ? i
          : -1;
    }
    if (entry.type === "thinking" && !hideThinking && !isStreaming) {
      completedActivityIndex = i;
    }
    if (entry.type === "text") {
      const parts = parsePivanQuestionnaireMessageParts(entry.delta);
      if (parts) protocolPartsByIndex.set(i, parts);
      else if (entry.delta.length > 0) {
        completedActivityIndex = -1;
        if (!isStreaming) completedAssistantIndexes.push(i);
      }
    }
    if (renderPlan.pairedResultIndexes.has(i) || renderPlan.hiddenStatusIndexes.has(i)) continue;
    if (entry.type === "thinking" && hideThinking) continue;
    if (
      entry.type !== "user-input" &&
      !(entry.type === "compact" && entry.originalType === "user-input")
    ) {
      visibleNonUserIndexes.push(i);
    }
  }
  return {
    completedActivityIndex,
    streamingIndexes,
    protocolPartsByIndex,
    recentAssistantIndexes: new Set(completedAssistantIndexes.slice(-COMPLETED_ASSISTANT_WINDOW)),
    recentVisibleNonUserIndexes: new Set(
      visibleNonUserIndexes.slice(-RECENT_VISIBLE_NON_USER_WINDOW),
    ),
  };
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
  if (entry.type === "status") return !entry.debugOnly && shouldRenderStatusActivity(entry.status);
  if (entry.type === "compact" && entry.originalType === "status") {
    return !entry.debugOnly && shouldRenderStatusActivity(entry.detail ?? entry.title);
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

export function questionnaireProtocolInstanceKey(
  entry: PiRpcActivityEntry,
  entryIndex: number,
  partIndex: number,
) {
  const timestamp = "ts" in entry && typeof entry.ts === "number" ? entry.ts : "unknown";
  return `protocol:${entryIndex}:${timestamp}:part:${partIndex}`;
}
