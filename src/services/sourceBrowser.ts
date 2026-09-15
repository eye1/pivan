import { invoke } from "@tauri-apps/api/core";
import type { FileTreeEntry } from "../types";

export interface SourceCheckout {
  path: string;
  repository: string;
  name: string;
  kind: "primary" | "worktree";
}

export const readSourceCatalog = () =>
  invoke<SourceCheckout[]>("source_browser", { request: { operation: "catalog" } });
export const readSourceDirectory = (checkout: string, path: string) =>
  invoke<FileTreeEntry[]>("source_browser", { request: { operation: "list", checkout, path } });
export const readSourceFile = (checkout: string, path: string, image = false) =>
  invoke<string>("source_browser", { request: { operation: "read", checkout, path, image } });
export const writeSourceFile = (checkout: string, path: string, content: string) =>
  invoke<void>("source_browser", { request: { operation: "write", checkout, path, content } });
export const createSourceEntry = (
  checkout: string,
  path: string,
  name: string,
  directory: boolean,
) =>
  invoke<string>("source_browser", {
    request: { operation: "create", checkout, path, name, directory },
  });
export const deleteSourceEntry = (checkout: string, path: string) =>
  invoke<void>("source_browser", { request: { operation: "delete", checkout, path } });
export const openSourceWithSystemApp = (checkout: string, path: string) =>
  invoke<void>("source_browser", { request: { operation: "open", checkout, path } });
