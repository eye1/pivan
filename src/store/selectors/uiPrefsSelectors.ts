import { createSelector } from "@reduxjs/toolkit";
import type { RootState } from "../store";
import type { AiSessionDefaults } from "../slices/uiPrefsSlice";
import type { WorkspaceSummary } from "../../types";
import { isEpicAssistantRole, type PiSessionLaunchIdentity } from "../../shared/piSessionIdentity";

export const selectClaudeCodeSubscription = (s: RootState) => s.uiPrefs.claudeCode;
export const selectCleanupPreferences = (s: RootState) => s.uiPrefs.cleanup;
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

export const selectRestoreOpenSessions = (s: RootState) => s.uiPrefs.restoreOpenSessions;

export const selectWorkspaceError = (s: RootState) => s.uiPrefs.workspaceError;
export const selectSidebarHidden = (s: RootState) => s.uiPrefs.sidebarHidden;
export const selectCockpitVisible = (s: RootState) => s.uiPrefs.cockpitVisible;
export const selectAiSessionDefaults = (s: RootState) => s.uiPrefs.aiSessionDefaults;

export function resolveRepairCleanupDefaults({ repairCleanup, planner }: AiSessionDefaults) {
  return {
    model: repairCleanup.model ?? planner.model,
    thinking: repairCleanup.thinking ?? planner.thinking,
  };
}

export function defaultsForFreshSession(
  defaults: AiSessionDefaults,
  identity?: PiSessionLaunchIdentity,
  defaultGroup?: "repairCleanup",
) {
  if (defaultGroup === "repairCleanup") return resolveRepairCleanupDefaults(defaults);
  return isEpicAssistantRole(identity?.role) ? defaults.epic : defaults.planner;
}

export const selectRepairCleanupDefaults = createSelector(
  selectAiSessionDefaults,
  resolveRepairCleanupDefaults,
);
export const selectShowKanbanStartApprovalOptions = (s: RootState) =>
  s.uiPrefs.showKanbanStartApprovalOptions;
