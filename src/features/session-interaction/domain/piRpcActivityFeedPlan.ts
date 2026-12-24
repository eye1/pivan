import type { PiRpcActivityEntry } from "../../../shared/piActivity";
import { isReadEquivalentTool } from "../../../shared/pi";
import { planEventTurns } from "./eventTurnPlan";
import { isFinalizedAssistantEntry } from "./piRpcAssistantMessage";
import { parsePivanQuestionnaireMessageParts } from "./questionnaire";
import { filePathFromToolInput, isSuccessfulReadFile } from "./readFilePresentation";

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

function buildActivityFeedExpansionPlan(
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
  let pendingQuestionnaire: number | undefined;
  const coordinatorAnswered = new Set<number>();

  for (let i = 0; i < activityLog.length; i++) {
    const entry = activityLog[i];
    const isStreaming =
      isRunning &&
      i >= currentTurnStart &&
      ((entry.type === "text" && !isFinalizedAssistantEntry(entry)) ||
        (entry.type === "thinking" && !entry.complete));
    if (isStreaming) streamingIndexes.add(i);

    if (
      entry.type === "user-input" ||
      (entry.type === "compact" && entry.originalType === "user-input")
    ) {
      pendingQuestionnaire = undefined;
    } else if (pendingQuestionnaire !== undefined && isCoordinatorAnswer(entry)) {
      coordinatorAnswered.add(pendingQuestionnaire);
      pendingQuestionnaire = undefined;
    } else if (entry.type === "tool-use" && entry.name === "questionnaire") {
      pendingQuestionnaire = i;
    }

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
      if (parts) {
        protocolPartsByIndex.set(i, parts);
        if (parts.filter((part) => part.type === "questionnaire").length === 1)
          pendingQuestionnaire = i;
        else pendingQuestionnaire = undefined;
      } else if (entry.delta.length > 0) {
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
  const { turns, foldedIndexes } = planEventTurns(activityLog, protocolPartsByIndex, isRunning);
  return {
    completedActivityIndex,
    streamingIndexes,
    protocolPartsByIndex,
    coordinatorAnswered,
    turns,
    foldedIndexes,
    detailAssistantIndexes: new Set(completedAssistantIndexes.slice(-COMPLETED_ASSISTANT_WINDOW)),
    recentAssistantIndexes: new Set(
      completedAssistantIndexes
        .filter((index) => !foldedIndexes.has(index))
        .slice(-COMPLETED_ASSISTANT_WINDOW),
    ),
    recentVisibleNonUserIndexes: new Set(
      visibleNonUserIndexes.slice(-RECENT_VISIBLE_NON_USER_WINDOW),
    ),
  };
}

function isCoordinatorAnswer(entry: PiRpcActivityEntry) {
  if (entry.type !== "status" && entry.type !== "compact") return false;
  if (entry.delivery) {
    return entry.delivery.inputs.some(
      (input) => input.kind === "message" && input.decision && Boolean(input.answers?.length),
    );
  }
  if (entry.type !== "status") return false;
  const { status } = entry;
  if (!status.startsWith("[Pivan session delivery]\n")) return false;
  return /\nOperator decision via coordinator [^\n]+:\n\{"text":"Questionnaire answers:\\n- /.test(
    status,
  );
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

type ToolPair = {
  tu: Extract<PiRpcActivityEntry, { type: "tool-use" }>;
  tr: Extract<PiRpcActivityEntry, { type: "tool-result" }>;
};

type ActivityFeedRow = { index: number } & (
  | ({ kind: "read-pair"; toolFilePath: string } & ToolPair)
  | ({
      kind: "tool-pair";
      toolFilePath: string;
      isReadTool: boolean;
      expandCompletedResult: boolean;
    } & ToolPair)
  | ({
      kind: "questionnaire-pair";
      collapsed: boolean;
      instanceKey: string;
      coordinatorAnswered: boolean;
    } & ToolPair)
  | {
      kind: "questionnaire-protocol";
      entry: Extract<PiRpcActivityEntry, { type: "text" }>;
      protocolParts: QuestionnaireMessageParts;
      isStreaming: boolean;
      collapsed: boolean;
      coordinatorAnswered: boolean;
    }
  | {
      kind: "entry";
      entry: PiRpcActivityEntry;
      collapsed: boolean;
      isStreaming: boolean;
      isPendingTool: boolean;
      renderMarkdown: boolean;
    }
);

export function buildActivityFeedPresentationPlan(
  activityLog: PiRpcActivityEntry[],
  renderPlan: ActivityFeedRenderPlan,
  isRunning: boolean,
  hideThinking = false,
) {
  const {
    completedActivityIndex,
    streamingIndexes,
    protocolPartsByIndex,
    coordinatorAnswered,
    recentAssistantIndexes,
    detailAssistantIndexes,
    turns,
    foldedIndexes,
    recentVisibleNonUserIndexes,
  } = buildActivityFeedExpansionPlan(activityLog, renderPlan, isRunning, hideThinking);
  const rows: ActivityFeedRow[] = [];
  const collapsedQuestionnaireKeys: string[] = [];
  const currentTurnStart = Math.max(0, renderPlan.latestUserInputIdx);

  for (const [index, entry] of activityLog.entries()) {
    if (
      renderPlan.hiddenStatusIndexes.has(index) ||
      renderPlan.pairedResultIndexes.has(index) ||
      renderPlan.hiddenStreamingToolIndexes.has(index) ||
      (entry.type === "thinking" && hideThinking)
    ) {
      continue;
    }

    const recent = recentVisibleNonUserIndexes.has(index);
    const answered = coordinatorAnswered.has(index);
    if (entry.type === "tool-use") {
      const instanceKey = entry.name === "questionnaire" ? `tool:${entry.id}` : undefined;
      if (instanceKey && (!recent || answered)) collapsedQuestionnaireKeys.push(instanceKey);
      const resultIndex = renderPlan.pairedResultIndexByToolUseIndex.get(index);
      const result = resultIndex === undefined ? undefined : activityLog[resultIndex];
      if (result?.type === "tool-result") {
        const pair = { index, tu: entry, tr: result };
        if (instanceKey) {
          rows.push({
            kind: "questionnaire-pair",
            ...pair,
            collapsed: !recent || answered,
            instanceKey,
            coordinatorAnswered: answered,
          });
        } else {
          const toolFilePath = filePathFromToolInput(entry.input as Record<string, unknown>);
          if (isSuccessfulReadFile(entry.name, result.isError, toolFilePath)) {
            rows.push({ kind: "read-pair", ...pair, toolFilePath });
          } else {
            const isReadTool = isReadEquivalentTool(entry.name);
            rows.push({
              kind: "tool-pair",
              ...pair,
              toolFilePath,
              isReadTool,
              expandCompletedResult:
                !isReadTool && recent && resultIndex === completedActivityIndex,
            });
          }
        }
        continue;
      }
    }

    if (entry.type === "text") {
      const protocolParts = protocolPartsByIndex.get(index);
      if (protocolParts) {
        if (!recent || answered) {
          protocolParts.forEach((part, partIndex) => {
            if (part.type === "questionnaire") {
              collapsedQuestionnaireKeys.push(
                questionnaireProtocolInstanceKey(entry, index, partIndex),
              );
            }
          });
        }
        rows.push({
          kind: "questionnaire-protocol",
          index,
          entry,
          protocolParts,
          isStreaming: streamingIndexes.has(index),
          collapsed: !recent || answered,
          coordinatorAnswered: answered,
        });
        continue;
      }
    }

    const isStreaming = streamingIndexes.has(index);
    const renderMarkdown =
      entry.type === "thinking"
        ? index === completedActivityIndex
        : (foldedIndexes.has(index) ? detailAssistantIndexes : recentAssistantIndexes).has(index);
    let collapsed: boolean;
    if (entry.type === "tool-result") {
      collapsed = true;
    } else if ((entry.type === "text" || entry.type === "thinking") && !isStreaming) {
      collapsed = !renderMarkdown;
    } else if (entry.type === "initial-prompt" || entry.type === "compact") {
      collapsed = !recent;
    } else {
      collapsed =
        entry.type !== "user-input" && index < currentTurnStart && !recent && !isStreaming;
    }
    rows.push({
      kind: "entry",
      index,
      entry,
      collapsed,
      isStreaming,
      renderMarkdown,
      isPendingTool: isRunning && entry.type === "tool-use",
    });
  }
  return { rows: groupEventTurnRows(rows, turns), collapsedQuestionnaireKeys };
}

type EventTurnRow = Omit<ReturnType<typeof planEventTurns>["turns"][number], "start" | "end"> & {
  kind: "event-turn";
  index: number;
  entries: ActivityFeedRow[];
};

function groupEventTurnRows(
  rows: ActivityFeedRow[],
  turns: ReturnType<typeof planEventTurns>["turns"],
) {
  if (!turns.length) return rows;
  const grouped: Array<ActivityFeedRow | EventTurnRow> = [];
  let rowIndex = 0;
  for (const { start, end, ...turn } of turns) {
    while (rowIndex < rows.length && rows[rowIndex].index < start) {
      grouped.push(rows[rowIndex++]);
    }
    const entries: ActivityFeedRow[] = [];
    while (rowIndex < rows.length && rows[rowIndex].index < end) {
      entries.push(rows[rowIndex++]);
    }
    grouped.push({ kind: "event-turn", index: start, ...turn, entries });
  }
  return grouped.concat(rows.slice(rowIndex));
}

export function questionnaireProtocolInstanceKey(
  entry: PiRpcActivityEntry,
  entryIndex: number,
  partIndex: number,
) {
  const timestamp = "ts" in entry && typeof entry.ts === "number" ? entry.ts : "unknown";
  return `protocol:${entryIndex}:${timestamp}:part:${partIndex}`;
}
