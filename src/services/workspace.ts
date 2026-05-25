import { invoke } from "@tauri-apps/api/core";
import type { FileSearchResult, FileTreeEntry, WorkspaceSummary } from "../types";

export interface MemorySnapshot {
  appPid: number;
  appRssKb: number;
  webContentCount: number;
  webContentTotalRssKb: number;
  webContentLargestRssKb: number;
  totalRssKb: number;
}

export function getMemorySnapshot() {
  return invoke<MemorySnapshot>("get_memory_snapshot");
}

export function scanCurrentWorkspace() {
  return invoke<WorkspaceSummary>("scan_current_workspace");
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

export function writeWorkspaceFile(path: string, content: string) {
  return invoke<void>("write_workspace_file", { path, content });
}
