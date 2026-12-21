import { invoke } from "./nativeTransport";
import { open } from "@tauri-apps/plugin-dialog";
import { getCurrentWebview, type DragDropEvent } from "@tauri-apps/api/webview";
import type { LogTailSnapshot } from "../shared/logTail";

export function readLogTail(workspace: string, path: string) {
  return invoke<LogTailSnapshot>("read_log_tail", { request: { workspace, path } });
}
import type {
  FileSearchResult,
  FileTreeEntry,
  PivanWorktreeRootInfo,
  WorkspaceCloneResult,
  WorkspaceSummary,
  WorkspaceSummaryPatch,
} from "../types";
import type {
  PrerequisiteCheckReport,
  PrerequisiteCheckResult,
  WorkspaceClonePlan,
  WorkspaceScaffoldPlan,
  WorkspaceSetupState,
  WorkspaceValidationResult,
  WorkspaceTemplateDriftReport,
} from "../shared/onboarding";

import type { MemorySnapshot } from "../shared/diagnostics";
export type { MemorySnapshot } from "../shared/diagnostics";

export function getMemorySnapshot() {
  return invoke<MemorySnapshot>("get_memory_snapshot");
}

export function scanCurrentWorkspace(freshTaskPaths?: string[]) {
  return freshTaskPaths?.length
    ? invoke<WorkspaceSummary>("scan_current_workspace", { freshTaskPaths })
    : invoke<WorkspaceSummary>("scan_current_workspace");
}

export function refreshWorkspaceSummaryPaths(workspaceRoot: string, paths: string[]) {
  return invoke<WorkspaceSummaryPatch | null>("refresh_workspace_summary_paths", {
    workspaceRoot,
    paths,
  });
}

export function getWorkspaceSetupState() {
  return invoke<WorkspaceSetupState>("get_workspace_setup_state");
}

export function getPivanWorktreeRootInfo() {
  return invoke<PivanWorktreeRootInfo>("get_pivan_worktree_root_info");
}

export async function pickDirectory(title: string) {
  const selected = await open({
    directory: true,
    multiple: false,
    title,
  });
  return typeof selected === "string" ? selected : null;
}

export function pickWorkspaceRoot() {
  return pickDirectory("Select Pivan workspace folder");
}

export function validateWorkspaceRoot(path: string) {
  return invoke<WorkspaceValidationResult>("validate_workspace_root", { path });
}

export function selectWorkspaceRoot(path: string) {
  return invoke<WorkspaceSummary>("select_workspace_root", { path });
}

export function getWorkspaceSourceAvailable(workspaceRoot: string) {
  return invoke<boolean>("get_workspace_source_available", { workspaceRoot });
}

export function setWorkspaceSourceAvailable(workspaceRoot: string, enabled: boolean) {
  return invoke<boolean>("set_workspace_source_available", { workspaceRoot, enabled });
}

export function resetWorkspaceAndRestart() {
  return invoke<void>("reset_workspace_and_restart");
}

export function prepareWorkspaceClone(targetPath?: string, remote?: string) {
  return invoke<WorkspaceClonePlan>("prepare_workspace_clone", { targetPath, remote });
}

export function cloneWorkspace(targetPath: string, confirmed: boolean, remote?: string) {
  return invoke<WorkspaceCloneResult>("clone_workspace", { targetPath, remote, confirmed });
}

export function prepareWorkspaceScaffold(targetPath?: string) {
  return invoke<WorkspaceScaffoldPlan>("prepare_workspace_scaffold", { targetPath });
}

export function createWorkspaceScaffold(targetPath: string, confirmed: boolean) {
  return invoke<WorkspaceSummary>("create_workspace_scaffold", { targetPath, confirmed });
}

export function checkWorkspaceTemplateDrift(workspacePath: string) {
  return invoke<WorkspaceTemplateDriftReport>("check_workspace_template_drift", { workspacePath });
}

type ScaffoldPatchBase = {
  checkout: string;
  origin: string;
  commit: string;
  path: string;
};

type TemplateRevisionFact = { commit: string; content: number };

export type TemplateRepairEntry = {
  path: string;
  missing: boolean;
  facts: {
    appContent: number;
    workspaceContent: number | null;
    sourceContent: number | null;
    workspaceHistory: TemplateRevisionFact[] | null;
    sourceHistory: TemplateRevisionFact[] | null;
  };
  patchUnavailable: string | null;
  patchBase: ScaffoldPatchBase | null;
};

export type TemplateRepairPreview = {
  id: string;
  workspaceRoot: string;
  entries: TemplateRepairEntry[];
};

export type TemplateRepairEffect = "restore" | "patch";
export type TemplateRepairOutcome =
  | { effect: "restore"; path: string; backup: string | null; error: string | null }
  | { effect: "patch"; patch: string; base: ScaffoldPatchBase };

export function previewWorkspaceTemplateRepair(workspacePath: string) {
  return invoke<TemplateRepairPreview>("preview_workspace_template_repair", { workspacePath });
}

export function confirmWorkspaceTemplateRepair(
  workspacePath: string,
  previewId: string,
  path: string,
  effect: TemplateRepairEffect,
) {
  return invoke<TemplateRepairOutcome>("confirm_workspace_template_repair", {
    workspacePath,
    previewId,
    path,
    effect,
  });
}

export function runPrerequisiteChecks(workspacePath?: string) {
  return invoke<PrerequisiteCheckReport>("run_prerequisite_checks", { workspacePath });
}

export function runGithubAuthSetupGit(confirmed: boolean) {
  return invoke<PrerequisiteCheckResult>("run_github_auth_setup_git", { confirmed });
}

export function workspaceDirectoryMissing(workspaceRoot: string, path: string) {
  return invoke<boolean>("workspace_directory_missing", { workspaceRoot, path });
}

export function readWorkspaceDirectory(path: string, physicalOnly = false) {
  return invoke<FileTreeEntry[]>(
    "read_workspace_directory",
    physicalOnly ? { path, physicalOnly } : { path },
  );
}

export function searchWorkspaceFiles(query: string, limit: number) {
  return invoke<FileSearchResult[]>("search_workspace_files", { query, limit });
}

export function createWorkspaceDirectory(parentPath: string, name: string) {
  return invoke<string>("create_workspace_directory", { parentPath, name });
}

export function createWorkspaceFile(parentPath: string, name: string, content: string) {
  return invoke<string>("create_workspace_file", { parentPath, name, content });
}

export function deleteWorkspaceEntry(path: string) {
  return invoke<void>("delete_workspace_entry", { path });
}

export type WorkspaceDropEvent = DragDropEvent;
export type DropResolution = "replace" | "keepBoth" | "skip";
export type DroppedEntry = { source: string; resolution?: DropResolution };
export type DropResult = { source: string } & (
  | { status: "moved" | "copied" | "conflict"; destination: string }
  | { status: "skipped" }
  | { status: "failed"; reason: string }
);

export async function listenWorkspaceFileDrops(onEvent: (event: WorkspaceDropEvent) => void) {
  if (!("__TAURI_INTERNALS__" in window)) return () => {};
  return getCurrentWebview().onDragDropEvent(({ payload }) => onEvent(payload));
}

export function importDroppedEntries(
  workspaceRoot: string,
  targetDir: string,
  sources: DroppedEntry[],
) {
  return invoke<DropResult[]>("import_dropped_entries", { workspaceRoot, targetDir, sources });
}

export function openWorkspacePathInDefaultApp(path: string) {
  return invoke<void>("open_workspace_path_in_default_app", { path });
}

export function openOutsidePreviewInDefaultApp(workspace: string, path: string, log: boolean) {
  return invoke<boolean>("open_outside_preview_in_default_app", { workspace, path, log });
}

export function readWorkspaceFile(path: string) {
  return invoke<string>("read_workspace_file", { path });
}

export interface TaskScreenshot {
  name: string;
  version: string;
  modifiedMs: number;
  size: number;
}

export function listTaskScreenshots(workspaceRoot: string, taskPath: string) {
  return invoke<TaskScreenshot[]>("list_task_screenshots", { workspaceRoot, taskPath });
}

export function readTaskScreenshot(
  workspaceRoot: string,
  taskPath: string,
  name: string,
  version: string,
) {
  return invoke<string>("read_task_screenshot", { workspaceRoot, taskPath, name, version });
}

export function readWorkspaceAssetDataUrl(path: string) {
  return invoke<string>("read_workspace_asset_data_url", { path });
}

export function writeWorkspaceFile(path: string, content: string, expectedContent?: string) {
  return invoke<void>("write_workspace_file", {
    path,
    content,
    ...(expectedContent !== undefined ? { expectedContent } : {}),
  });
}
