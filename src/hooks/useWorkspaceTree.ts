import type { Dispatch, RefObject, SetStateAction } from "react";
import { useState } from "react";
import type { FileTreeEntry, OpenTab, ProjectTreeNode, SidebarView, WorkspaceSummary } from "../types";
import { buildAncestorPaths, findTaskForPath } from "../parsers";
import { readWorkspaceDirectory, scanCurrentWorkspace } from "../services/workspace";
import type { TreeApi } from "react-arborist";

function areDirectoryEntriesEqual(left: FileTreeEntry[] | undefined, right: FileTreeEntry[]) {
  if (!left) return false;
  if (left.length !== right.length) return false;
  return left.every((entry, index) => {
    const other = right[index];
    return Boolean(
      other
      && entry.name === other.name
      && entry.path === other.path
      && entry.isDirectory === other.isDirectory
      && entry.isFile === other.isFile
    );
  });
}

export function useWorkspaceTree({
  projectTreeRef,
  setSidebarView,
  setWorkspaceError,
  setSelectedEpicId,
  setSelectedTaskPath,
  setBrowsedTaskPath,
}: {
  projectTreeRef: RefObject<TreeApi<ProjectTreeNode> | null>;
  setSidebarView: Dispatch<SetStateAction<SidebarView>>;
  setWorkspaceError: Dispatch<SetStateAction<string | null>>;
  setSelectedEpicId: Dispatch<SetStateAction<string | null>>;
  setSelectedTaskPath: Dispatch<SetStateAction<string | null>>;
  setBrowsedTaskPath: Dispatch<SetStateAction<string | null>>;
}) {
  const [workspace, setWorkspace] = useState<WorkspaceSummary | null>(null);
  const [directoryEntries, setDirectoryEntries] = useState<Record<string, FileTreeEntry[]>>({});
  const [expandedPaths, setExpandedPaths] = useState<string[]>([]);
  const [loadingDirectories, setLoadingDirectories] = useState<string[]>([]);

  async function scanWorkspaceSummary() {
    return scanCurrentWorkspace();
  }

  async function loadWorkspaceFromCurrentDirectory(
    setOpenTabs: Dispatch<SetStateAction<OpenTab[]>>,
    setActiveTabId: Dispatch<SetStateAction<string | null>>,
  ) {
    setWorkspaceError(null);
    try {
      const summary = await scanWorkspaceSummary();
      setWorkspace(summary);
      setDirectoryEntries({});
      setExpandedPaths([]);
      setOpenTabs([]);
      setActiveTabId(null);
      localStorage.removeItem("repohub-gui.selected-epic-id");
      localStorage.removeItem("repohub-gui.selected-task-path");
      setSelectedEpicId(null);
      setSelectedTaskPath(null);
      setBrowsedTaskPath(null);
      await ensureDirectoryLoaded(summary.root);
    } catch (error) {
      setWorkspaceError(error instanceof Error ? error.message : String(error));
    }
  }

  async function refreshWorkspaceSummary() {
    setWorkspaceError(null);
    try {
      const summary = await scanWorkspaceSummary();
      setWorkspace(summary);
      setSelectedEpicId((current) => {
        if (current && summary.epics.some((epic) => epic.id === current)) return current;
        return null;
      });
      setSelectedTaskPath((current) => {
        if (current && findTaskForPath(summary, current)) return current;
        return null;
      });
      setBrowsedTaskPath((current) => {
        if (current && findTaskForPath(summary, current)) return current;
        return null;
      });
      return summary;
    } catch (error) {
      setWorkspaceError(error instanceof Error ? error.message : String(error));
      return null;
    }
  }

  async function ensureDirectoryLoaded(path: string, forceRefresh = false, silent = false) {
    if (!forceRefresh && (directoryEntries[path] || loadingDirectories.includes(path))) return;
    if (!silent) setLoadingDirectories((current) => [...current, path]);
    try {
      const entries = await readWorkspaceDirectory(path);
      setDirectoryEntries((current) => {
        if (areDirectoryEntriesEqual(current[path], entries)) {
          return current;
        }
        return { ...current, [path]: entries };
      });
    } catch (error) {
      setWorkspaceError(`Failed to read directory ${path}: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      if (!silent) setLoadingDirectories((current) => current.filter((item) => item !== path));
    }
  }

  async function refreshProjectTree(silent = false) {
    if (!workspace) return;
    const refreshPaths = [workspace.root, ...expandedPaths.filter((path) => path !== workspace.root)];
    for (const path of refreshPaths) {
      await ensureDirectoryLoaded(path, true, silent);
    }
  }

  async function toggleDirectory(path: string) {
    const isExpanded = expandedPaths.includes(path);
    if (isExpanded) {
      setExpandedPaths((current) => current.filter((item) => item !== path));
      return;
    }
    await ensureDirectoryLoaded(path);
    setExpandedPaths((current) => [...current, path]);
  }

  async function revealFileInProjectBrowser(filePath: string) {
    if (!workspace) return;
    setSidebarView("project");
    const ancestorPaths = buildAncestorPaths(workspace.root, filePath);
    for (const ancestorPath of ancestorPaths.slice(0, -1)) {
      await ensureDirectoryLoaded(ancestorPath);
    }
    setExpandedPaths((current) => {
      const next = new Set(current);
      ancestorPaths.slice(1, -1).forEach((path) => next.add(path));
      return [...next];
    });
    ancestorPaths.slice(1, -1).forEach((path) => {
      projectTreeRef.current?.open(path);
    });
    projectTreeRef.current?.select(filePath, { focus: false });
  }

  async function revealTaskPathInProjectBrowser(taskPath: string | null) {
    if (taskPath) {
      await revealFileInProjectBrowser(taskPath);
    }
  }

  return {
    workspace,
    setWorkspace,
    directoryEntries,
    expandedPaths,
    setExpandedPaths,
    loadingDirectories,
    loadWorkspaceFromCurrentDirectory,
    refreshWorkspaceSummary,
    ensureDirectoryLoaded,
    refreshProjectTree,
    toggleDirectory,
    revealFileInProjectBrowser,
    revealTaskPathInProjectBrowser,
  };
}
