import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import type {
  FileSearchResult,
  FileTreeEntry,
  PrerequisiteCheckReport,
  PrerequisiteCheckResult,
  PivanWorktreeRootInfo,
  WorkspaceClonePlan,
  WorkspaceCloneResult,
  WorkspaceScaffoldPlan,
  WorkspaceSetupState,
  WorkspaceSummary,
  WorkspaceValidationResult,
} from "../types";

interface MemoryProcessBucket {
  count: number;
}

interface MemoryFootprintBucket {
  count: number;
  totalKb: number | null;
  largestKb: number | null;
}

interface MemoryProcessSummary {
  pid: number;
  ppid: number;
  footprintKb: number | null;
  processIdentity: string | null;
  elapsedSeconds: number | null;
  stat: string;
  commandBasename: string;
}

interface MemoryProcessDetails {
  webContent: MemoryProcessSummary[];
  webKitGpu: MemoryProcessSummary[];
  webKitNetworking: MemoryProcessSummary[];
  directPiChildren: MemoryProcessSummary[];
  otherDirectChildren: MemoryProcessSummary[];
  defunctDirectChildren: MemoryProcessSummary[];
}

export interface MemorySnapshot {
  appPid: number;
  appIdentity: string | null;
  attributionStatus: string;
  sampleId: string | null;
  measuredAtMs: number | null;
  webContentCount: number;
  webContent: MemoryProcessBucket;
  webKitGpu: MemoryProcessBucket;
  webKitNetworking: MemoryProcessBucket;
  directPiChildren: MemoryProcessBucket;
  defunctDirectPiChildren: number;
  otherDirectChildren: MemoryProcessBucket;
  processes: MemoryProcessDetails;
  footprintStatus: string;
  footprintError: string | null;
  footprintTotalKb: number | null;
  appFootprintKb: number | null;
  webContentFootprint: MemoryFootprintBucket;
  webKitGpuFootprint: MemoryFootprintBucket;
  webKitNetworkingFootprint: MemoryFootprintBucket;
  footprintAgeMs: number | null;
  footprintDurationMs: number | null;
  primaryFootprintStatus?: string;
  primaryFootprintError?: string | null;
  primaryFootprintDurationMs?: number | null;
  diagnosticFootprintStatus?: string;
  diagnosticFootprintError?: string | null;
  diagnosticFootprintDurationMs?: number | null;
}

export interface StalePiChildCleanupResult {
  inspectedPids: number[];
  candidatePids: number[];
  signaledPids: number[];
  remainingPids: number[];
  beforeCount: number;
  signaledCount: number;
  remainingCount: number;
}

export function getMemorySnapshot() {
  return invoke<MemorySnapshot>("get_memory_snapshot");
}

export function cleanupStalePiRpcChildren(expectedPids: number[]) {
  return invoke<StalePiChildCleanupResult>("cleanup_stale_pi_rpc_children", { expectedPids });
}

export function scanCurrentWorkspace() {
  return invoke<WorkspaceSummary>("scan_current_workspace");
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

export function resetWorkspaceAndRestart() {
  return invoke<void>("reset_workspace_and_restart");
}

export function restartAppForMemoryReclaim() {
  return invoke<void>("restart_app_for_memory_reclaim");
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

export function runPrerequisiteChecks(workspacePath?: string) {
  return invoke<PrerequisiteCheckReport>("run_prerequisite_checks", { workspacePath });
}

export function runGithubAuthSetupGit(confirmed: boolean) {
  return invoke<PrerequisiteCheckResult>("run_github_auth_setup_git", { confirmed });
}

export function readWorkspaceDirectory(path: string) {
  return invoke<FileTreeEntry[]>("read_workspace_directory", { path });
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

export function openWorkspacePathInDefaultApp(path: string) {
  return invoke<void>("open_workspace_path_in_default_app", { path });
}

export function readWorkspaceFile(path: string) {
  return invoke<string>("read_workspace_file", { path });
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
