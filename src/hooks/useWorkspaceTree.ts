import type { Dispatch, RefObject, SetStateAction } from "react";
import type { FileTreeEntry, OpenTab, ProjectTreeNode, SidebarView, WorkspaceSummary } from "../types";
import { buildAncestorPaths, findTaskForPath } from "../parsers";
import { readWorkspaceDirectory, scanCurrentWorkspace } from "../services/workspace";
import type { TreeApi } from "react-arborist";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import {
  workspaceLoaded, summaryRefreshed,
  directoryLoaded, directoryLoadStarted,
  directoryToggled, expandedPathsSet,
} from "../store/slices/workspaceSlice";
import type { RootState } from "../store/store";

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
  const dispatch = useAppDispatch();
  const workspace = useAppSelector((s: RootState) => s.workspace.summary);
  const directoryEntries = useAppSelector((s: RootState) => s.workspace.directoryEntries);
  const expandedPaths = useAppSelector((s: RootState) => s.workspace.expandedPaths);
  const loadingDirectories = useAppSelector((s: RootState) => s.workspace.loadingDirectories);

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
      dispatch(workspaceLoaded(summary));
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
      dispatch(summaryRefreshed(summary));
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
    const state = (useAppSelector as unknown as { deps?: unknown[] });
    // Re-read Redux state for current values
    // eslint-disable-next-line react-hooks/rules-of-hooks
    const currentEntries = (window as unknown as Record<string, unknown>).__storeState as Record<string, FileTreeEntry[]> ?? {};
    if (!forceRefresh && (directoryEntries[path] || loadingDirectories.includes(path))) return;
    if (!silent) dispatch(directoryLoadStarted(path));
    try {
      const entries = await readWorkspaceDirectory(path);
      // Compare with current Redux state to avoid no-op dispatches
      // We re-read from store for the latest state
      dispatch(directoryLoaded({ path, entries }));
    } catch (error) {
      setWorkspaceError(`Failed to read directory ${path}: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      // Loading state cleared by directoryLoaded reducer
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
      dispatch(expandedPathsSet(expandedPaths.filter((item) => item !== path)));
      return;
    }
    await ensureDirectoryLoaded(path);
    dispatch(directoryToggled(path));
  }

  async function revealFileInProjectBrowser(filePath: string) {
    if (!workspace) return;
    setSidebarView("project");
    const ancestorPaths = buildAncestorPaths(workspace.root, filePath);
    for (const ancestorPath of ancestorPaths.slice(0, -1)) {
      await ensureDirectoryLoaded(ancestorPath);
    }
    dispatch(expandedPathsSet([...new Set([...expandedPaths, ...ancestorPaths.slice(1, -1)])]));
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
    directoryEntries,
    expandedPaths,
    setExpandedPaths: (paths: string[]) => dispatch(expandedPathsSet(paths)),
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
