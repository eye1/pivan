import { useCallback, useMemo, useState } from "react";
import type { PiRpcActivityEntry } from "../store/slices/piRpcSlice";
import type { AiSessionContext } from "../lib/aiSessionContext";
import {
  deriveAiActivityBrowser,
  type AiActivityBrowserItem,
  type AiActivityCategory,
} from "../lib/aiActivityBrowser";

const DEFAULT_ENABLED_CATEGORIES: Record<AiActivityCategory, boolean> = {
  assistant: true,
  thinking: false,
  tool: false,
};

export function useCockpitAiMessageBrowser({
  aiSessionContext: _aiSessionContext,
  piRpcActivityLog,
  isLivePiRpcRunning,
}: {
  aiSessionContext: AiSessionContext;
  piRpcActivityLog: PiRpcActivityEntry[];
  isLivePiRpcRunning: boolean;
}) {
  const [isAiPinnedToLatest, setIsAiPinnedToLatest] = useState(true);
  const [selectedAiItemId, setSelectedAiItemId] = useState<string | null>(null);
  const [enabledCategories, setEnabledCategories] = useState(DEFAULT_ENABLED_CATEGORIES);

  const aiActivityBrowser = useMemo(
    () => deriveAiActivityBrowser(piRpcActivityLog),
    [piRpcActivityLog],
  );

  const browsableAiMessages = useMemo(
    () => aiActivityBrowser.items.filter((item) => enabledCategories[item.category]),
    [aiActivityBrowser.items, enabledCategories],
  );

  const latestAiMessage = browsableAiMessages[0] ?? null;
  const aiMessageCounts = aiActivityBrowser.counts;

  const latestAiMessageIsStreaming = useMemo(() => {
    if (!isLivePiRpcRunning || !latestAiMessage) return false;
    const lastEntry = piRpcActivityLog[piRpcActivityLog.length - 1];
    if (!lastEntry || lastEntry.ts !== latestAiMessage.ts) return false;
    return lastEntry.type === "text" || (lastEntry.type === "thinking" && !lastEntry.complete);
  }, [isLivePiRpcRunning, latestAiMessage, piRpcActivityLog]);

  const selectedAiMessage = isAiPinnedToLatest
    ? latestAiMessage
    : ((selectedAiItemId
        ? (browsableAiMessages.find((message) => message.id === selectedAiItemId) ?? null)
        : null) ?? latestAiMessage);
  const selectedAiMessageIndex = selectedAiMessage
    ? browsableAiMessages.findIndex((message) => message.id === selectedAiMessage.id)
    : -1;
  const isShowingLatestAiMessage = selectedAiMessageIndex === 0;
  const selectedAiMessageIsStreaming =
    isAiPinnedToLatest && isShowingLatestAiMessage && latestAiMessageIsStreaming;
  const selectedAiMessagePosition = selectedAiMessageIndex >= 0 ? selectedAiMessageIndex + 1 : 0;
  const hasOlderAiMessage =
    selectedAiMessageIndex >= 0 && selectedAiMessageIndex < browsableAiMessages.length - 1;
  const hasNewerAiMessage = selectedAiMessageIndex > 0;

  const browseAiMessage = useCallback(
    (direction: "older" | "newer") => {
      if (!selectedAiMessage || selectedAiMessageIndex < 0) return;
      const nextIndex =
        direction === "older" ? selectedAiMessageIndex + 1 : selectedAiMessageIndex - 1;
      const nextMessage = browsableAiMessages[nextIndex];
      if (!nextMessage) return;
      if (nextIndex === 0) {
        setIsAiPinnedToLatest(true);
        setSelectedAiItemId(null);
        return;
      }
      setIsAiPinnedToLatest(false);
      setSelectedAiItemId(nextMessage.id);
    },
    [browsableAiMessages, selectedAiMessage, selectedAiMessageIndex],
  );

  const pinLatestAiMessage = useCallback(() => {
    setIsAiPinnedToLatest(true);
    setSelectedAiItemId(null);
  }, []);

  const setAiActivityCategoryEnabled = useCallback(
    (category: AiActivityCategory, enabled: boolean) => {
      setEnabledCategories((current) => {
        const next = { ...current, [category]: enabled };
        if (!next.assistant && !next.thinking && !next.tool) return current;
        return next;
      });
      setIsAiPinnedToLatest(true);
      setSelectedAiItemId(null);
    },
    [],
  );

  return {
    aiActivityBrowser,
    aiActivityEnabledCategories: enabledCategories,
    setAiActivityCategoryEnabled,
    aiMessageCounts,
    browsableAiMessages: browsableAiMessages as AiActivityBrowserItem[],
    selectedAiMessage,
    selectedAiMessageIsStreaming,
    selectedAiMessagePosition,
    isAiPinnedToLatest,
    isShowingLatestAiMessage,
    hasOlderAiMessage,
    hasNewerAiMessage,
    browseAiMessage,
    pinLatestAiMessage,
  };
}
