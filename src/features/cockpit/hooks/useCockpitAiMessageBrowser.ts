import { useCallback, useMemo } from "react";
import { useAppDispatch, useAppSelector } from "../../../store/hooks";
import { cockpitAiSelectionChanged } from "../../../store/slices/uiPrefsSlice";
import type { PiRpcActivityEntry } from "../../../shared/piActivity";
import type { AiSessionContext } from "../../../shared/aiSessionContext";
import type { CockpitAiToolGroup, CockpitAiToolGroups } from "../../../shared/cockpitAiToolGroups";
import {
  deriveAiActivityBrowser,
  type AiActivityMessageCategory,
} from "../domain/aiActivityBrowser";
import { projectAiInspection } from "../domain/aiInspection";

export function useCockpitAiMessageBrowser({
  sessionId,
  piRpcActivityLog,
  isLivePiRpcRunning,
  enabledCategories,
  onEnabledCategoryChange,
  enabledToolGroups,
  onToolGroupChange,
}: {
  aiSessionContext: AiSessionContext;
  sessionId: string | null;
  piRpcActivityLog: PiRpcActivityEntry[];
  isLivePiRpcRunning: boolean;
  enabledCategories: Record<AiActivityMessageCategory, boolean>;
  onEnabledCategoryChange: (category: AiActivityMessageCategory, enabled: boolean) => void;
  enabledToolGroups: CockpitAiToolGroups;
  onToolGroupChange: (group: CockpitAiToolGroup, enabled: boolean) => void;
}) {
  const dispatch = useAppDispatch();
  const selection = useAppSelector((state) => state.uiPrefs.cockpitAiSelection);
  const sessionPath = useAppSelector((state) =>
    sessionId ? (state.piRpc.sessions[sessionId]?.activeSessionPath ?? null) : null,
  );
  const aiActivityBrowser = useMemo(
    () => deriveAiActivityBrowser(piRpcActivityLog),
    [piRpcActivityLog],
  );

  const inspection = useMemo(
    () =>
      projectAiInspection({
        browser: aiActivityBrowser,
        activityLog: piRpcActivityLog,
        sessionId,
        sessionPath,
        selection,
        enabledCategories,
        enabledToolGroups,
        isRunning: isLivePiRpcRunning,
      }),
    [
      aiActivityBrowser,
      piRpcActivityLog,
      sessionId,
      sessionPath,
      selection,
      enabledCategories,
      enabledToolGroups,
      isLivePiRpcRunning,
    ],
  );
  const { browsableAiMessages, selectedAiMessage, selectedAiMessageIndex } = inspection;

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
    (category: AiActivityMessageCategory, enabled: boolean) => {
      onEnabledCategoryChange(category, enabled);
    },
    [onEnabledCategoryChange],
  );

  return {
    aiActivityBrowser,
    aiActivityEnabledCategories: enabledCategories,
    setAiActivityCategoryEnabled,
    aiToolGroupsEnabled: enabledToolGroups,
    aiToolGroupCounts: aiActivityBrowser.toolGroupCounts,
    setAiToolGroupEnabled: onToolGroupChange,
    ...inspection,
    browseAiMessage,
    pinLatestAiMessage,
  };
}
