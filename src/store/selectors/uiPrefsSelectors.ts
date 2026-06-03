import type { RootState } from "../store";

export const selectWorkspaceError = (s: RootState) => s.uiPrefs.workspaceError;
export const selectSidebarHidden = (s: RootState) => s.uiPrefs.sidebarHidden;
export const selectCockpitRailWidth = (s: RootState) => s.uiPrefs.cockpitRailWidth;
export const selectCockpitVisible = (s: RootState) => s.uiPrefs.cockpitVisible;
export const selectAiMessagesPickerVisible = (s: RootState) => s.uiPrefs.aiMessagesPickerVisible;
export const selectAiMessagesPickerIncludeThinking = (s: RootState) =>
  s.uiPrefs.aiMessagesPickerIncludeThinking;
