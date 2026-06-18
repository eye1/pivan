import { formatPiModelLabel } from "../../lib/defaultPiModel";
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
