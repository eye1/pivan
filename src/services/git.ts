import { invoke } from "@tauri-apps/api/core";
import type { GitRepoStatus } from "../types";

export function listGitChanges(path: string) {
  return invoke<GitRepoStatus | null>("list_git_changes", { path });
}

export function readGitHeadFile(path: string) {
  return invoke<string | null>("read_git_head_file", { path });
}

export function gitDiffUnified(path: string, contextLines: number) {
  return invoke<string | null>("git_diff_unified", { path, contextLines });
}

export function resolveGitHubUrl(path: string) {
  return invoke<string | null>("resolve_git_hub_url", { path });
}

export function commitAndPushAll(path: string, message?: string) {
  return invoke<string>("commit_and_push_all", { path, message });
}
