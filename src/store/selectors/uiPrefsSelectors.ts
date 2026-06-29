import { formatPiModelLabel } from "../../lib/defaultPiModel";
import { formatPiThinkingLevelLabel } from "../../lib/defaultPiThinking";
import type { RootState } from "../store";

export const selectWorkspaceError = (s: RootState) => s.uiPrefs.workspaceError;
export const selectSidebarHidden = (s: RootState) => s.uiPrefs.sidebarHidden;
export const selectCockpitVisible = (s: RootState) => s.uiPrefs.cockpitVisible;
export const selectAiMessagesPickerVisible = (s: RootState) => s.uiPrefs.aiMessagesPickerVisible;
export const selectAiMessagesPickerIncludeThinking = (s: RootState) =>
  s.uiPrefs.aiMessagesPickerIncludeThinking;
export const selectDefaultPiModel = (s: RootState) => s.uiPrefs.defaultPiModel ?? null;
export const selectDefaultPiModelLabel = (s: RootState) => {
  const model = selectDefaultPiModel(s);
  return model ? formatPiModelLabel(model) : "Use Pi default";
};
export const selectDefaultPiThinkingLevel = (s: RootState) =>
  s.uiPrefs.defaultPiThinkingLevel ?? null;
export const selectDefaultPiThinkingLevelLabel = (s: RootState) =>
  formatPiThinkingLevelLabel(selectDefaultPiThinkingLevel(s));
export const selectPiHypaRuntimeCompressionEnabled = (s: RootState) =>
  s.uiPrefs.piHypaRuntimeCompressionEnabled;
export const selectDefaultKanbanQaSmokeGate = (s: RootState) => s.uiPrefs.defaultKanbanQaSmokeGate;
export const selectDefaultKanbanReviewPrGate = (s: RootState) =>
  s.uiPrefs.defaultKanbanReviewPrGate;
