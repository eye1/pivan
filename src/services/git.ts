import { invoke } from "@tauri-apps/api/core";
import type { MultiRepoGitStatus } from "../types";

export function listAllGitChanges() {
  return invoke<MultiRepoGitStatus>("list_all_git_changes");
}

export function readGitHeadFile(path: string) {
  return invoke<string | null>("read_git_head_file", { path });
}

export function resolveGitHubUrl(path: string) {
  return invoke<string | null>("resolve_git_hub_url", { path });
}

export function commitAndPushAll(path: string, message?: string) {
  return invoke<string>("commit_and_push_all", { path, message });
}

export function syncWorkspaceOnPiStart() {
  return invoke<string>("sync_workspace_on_pi_start");
}

export function syncWorkspaceOnPiTurnDone(autoCommitEnabled: boolean, pendingPaths: string[]) {
  return invoke<string>("sync_workspace_on_pi_turn_done", { autoCommitEnabled, pendingPaths });
}

export function syncWorkspaceHarnessChanges() {
  return invoke<string>("sync_workspace_harness_changes");
}
