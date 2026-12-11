import { createAsyncThunk } from "@reduxjs/toolkit";
import type { AppDispatch, RootState } from "../../../store/store";
import type { WorkspaceSummary } from "../../../types";
import {
  scanCurrentWorkspace,
  refreshWorkspaceSummaryPaths,
  readWorkspaceDirectory,
  workspaceDirectoryMissing,
} from "../../../services/workspace";
import { buildAncestorPaths } from "../model/project-tree";
import { applyWorkspaceSummaryPatch } from "../model/summaryPatch";
import {
  isScratchPath,
  isWorkspaceBrowserVisible,
  visibleWorkspaceDirectories,
} from "../domain/visibleDirectories";
import {
  workspaceLoaded,
  summaryRefreshed,
  summaryPatched,
  directoryLoaded,
  directoryLoadStarted,
  directoryLoadFinished,
  directoryUnavailable,
  filesRefreshStateChanged,
  expandedPathsSet,
  directoryExpandedStateSynced,
  projectSelectedPathSet,
} from "./workspaceSlice";
import { userSelectionCleared } from "./selectionSlice";
import { workspaceErrorSet, workspaceBrowserRevealed } from "../../../store/slices/uiPrefsSlice";
import { formatError } from "../../../lib/format";

type SummaryReadScope = {
  root: string | undefined;
  directoryGeneration: number;
  latestFull: number;
  full: Promise<unknown> | null;
  patch: Promise<unknown> | null;
};

const summaryReads = new WeakMap<() => unknown, SummaryReadScope>();

function summaryReadScope(getState: () => unknown) {
  const { summary, directoryGeneration } = (getState() as RootState).workspace;
  let scope = summaryReads.get(getState);
  if (!scope || scope.root !== summary?.root || scope.directoryGeneration !== directoryGeneration) {
    scope = { root: summary?.root, directoryGeneration, latestFull: 0, full: null, patch: null };
    summaryReads.set(getState, scope);
  }
  return scope;
}

async function loadWorkspaceSummary(
  summary: WorkspaceSummary,
  dispatch: AppDispatch,
  getState: () => unknown,
) {
  summaryReads.delete(getState);
  dispatch(workspaceLoaded(summary));
  dispatch(userSelectionCleared());
  dispatch(workspaceErrorSet(null));
  await dispatch(ensureDirectoryLoaded({ path: summary.root, forceRefresh: true }));
}

export const loadWorkspaceFromCurrentDirectory = createAsyncThunk<
  void,
  void,
  { dispatch: AppDispatch }
>("workspace/loadFromCurrentDirectory", async (_unused, { dispatch, getState }) => {
  const scope = summaryReadScope(getState);
  try {
    const summary = await scanCurrentWorkspace();
    if (summaryReadScope(getState) === scope)
      await loadWorkspaceSummary(summary, dispatch, getState);
  } catch (error) {
    if (summaryReadScope(getState) === scope)
      dispatch(workspaceErrorSet(formatError(error, "load workspace")));
  }
});

export const hydrateSelectedWorkspace = createAsyncThunk<
  void,
  WorkspaceSummary,
  { dispatch: AppDispatch }
>("workspace/hydrateSelectedWorkspace", async (summary, { dispatch, getState }) => {
  await loadWorkspaceSummary(summary, dispatch, getState);
});

export const refreshWorkspaceSummary = createAsyncThunk<WorkspaceSummary | null, string[] | void>(
  "workspace/refreshSummary",
  async (freshTaskPaths, { dispatch, getState }) => {
    const scope = summaryReadScope(getState);
    const generation = ++scope.latestFull;
    const current = () => summaryReadScope(getState) === scope && generation === scope.latestFull;
    const pendingPatch = scope.patch;
    const read = (async () => {
      if (pendingPatch) await pendingPatch;
      if (!current()) return null;
      try {
        const summary = await scanCurrentWorkspace(freshTaskPaths || undefined);
        if (!current()) return null;
        dispatch(summaryRefreshed(summary));
        dispatch(workspaceErrorSet(null));
        return summary ?? null;
      } catch (error) {
        if (current()) dispatch(workspaceErrorSet(formatError(error, "refresh workspace summary")));
        return null;
      }
    })();
    scope.full = read;
    const result = await read;
    if (scope.full === read) scope.full = null;
    return result;
  },
);

export const refreshWatchedWorkspaceSummary = createAsyncThunk<
  void,
  { root: string; paths: string[] | null }
>("workspace/refreshWatchedSummary", async ({ root, paths }, { dispatch, getState }) => {
  const scope = summaryReadScope(getState);
  if (scope.root !== root) return;
  const current = () => summaryReadScope(getState) === scope;
  const priorReads = [scope.full, scope.patch].filter((read) => read !== null);
  const read = (async () => {
    if (priorReads.length) await Promise.all(priorReads);
    if (!current()) return;
    try {
      const patch = paths ? await refreshWorkspaceSummaryPaths(root, paths) : null;
      if (!current()) return;
      const prior = (getState() as RootState).workspace.summary;
      const next = prior && patch ? applyWorkspaceSummaryPatch(prior, patch) : null;
      if (next) {
        if (next !== prior) dispatch(summaryPatched(next));
      } else {
        const summary = await scanCurrentWorkspace();
        if (!current() || summary.root !== root) return;
        dispatch(summaryRefreshed(summary));
      }
      dispatch(workspaceErrorSet(null));
    } catch (error) {
      if (current()) dispatch(workspaceErrorSet(formatError(error, "refresh workspace summary")));
    }
  })();
  scope.patch = read;
  await read;
  if (scope.patch === read) scope.patch = null;
});

const directoryReads = new WeakMap<
  object,
  Map<
    string,
    {
      dirty: boolean;
      promise: Promise<void>;
      current: () => boolean;
      physicalOnly: boolean;
      visibleOnly: boolean;
      observationSignal?: AbortSignal;
    }
  >
>();

async function isConfirmedMissingScratchDirectory(root: string, path: string): Promise<boolean> {
  try {
    return (await workspaceDirectoryMissing(root, path)) === true;
  } catch {
    return false;
  }
}

export const ensureDirectoryLoaded = createAsyncThunk<
  void,
  {
    path: string;
    forceRefresh?: boolean;
    silent?: boolean;
    visibleOnly?: boolean;
    physicalOnly?: boolean;
    observationSignal?: AbortSignal;
  }
>(
  "workspace/ensureDirectoryLoaded",
  async (
    {
      path,
      forceRefresh = false,
      silent = false,
      visibleOnly = false,
      physicalOnly = false,
      observationSignal,
    },
    { dispatch, getState },
  ) => {
    const state = getState() as RootState;
    const root = state.workspace.summary?.root;
    if (!root || (path !== root && !path.startsWith(`${root}/`))) return;
    const generation = state.workspace.directoryGeneration;
    const current = () => {
      const fresh = getState() as RootState;
      return (
        !observationSignal?.aborted &&
        fresh.workspace.summary?.root === root &&
        fresh.workspace.directoryGeneration === generation &&
        (!visibleOnly ||
          (isWorkspaceBrowserVisible(fresh) &&
            (path === root || visibleWorkspaceDirectories(fresh).includes(path))))
      );
    };
    if (!current()) return;
    let reads = directoryReads.get(getState);
    if (!reads) {
      reads = new Map();
      directoryReads.set(getState, reads);
    }
    const key = JSON.stringify([root, generation, path]);
    const active = reads.get(key);
    if (active) {
      if (forceRefresh) {
        active.dirty = true;
        active.current = current;
        active.physicalOnly ||= physicalOnly || isScratchPath(root, path);
        active.visibleOnly = visibleOnly;
        active.observationSignal = observationSignal;
      }
      await active.promise;
      return;
    }
    if (!forceRefresh && state.workspace.directoryEntries[path]) return;
    const read = {
      dirty: false,
      promise: Promise.resolve(),
      current,
      physicalOnly: physicalOnly || (forceRefresh && isScratchPath(root, path)),
      visibleOnly,
      observationSignal,
    };
    reads.set(key, read);
    if (!silent) dispatch(directoryLoadStarted(path));
    const pendingReads = reads;
    read.promise = (async () => {
      try {
        do {
          read.dirty = false;
          if (!read.current()) break;
          try {
            const entries = await readWorkspaceDirectory(path, read.physicalOnly);
            if (read.current()) dispatch(directoryLoaded({ path, entries }));
          } catch (error) {
            if (!read.current()) break;
            if (read.physicalOnly) dispatch(directoryUnavailable({ path, removed: false }));
            const missing =
              isScratchPath(root, path) && (await isConfirmedMissingScratchDirectory(root, path));
            if (!read.current()) break;
            if (missing) {
              const parent = path.slice(0, path.lastIndexOf("/"));
              await dispatch(
                ensureDirectoryLoaded({
                  path: parent,
                  forceRefresh: true,
                  physicalOnly: true,
                  visibleOnly: read.visibleOnly,
                  observationSignal: read.observationSignal,
                }),
              );
            } else dispatch(workspaceErrorSet(formatError(error, `read directory ${path}`)));
          }
        } while (read.dirty && read.current());
      } finally {
        pendingReads.delete(key);
        const fresh = getState() as RootState;
        if (
          fresh.workspace.summary?.root === root &&
          fresh.workspace.directoryGeneration === generation
        )
          dispatch(directoryLoadFinished(path));
      }
    })();
    await read.promise;
  },
);

export const refreshWorkspaceFiles = createAsyncThunk<void, void>(
  "workspace/refreshFiles",
  async (_unused, { dispatch, getState }) => {
    const state = getState() as RootState;
    const root = state.workspace.summary?.root;
    if (!root || state.workspace.filesRefreshing) return;
    const generation = state.workspace.directoryGeneration;
    dispatch(filesRefreshStateChanged(true));
    dispatch(workspaceErrorSet(null));
    try {
      for (const path of [root, ...visibleWorkspaceDirectories(state)]) {
        const fresh = getState() as RootState;
        if (
          fresh.workspace.summary?.root !== root ||
          fresh.workspace.directoryGeneration !== generation
        )
          return;
        if (path !== root && !visibleWorkspaceDirectories(fresh).includes(path)) continue;
        await dispatch(ensureDirectoryLoaded({ path, forceRefresh: true, physicalOnly: true }));
      }
    } finally {
      const fresh = getState() as RootState;
      if (
        fresh.workspace.summary?.root === root &&
        fresh.workspace.directoryGeneration === generation
      )
        dispatch(filesRefreshStateChanged(false));
    }
  },
);

export const revealFileInProjectBrowser = createAsyncThunk<void, { filePath: string }>(
  "workspace/revealFileInProjectBrowser",
  async ({ filePath }, { dispatch, getState }) => {
    const state = getState() as RootState;
    const workspace = state.workspace.summary;
    if (!workspace) return;

    dispatch(workspaceBrowserRevealed());

    const ancestorPaths = buildAncestorPaths(workspace.root, filePath);
    for (const ancestorPath of ancestorPaths.slice(0, -1)) {
      await dispatch(ensureDirectoryLoaded({ path: ancestorPath })).unwrap();
    }

    const freshState = getState() as RootState;
    const currentExpanded = freshState.workspace.expandedPaths;
    const newPaths = [...new Set([...currentExpanded, ...ancestorPaths.slice(1, -1)])];
    dispatch(expandedPathsSet(newPaths));
    dispatch(projectSelectedPathSet(filePath));
  },
);

export const syncDirectoryOpenState = createAsyncThunk<void, { path: string; isOpen: boolean }>(
  "workspace/syncDirectoryOpenState",
  async ({ path, isOpen }, { dispatch, getState }) => {
    const state = getState() as RootState;
    const root = state.workspace.summary?.root;
    dispatch(directoryExpandedStateSynced({ path, isOpen }));
    if (isOpen && root) {
      const scratch = isScratchPath(root, path);
      await dispatch(
        ensureDirectoryLoaded({
          path,
          forceRefresh: scratch,
          physicalOnly: scratch,
          visibleOnly: scratch,
        }),
      ).unwrap();
    }
  },
);
