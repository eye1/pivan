import type { PiRpcActivityEntry } from "../../../shared/piActivity";
import {
  classifyCockpitAiToolName,
  type CockpitAiToolGroups,
} from "../../../shared/cockpitAiToolGroups";
import type { AiActivityBrowserModel, AiActivityCategory } from "./aiActivityBrowser";

export function projectAiInspection(input: {
  browser: AiActivityBrowserModel;
  activityLog: PiRpcActivityEntry[];
  sessionId: string | null;
  sessionPath: string | null;
  selection: { sessionId: string; sessionPath: string | null; itemId: string } | null;
  enabledCategories: Record<AiActivityCategory, boolean>;
  enabledToolGroups: CockpitAiToolGroups;
  isRunning: boolean;
}) {
  const {
    browser,
    activityLog,
    sessionId,
    sessionPath,
    selection,
    enabledCategories,
    enabledToolGroups,
    isRunning,
  } = input;
  // Groups refine whole aggregated tool calls after the outer category; counts stay unfiltered.
  const browsableAiMessages = browser.items.filter(
    (item) =>
      enabledCategories[item.category] &&
      (item.kind !== "tool" || enabledToolGroups[classifyCockpitAiToolName(item.name)]),
  );
  const latest = browsableAiMessages[0] ?? null;
  const lastEntry = activityLog[activityLog.length - 1];
  const latestStreaming = Boolean(
    isRunning &&
    latest?.kind === "message" &&
    (latest.category === "assistant" || latest.category === "thinking") &&
    lastEntry &&
    lastEntry.ts === latest.ts &&
    (lastEntry.type === "text" || (lastEntry.type === "thinking" && !lastEntry.complete)),
  );
  const isAiPinnedToLatest = !selection;
  const selectedAiMessage = isAiPinnedToLatest
    ? latest
    : selection.sessionId === sessionId && selection.sessionPath === sessionPath
      ? (browsableAiMessages.find((message) => message.id === selection.itemId) ?? null)
      : null;
  const selectedAiMessageIndex = selectedAiMessage
    ? browsableAiMessages.findIndex((message) => message.id === selectedAiMessage.id)
    : -1;
  const isShowingLatestAiMessage = selectedAiMessageIndex === 0;
  return {
    browsableAiMessages,
    aiMessageCounts: browser.counts,
    isAiPinnedToLatest,
    selectedAiMessage,
    selectedAiMessageIndex,
    isShowingLatestAiMessage,
    selectedAiMessageIsStreaming: isAiPinnedToLatest && isShowingLatestAiMessage && latestStreaming,
    selectedAiMessagePosition: selectedAiMessageIndex >= 0 ? selectedAiMessageIndex + 1 : 0,
    hasOlderAiMessage:
      selectedAiMessageIndex >= 0 && selectedAiMessageIndex < browsableAiMessages.length - 1,
    hasNewerAiMessage: selectedAiMessageIndex > 0,
  };
}
