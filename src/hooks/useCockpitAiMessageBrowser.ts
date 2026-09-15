import { useCallback, useMemo } from "react";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import { cockpitAiSelectionChanged } from "../store/slices/uiPrefsSlice";
import type { PiRpcActivityEntry } from "../store/slices/piRpcSlice";
import type { AiSessionContext } from "../lib/aiSessionContext";
import {
  deriveAiActivityBrowser,
  type AiActivityBrowserItem,
  type AiActivityCategory,
} from "../lib/aiActivityBrowser";

export function useCockpitAiMessageBrowser({
  sessionId,
  piRpcActivityLog,
  isLivePiRpcRunning,
  enabledCategories,
  onEnabledCategoryChange,
}: {
  aiSessionContext: AiSessionContext;
  sessionId: string | null;
  piRpcActivityLog: PiRpcActivityEntry[];
  isLivePiRpcRunning: boolean;
  enabledCategories: Record<AiActivityCategory, boolean>;
  onEnabledCategoryChange: (category: AiActivityCategory, enabled: boolean) => void;
}) {
  const dispatch = useAppDispatch();
  const selection = useAppSelector((state) => state.uiPrefs.cockpitAiSelection);
  const sessionPath = useAppSelector((state) =>
    sessionId ? (state.piRpc.sessions[sessionId]?.activeSessionPath ?? null) : null,
  );
  const isAiPinnedToLatest = !selection;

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
    : selection.sessionId === sessionId && selection.sessionPath === sessionPath
      ? (browsableAiMessages.find((message) => message.id === selection.itemId) ?? null)
      : null;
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
      dispatch(
        cockpitAiSelectionChanged(
          nextIndex === 0 || !sessionId ? null : { sessionId, sessionPath, itemId: nextMessage.id },
        ),
      );
    },
    [
      browsableAiMessages,
      selectedAiMessage,
      selectedAiMessageIndex,
      dispatch,
      sessionId,
      sessionPath,
    ],
  );

  const pinLatestAiMessage = useCallback(() => {
    dispatch(cockpitAiSelectionChanged(null));
  }, [dispatch]);

  const setAiActivityCategoryEnabled = useCallback(
    (category: AiActivityCategory, enabled: boolean) => {
      onEnabledCategoryChange(category, enabled);
    },
    [onEnabledCategoryChange],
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
