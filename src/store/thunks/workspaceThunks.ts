import { createAsyncThunk } from "@reduxjs/toolkit";
import type { RootState } from "../store";
import type { WorkspaceSummary } from "../../types";
import { scanCurrentWorkspace, readWorkspaceDirectory } from "../../services/workspace";
import { buildAncestorPaths } from "../../parsers";
import {
  workspaceLoaded,
  summaryRefreshed,
  directoryLoaded,
  directoryLoadStarted,
  expandedPathsSet,
  directoryToggled,
  directoryExpandedStateSynced,
  projectSelectedPathSet,
} from "../slices/workspaceSlice";
import { userSelectionCleared } from "../slices/selectionSlice";
import { workspaceErrorSet, sidebarViewChanged } from "../slices/uiPrefsSlice";
import { formatError } from "../../lib/formatError";

export const loadWorkspaceFromCurrentDirectory = createAsyncThunk<void, void>(
  "workspace/loadFromCurrentDirectory",
  async (_unused, { dispatch }) => {
    try {
      const summary = await scanCurrentWorkspace();
      dispatch(workspaceLoaded(summary));
      dispatch(userSelectionCleared());
      dispatch(workspaceErrorSet(null));
      dispatch(directoryLoadStarted(summary.root));
      try {
        const entries = await readWorkspaceDirectory(summary.root);
        dispatch(directoryLoaded({ path: summary.root, entries }));
      } catch (error) {
        dispatch(workspaceErrorSet(formatError(error, "read root directory")));
      }
    } catch (error) {
      dispatch(workspaceErrorSet(formatError(error, "load workspace")));
    }
  },
);

export const refreshWorkspaceSummary = createAsyncThunk<WorkspaceSummary | null, void>(
  "workspace/refreshSummary",
  async (_unused, { dispatch }) => {
    try {
      const summary = await scanCurrentWorkspace();
      dispatch(summaryRefreshed(summary));
      dispatch(workspaceErrorSet(null));
      return summary ?? null;
    } catch (error) {
      dispatch(workspaceErrorSet(formatError(error, "refresh workspace summary")));
      return null;
    }
  },
);

export const ensureDirectoryLoaded = createAsyncThunk<
  void,
  { path: string; forceRefresh?: boolean; silent?: boolean }
>(
  "workspace/ensureDirectoryLoaded",
  async ({ path, forceRefresh = false, silent = false }, { dispatch, getState }) => {
    const state = getState() as RootState;
    const { directoryEntries, loadingDirectories } = state.workspace;

    if (!forceRefresh && (directoryEntries[path] || loadingDirectories.includes(path))) return;

    if (!silent) dispatch(directoryLoadStarted(path));
    try {
      const entries = await readWorkspaceDirectory(path);
      dispatch(directoryLoaded({ path, entries }));
    } catch (error) {
      dispatch(workspaceErrorSet(formatError(error, `read directory ${path}`)));
    }
  },
);

export const refreshProjectTree = createAsyncThunk<void, { silent?: boolean }>(
  "workspace/refreshProjectTree",
  async ({ silent = false }, { dispatch, getState }) => {
    const state = getState() as RootState;
    const workspace = state.workspace.summary;
    const expandedPaths = state.workspace.expandedPaths;

    if (!workspace) return;
    const refreshPaths = [
      workspace.root,
      ...expandedPaths.filter((path) => path !== workspace.root),
    ];
    for (const path of refreshPaths) {
      await dispatch(ensureDirectoryLoaded({ path, forceRefresh: true, silent })).unwrap();
    }
  },
);

export const revealFileInProjectBrowser = createAsyncThunk<
  void,
  { filePath: string }
>(
  "workspace/revealFileInProjectBrowser",
  async ({ filePath }, { dispatch, getState }) => {
    const state = getState() as RootState;
    const workspace = state.workspace.summary;
    if (!workspace) return;

    dispatch(sidebarViewChanged("project"));

    const ancestorPaths = buildAncestorPaths(workspace.root, filePath);
    for (const ancestorPath of ancestorPaths.slice(0, -1)) {
      await dispatch(ensureDirectoryLoaded({ path: ancestorPath })).unwrap();
    }

    // Re-read state after awaits — it may have changed.
    const freshState = getState() as RootState;
    const currentExpanded = freshState.workspace.expandedPaths;
    const newPaths = [...new Set([...currentExpanded, ...ancestorPaths.slice(1, -1)])];
    dispatch(expandedPathsSet(newPaths));
    dispatch(projectSelectedPathSet(filePath));
  },
);

export const revealTaskPathInProjectBrowser = createAsyncThunk<
  void,
  { taskPath: string | null }
>("workspace/revealTaskPath", async ({ taskPath }, { dispatch }) => {
  if (taskPath) {
    await dispatch(revealFileInProjectBrowser({ filePath: taskPath })).unwrap();
  }
});

// toggleDirectory — expand or collapse a directory node in the project tree.
// Dispatched by Sidebar's project tree panel when a directory is clicked.

export const toggleDirectory = createAsyncThunk<void, { path: string }>(
  "workspace/toggleDirectory",
  async ({ path }, { dispatch, getState }) => {
    const state = getState() as RootState;
    const expandedPaths = state.workspace.expandedPaths;
    const isExpanded = expandedPaths.includes(path);
    if (isExpanded) {
      dispatch(expandedPathsSet(expandedPaths.filter((item) => item !== path)));
      return;
    }
    await dispatch(ensureDirectoryLoaded({ path })).unwrap();
    dispatch(directoryToggled(path));
  },
);

export const syncDirectoryOpenState = createAsyncThunk<
  void,
  { path: string; isOpen: boolean }
>(
  "workspace/syncDirectoryOpenState",
  async ({ path, isOpen }, { dispatch, getState }) => {
    if (isOpen) {
      const state = getState() as RootState;
      const alreadyHas =
        state.workspace.directoryEntries[path] ||
        state.workspace.loadingDirectories.includes(path);
      if (!alreadyHas) {
        await dispatch(ensureDirectoryLoaded({ path })).unwrap();
      }
    }
    dispatch(directoryExpandedStateSynced({ path, isOpen }));
  },
);
