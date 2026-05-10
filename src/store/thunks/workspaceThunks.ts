import { createAsyncThunk } from "@reduxjs/toolkit";
import type { RootState } from "../store";
import type { WorkspaceSummary } from "../../types";
import { scanCurrentWorkspace, readWorkspaceDirectory } from "../../services/workspace";
import { buildAncestorPaths, findTaskForPath } from "../../parsers";
import {
  workspaceLoaded, summaryRefreshed,
  directoryLoaded, directoryLoadStarted,
  expandedPathsSet,
} from "../slices/workspaceSlice";
import { selectionCleared, epicToggled, taskBrowsed } from "../slices/selectionSlice";
import { workspaceErrorSet, sidebarViewChanged } from "../slices/uiPrefsSlice";

// ---------------------------------------------------------------------------
// loadWorkspaceFromCurrentDirectory — scan workspace, reset state, load root
// ---------------------------------------------------------------------------

export const loadWorkspaceFromCurrentDirectory = createAsyncThunk<
  void,
  void
>("workspace/loadFromCurrentDirectory", async (_unused, { dispatch }) => {
  try {
    const summary = await scanCurrentWorkspace();
    dispatch(workspaceLoaded(summary));
    dispatch(selectionCleared());
    dispatch(workspaceErrorSet(null));
    // Load root directory entries
    dispatch(directoryLoadStarted(summary.root));
    try {
      const entries = await readWorkspaceDirectory(summary.root);
      dispatch(directoryLoaded({ path: summary.root, entries }));
    } catch (error) {
      dispatch(workspaceErrorSet(
        `Failed to read root directory: ${error instanceof Error ? error.message : String(error)}`,
      ));
    }
  } catch (error) {
    dispatch(workspaceErrorSet(error instanceof Error ? error.message : String(error)));
  }
});

// ---------------------------------------------------------------------------
// refreshWorkspaceSummary — re-scan, validate existing selections
// ---------------------------------------------------------------------------

export const refreshWorkspaceSummary = createAsyncThunk<
  WorkspaceSummary | null,
  void
>("workspace/refreshSummary", async (_unused, { dispatch, getState }) => {
  const state = getState() as RootState;
  const selectedEpicId = state.selection.epicId;
  const selectedTaskPath = state.selection.taskPath;
  const browsedTaskPath = state.selection.browsedPath;

  try {
    const summary = await scanCurrentWorkspace();
    dispatch(summaryRefreshed(summary));

    // Validate epic still exists
    dispatch(epicToggled(
      summary.epics.some((epic) => epic.id === selectedEpicId) ? selectedEpicId! : "",
    ));

    // Validate task still exists
    if (selectedTaskPath && !findTaskForPath(summary, selectedTaskPath)) {
      dispatch(taskBrowsed(null));
    }
    if (browsedTaskPath && !findTaskForPath(summary, browsedTaskPath)) {
      dispatch(taskBrowsed(null));
    }

    dispatch(workspaceErrorSet(null));
    return summary ?? null;
  } catch (error) {
    dispatch(workspaceErrorSet(error instanceof Error ? error.message : String(error)));
    return null;
  }
});

// ---------------------------------------------------------------------------
// ensureDirectoryLoaded — load directory entries if not cached
// ---------------------------------------------------------------------------

export const ensureDirectoryLoaded = createAsyncThunk<
  void,
  { path: string; forceRefresh?: boolean; silent?: boolean }
>("workspace/ensureDirectoryLoaded", async ({ path, forceRefresh = false, silent = false }, { dispatch, getState }) => {
  const state = getState() as RootState;
  const { directoryEntries, loadingDirectories } = state.workspace;

  if (!forceRefresh && (directoryEntries[path] || loadingDirectories.includes(path))) return;

  if (!silent) dispatch(directoryLoadStarted(path));
  try {
    const entries = await readWorkspaceDirectory(path);
    dispatch(directoryLoaded({ path, entries }));
  } catch (error) {
    dispatch(workspaceErrorSet(
      `Failed to read directory ${path}: ${error instanceof Error ? error.message : String(error)}`,
    ));
  }
});

// ---------------------------------------------------------------------------
// refreshProjectTree — re-read all expanded directories
// ---------------------------------------------------------------------------

export const refreshProjectTree = createAsyncThunk<
  void,
  { silent?: boolean }
>("workspace/refreshProjectTree", async ({ silent = false }, { dispatch, getState }) => {
  const state = getState() as RootState;
  const workspace = state.workspace.summary;
  const expandedPaths = state.workspace.expandedPaths;

  if (!workspace) return;
  const refreshPaths = [workspace.root, ...expandedPaths.filter((path) => path !== workspace.root)];
  for (const path of refreshPaths) {
    await dispatch(ensureDirectoryLoaded({ path, forceRefresh: true, silent })).unwrap();
  }
});

// ---------------------------------------------------------------------------
// revealFileInProjectBrowser — expand tree to show a file
// ---------------------------------------------------------------------------

export const revealFileInProjectBrowser = createAsyncThunk<
  void,
  { filePath: string; projectTreeRef?: { current: { open: (id: string) => void; select: (id: string, opts?: { focus?: boolean }) => void } | null } | null }
>("workspace/revealFileInProjectBrowser", async ({ filePath, projectTreeRef }, { dispatch, getState }) => {
  const state = getState() as RootState;
  const workspace = state.workspace.summary;
  if (!workspace) return;

  dispatch(sidebarViewChanged("project"));

  const ancestorPaths = buildAncestorPaths(workspace.root, filePath);
  for (const ancestorPath of ancestorPaths.slice(0, -1)) {
    await dispatch(ensureDirectoryLoaded({ path: ancestorPath })).unwrap();
  }

  const currentExpanded = state.workspace.expandedPaths;
  const newPaths = [...new Set([...currentExpanded, ...ancestorPaths.slice(1, -1)])];
  dispatch(expandedPathsSet(newPaths));

  ancestorPaths.slice(1, -1).forEach((path) => {
    projectTreeRef?.current?.open(path);
  });
  projectTreeRef?.current?.select(filePath, { focus: false });
});

// ---------------------------------------------------------------------------
// revealTaskPathInProjectBrowser — convenience wrapper
// ---------------------------------------------------------------------------

export const revealTaskPathInProjectBrowser = createAsyncThunk<
  void,
  { taskPath: string | null; projectTreeRef?: { current: { open: (id: string) => void; select: (id: string, opts?: { focus?: boolean }) => void } | null } | null }
>("workspace/revealTaskPath", async ({ taskPath, projectTreeRef }, { dispatch }) => {
  if (taskPath) {
    await dispatch(revealFileInProjectBrowser({ filePath: taskPath, projectTreeRef })).unwrap();
  }
});
