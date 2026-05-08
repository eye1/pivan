import type { FileTreeEntry, ProjectTreeNode, WorkspaceSummary } from "../types";
import { joinPath } from "./path-helpers";

// ---------------------------------------------------------------------------
// Project tree helpers
// ---------------------------------------------------------------------------

export function buildProjectTree(
  entries: FileTreeEntry[],
  directoryEntries: Record<string, FileTreeEntry[]>,
): ProjectTreeNode[] {
  return entries.map((entry) => ({
    id: entry.path,
    name: entry.name,
    path: entry.path,
    isDirectory: entry.isDirectory,
    isFile: entry.isFile,
    children: entry.isDirectory ? buildProjectTree(directoryEntries[entry.path] ?? [], directoryEntries) : [],
  }));
}

export function findProjectTreeNode(data: ProjectTreeNode[], id: string): ProjectTreeNode | null {
  for (const node of data) {
    if (node.id === id) return node;
    const childMatch = findProjectTreeNode(node.children, id);
    if (childMatch) return childMatch;
  }
  return null;
}

export function buildAncestorPaths(rootPath: string, targetPath: string) {
  if (!targetPath.startsWith(rootPath)) return [rootPath];

  const relativePath = targetPath.slice(rootPath.length).replace(/^\//, "");
  if (!relativePath) return [rootPath];

  const segments = relativePath.split("/").filter(Boolean);
  const ancestors = [rootPath];
  let currentPath = rootPath;

  for (const segment of segments) {
    currentPath = joinPath(currentPath, segment);
    ancestors.push(currentPath);
  }

  return ancestors;
}

export function findTaskForPath(summary: WorkspaceSummary, taskPath: string) {
  for (const epic of summary.epics) {
    const task = epic.tasks.find((item) => item.path === taskPath);
    if (task) return { epic, task };
  }
  return null;
}

export function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}
