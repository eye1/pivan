import { formatPiModelLabel } from "../../shared/piModel";
import { formatPiThinkingLevelLabel } from "../../shared/piThinkingLevel";
import type { RootState } from "../store";
import type { WorkspaceSummary } from "../../types";
import { autoSyncEnvironmentAllowed } from "../../shared/workspaceAutoSync";

export const selectClaudeCodeSubscription = (s: RootState) => s.uiPrefs.claudeCode;
export const selectCleanupPreferences = (s: RootState) => s.uiPrefs.cleanup;
export const selectWorkspaceAutoSync = (s: RootState) => s.uiPrefs.workspaceAutoSync;
export function selectWorkspaceAutoSyncRequest(s: RootState) {
  const preference = s.uiPrefs.workspaceAutoSync;
  const root = s.workspace.summary?.root;
  return root &&
    preference?.root === root &&
    preference.value?.workspaceRoot === root &&
    preference.value.enabled &&
    !preference.applying &&
    !preference.error &&
    autoSyncEnvironmentAllowed(import.meta.env)
    ? preference.value
    : null;
}

export function selectNewSessionEpicId(s: RootState, workspace: WorkspaceSummary | null): string {
  if (!workspace) return "";
  const preference = s.uiPrefs.newSessionEpic;
  return preference?.workspaceRoot === workspace.root &&
    workspace.epics.some((epic) => epic.id === preference.epicId)
    ? preference.epicId
    : "";
}

export function selectKanbanDetailTaskPath(s: RootState, workspace: WorkspaceSummary | null) {
  const target = s.uiPrefs.kanbanDetailTarget;
  return workspace && target?.workspaceRoot === workspace.root ? target.taskPath : null;
}

export function selectSmokeScreenshotSelection(
  state: RootState,
  cockpitSessionId: number | null,
  rpcSessionId: string | null,
  workspaceRoot: string | null,
  taskPath: string | null,
) {
  if (cockpitSessionId === null || !rpcSessionId || !workspaceRoot || !taskPath) return null;
  if (state.harness.piRpcSessionIdByCockpitId[cockpitSessionId] !== rpcSessionId) return null;
  const selection = state.uiPrefs.smokeScreenshotBySession[cockpitSessionId];
  return selection?.rpcSessionId === rpcSessionId &&
    selection.workspaceRoot === workspaceRoot &&
    selection.taskPath === taskPath
    ? selection
    : null;
}

export const selectMemoryIndicatorVisible = (s: RootState) => s.uiPrefs.memoryIndicatorVisible;

export const selectRestoreOpenSessions = (s: RootState) => s.uiPrefs.restoreOpenSessions;

export const selectWorkspaceError = (s: RootState) => s.uiPrefs.workspaceError;
export const selectSidebarHidden = (s: RootState) => s.uiPrefs.sidebarHidden;
export const selectCockpitVisible = (s: RootState) => s.uiPrefs.cockpitVisible;
export const selectDefaultPiModel = (s: RootState) => s.uiPrefs.defaultPiModel ?? null;
export const selectDefaultPiModelLabel = (s: RootState) => {
  const model = selectDefaultPiModel(s);
  return model ? formatPiModelLabel(model) : "Use Pi default";
};
export const selectDefaultPiThinkingLevel = (s: RootState) =>
  s.uiPrefs.defaultPiThinkingLevel ?? null;
export const selectDefaultPiThinkingLevelLabel = (s: RootState) =>
  formatPiThinkingLevelLabel(selectDefaultPiThinkingLevel(s));
export const selectDefaultKanbanQaSmokeGate = (s: RootState) => s.uiPrefs.defaultKanbanQaSmokeGate;
export const selectDefaultKanbanReviewPrGate = (s: RootState) =>
  s.uiPrefs.defaultKanbanReviewPrGate;
export const selectDefaultKanbanDeployReleaseGate = (s: RootState) =>
  s.uiPrefs.defaultKanbanDeployReleaseGate;
