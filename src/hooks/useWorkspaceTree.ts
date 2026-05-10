import { useCallback } from "react";
import type { RefObject } from "react";
import type { ProjectTreeNode } from "../types";
import type { TreeApi } from "react-arborist";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import {
  directoryToggled, expandedPathsSet,
} from "../store/slices/workspaceSlice";
import type { RootState } from "../store/store";
import {
  loadWorkspaceFromCurrentDirectory,
  refreshWorkspaceSummary,
  ensureDirectoryLoaded,
  refreshProjectTree,
  revealFileInProjectBrowser,
  revealTaskPathInProjectBrowser,
} from "../store/thunks/workspaceThunks";

// ---------------------------------------------------------------------------
// useWorkspaceTree — thin facade: selectors + thunk-bound dispatchers.
// No setter parameters. No setState adapters.
// ---------------------------------------------------------------------------

export function useWorkspaceTree({
  projectTreeRef,
}: {
  projectTreeRef: RefObject<TreeApi<ProjectTreeNode> | null>;
}) {
  const dispatch = useAppDispatch();
  const workspace = useAppSelector((s: RootState) => s.workspace.summary);
  const directoryEntries = useAppSelector((s: RootState) => s.workspace.directoryEntries);
  const expandedPaths = useAppSelector((s: RootState) => s.workspace.expandedPaths);
  const loadingDirectories = useAppSelector((s: RootState) => s.workspace.loadingDirectories);

  // Thunk-bound dispatchers
  const loadWorkspace = useCallback(() =>
    dispatch(loadWorkspaceFromCurrentDirectory()), [dispatch]);

  const refreshSummary = useCallback(async () => {
    const result = await dispatch(refreshWorkspaceSummary()).unwrap().catch(() => null);
    return result;
  }, [dispatch]);

  const ensureDir = useCallback((path: string, force = false, silent = false) =>
    dispatch(ensureDirectoryLoaded({ path, forceRefresh: force, silent })), [dispatch]);

  const refreshTree = useCallback((silent = false) =>
    dispatch(refreshProjectTree({ silent })), [dispatch]);

  const toggleDir = useCallback(async (path: string) => {
    const isExpanded = expandedPaths.includes(path);
    if (isExpanded) {
      dispatch(expandedPathsSet(expandedPaths.filter((item) => item !== path)));
      return;
    }
    await dispatch(ensureDirectoryLoaded({ path })).unwrap();
    dispatch(directoryToggled(path));
  }, [dispatch, expandedPaths]);

  const revealFile = useCallback((filePath: string) =>
    dispatch(revealFileInProjectBrowser({ filePath, projectTreeRef })), [dispatch, projectTreeRef]);

  const revealTask = useCallback((taskPath: string | null) =>
    dispatch(revealTaskPathInProjectBrowser({ taskPath, projectTreeRef })), [dispatch, projectTreeRef]);

  return {
    workspace,
    directoryEntries,
    expandedPaths,
    setExpandedPaths: useCallback((action: React.SetStateAction<string[]>) => {
      const resolved = typeof action === "function" ? action(expandedPaths) : action;
      dispatch(expandedPathsSet(resolved));
    }, [dispatch, expandedPaths]),
    loadingDirectories,
    loadWorkspaceFromCurrentDirectory: loadWorkspace,
    refreshWorkspaceSummary: refreshSummary,
    ensureDirectoryLoaded: ensureDir,
    refreshProjectTree: refreshTree,
    toggleDirectory: toggleDir,
    revealFileInProjectBrowser: revealFile,
    revealTaskPathInProjectBrowser: revealTask,
  };
}
