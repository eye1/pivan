import { invoke, listen } from "./nativeTransport";
import type { WorkspaceGitBackgroundSnapshot } from "../shared/gitBackground";
import type {
  MultiRepoGitStatus,
  GitComparison,
  GitComparisonEntry,
  GitComparisonContent,
} from "../shared/git";

export function observeGitComparison(
  root: string,
  base: string,
  refreshTarget: boolean,
  part?: "branch",
) {
  return invoke<GitComparison>("observe_git_comparison", {
    root,
    base,
    refreshTarget,
    ...(part ? { part } : {}),
  });
}
export function observeLocalGitComparison(root: string, base: string) {
  return invoke<GitComparison>("observe_git_comparison", {
    root,
    base,
    refreshTarget: false,
    part: "local",
  });
}
export function readGitComparisonFile(comparison: GitComparison, entry: GitComparisonEntry) {
  return invoke<GitComparisonContent>("read_git_comparison_file", { comparison, entry });
}
import type { GitPreview } from "../types/gitPreview";
import type { WorkspaceAutoSyncPreference } from "../shared/workspaceAutoSync";

export function readGitImage(path: string) {
  return invoke<GitPreview>("read_git_image", { path });
}

export function listAllGitChanges(includeClean = false) {
  return invoke<MultiRepoGitStatus>("list_all_git_changes", { includeClean });
}

export function readGitHeadFile(path: string) {
  return invoke<string | null>("read_git_head_file", { path });
}

export function readGitWorkingTreeFile(path: string) {
  return invoke<string>("read_git_working_tree_file", { path });
}

export function resolveGitHubUrl(path: string) {
  return invoke<string | null>("resolve_git_hub_url", { path });
}

export function commitAndPushAll(path: string, message?: string) {
  return invoke<string>("commit_and_push_all", { path, message });
}

export function commitAndPushSelected(path: string, selectedPaths: string[], message: string) {
  return invoke<string>("commit_and_push_selected", { path, selectedPaths, message });
}

export function getWorkspaceAutoSync(workspaceRoot: string) {
  return invoke<WorkspaceAutoSyncPreference>("get_workspace_auto_sync", { workspaceRoot });
}

export function setWorkspaceAutoSync(workspaceRoot: string, enabled: boolean) {
  return invoke<WorkspaceAutoSyncPreference>("set_workspace_auto_sync", { workspaceRoot, enabled });
}

export function syncWorkspaceOnPiStart(request: WorkspaceAutoSyncPreference) {
  return invoke<string>("sync_workspace_on_pi_start", { request });
}

export function syncWorkspaceOnPiTurnDone(
  pendingPaths: string[],
  request: WorkspaceAutoSyncPreference,
) {
  return invoke<string>("sync_workspace_on_pi_turn_done", { pendingPaths, request });
}

export function getWorkspaceGitBackground() {
  return invoke<WorkspaceGitBackgroundSnapshot>("get_workspace_git_background");
}

export async function subscribeWorkspaceGitBackground(
  receive: (snapshot: WorkspaceGitBackgroundSnapshot) => void,
): Promise<() => void> {
  let disposed = false;
  const unlisten = await listen<WorkspaceGitBackgroundSnapshot>(
    "workspace-git-background",
    (event) => {
      if (!disposed) receive(event.payload);
    },
  );
  return () => {
    if (disposed) return;
    disposed = true;
    unlisten();
  };
}

export function syncWorkspaceHarnessChanges(request: WorkspaceAutoSyncPreference) {
  return invoke<string>("sync_workspace_harness_changes", { request });
}

export function observeChangeSize(root: string, base: string) {
  return invoke<unknown>("observe_change_size", { root, base });
}
