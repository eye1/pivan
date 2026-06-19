import { useCallback, useMemo, useState } from "react";
import type { PiRpcActivityEntry } from "../store/slices/piRpcSlice";
import type { AiSessionContext } from "../lib/aiSessionContext";

export function useCockpitAiMessageBrowser({
  aiSessionContext,
  piRpcActivityLog,
  isLivePiRpcRunning,
}: {
  aiSessionContext: AiSessionContext;
  piRpcActivityLog: PiRpcActivityEntry[];
  isLivePiRpcRunning: boolean;
}) {
  const [isAiPinnedToLatest, setIsAiPinnedToLatest] = useState(true);
  const [selectedAiMessageId, setSelectedAiMessageId] = useState<string | null>(null);

  const browsableAiMessages = useMemo(() => {
    const assistantMessages = aiSessionContext.messages.filter(
      (message) => message.kind === "assistant",
    );
    return assistantMessages.length > 0
      ? assistantMessages
      : aiSessionContext.messages.filter((message) => message.kind === "thinking");
  }, [aiSessionContext.messages]);

  const latestAiMessage = browsableAiMessages[0] ?? null;
  const aiMessageCounts = useMemo(
    () =>
      aiSessionContext.messages.reduce(
        (counts, message) => {
          counts[message.kind] += 1;
          return counts;
        },
        { assistant: 0, thinking: 0 },
      ),
    [aiSessionContext.messages],
  );

  const latestAiMessageIsStreaming = useMemo(() => {
    if (!isLivePiRpcRunning || !latestAiMessage) return false;
    const lastEntry = piRpcActivityLog[piRpcActivityLog.length - 1];
    if (!lastEntry || lastEntry.ts !== latestAiMessage.ts) return false;
    return lastEntry.type === "text" || (lastEntry.type === "thinking" && !lastEntry.complete);
  }, [isLivePiRpcRunning, latestAiMessage, piRpcActivityLog]);

  const selectedAiMessage = isAiPinnedToLatest
    ? latestAiMessage
    : ((selectedAiMessageId
        ? (browsableAiMessages.find((message) => message.id === selectedAiMessageId) ?? null)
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
        setSelectedAiMessageId(null);
        return;
      }
      setIsAiPinnedToLatest(false);
      setSelectedAiMessageId(nextMessage.id);
    },
    [browsableAiMessages, selectedAiMessage, selectedAiMessageIndex],
  );

  const pinLatestAiMessage = useCallback(() => {
    setIsAiPinnedToLatest(true);
    setSelectedAiMessageId(null);
  }, []);

  return {
    aiMessageCounts,
    browsableAiMessages,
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
