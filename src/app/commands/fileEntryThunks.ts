import { createAsyncThunk } from "@reduxjs/toolkit";
import {
  createSourceEntry,
  deleteSourceEntry,
  inspectSourceWorktree,
  removeSourceWorktree,
} from "../../services/sourceBrowser";
import {
  loadSourceDirectory,
  ensureDirectoryLoaded,
  refreshSources,
} from "../../features/workspace";
import { sourceBrowserSlice } from "../../features/workspace/state/sourceBrowserSlice";
import type { RootState, AppDispatch } from "../../store/store";
import {
  createWorkspaceDirectory,
  createWorkspaceFile,
  deleteWorkspaceEntry,
} from "../../services/workspace";
import { normalizeNewFileName } from "../../parsers/path-helpers";
import { formatError } from "../../lib/format";
import { workspaceErrorSet } from "../../store/slices/uiPrefsSlice";
import {
  userTabClosed,
  userTabActivated,
  worktreeBuffersRetained,
} from "../../features/editor/state/tabsSlice";
import { gitDiffPathSelected } from "../../features/git/state/gitSlice";
import {
  createEntryRequestSet,
  deleteEntryRequestSet,
  worktreeRequestUpdated,
} from "../../features/workspace/state/modalSlice";
import {
  expandedPathsSet,
  projectSelectedPathSet,
} from "../../features/workspace/state/workspaceSlice";
import { openFile } from "../../features/editor/commands";
import { selectOpenTabs } from "../../features/editor/state/tabsSelectors";

/** Explicit user gesture only; no background retention event can close tabs. */
export const worktreeRemoval = createAsyncThunk<
  void,
  "inspect" | "remove",
  { state: RootState; dispatch: AppDispatch }
>("modal/worktreeRemoval", async (operation, { dispatch, getState }) => {
  const state = getState();
  const request = state.modal.removeWorktreeRequest;
  if (!request || request.operation !== "idle" || request.result?.state === "removed") return;
  const { id, workspace, checkout, generation } = request;
  const current = () =>
    getState().modal.removeWorktreeRequest?.id === id &&
    getState().sourceBrowser.workspaceRoot === workspace;
  const matches = (path: string) => path === checkout.path || path.startsWith(`${checkout.path}/`);
  const update = (error: string | null) => {
    const result = getState().modal.removeWorktreeRequest?.result;
    // Failed/refused checks must never retain old destructive eligibility.
    dispatch(
      worktreeRequestUpdated({
        id,
        operation: "idle",
        error,
        result: result?.state === "removed" ? result : null,
      }),
    );
  };
  const identityValid = (latest: RootState) =>
    latest.sourceBrowser.generation === generation &&
    latest.sourceBrowser.catalog.some(
      (c) =>
        c.path === checkout.path && c.kind === "worktree" && c.repository === checkout.repository,
    );
  if (!identityValid(state)) {
    update("Source identity changed. Close this dialog and refresh Sources.");
    return;
  }
  if (
    operation === "remove" &&
    (request.error ||
      request.result?.state !== "eligible" ||
      !request.result.token ||
      request.result.workspace !== workspace ||
      request.result.checkout !== checkout.path ||
      request.result.repository !== checkout.repository)
  )
    return;
  dispatch(
    worktreeRequestUpdated({
      id,
      operation: operation === "inspect" ? "checking" : "removing",
      error: null,
      // Retain verified identity for display during removal, never during a fresh check.
      result: operation === "remove" ? request.result : null,
    }),
  );
  try {
    const result =
      operation === "inspect"
        ? await inspectSourceWorktree(workspace, checkout.path)
        : await removeSourceWorktree(
            workspace,
            checkout.path,
            request.result!.token,
            "discard-worktree",
          );
    if (!current()) return;
    if (
      result.workspace !== workspace ||
      result.checkout !== checkout.path ||
      ((result.repository || result.state === "eligible" || result.state === "removed") &&
        result.repository !== checkout.repository)
    )
      throw new Error("Unexpected lifecycle result identity; reconcile before retrying.");
    if (operation === "inspect" && !identityValid(getState())) {
      update("Source identity changed. Close this dialog and refresh Sources.");
      return;
    }
    dispatch(worktreeRequestUpdated({ id, operation: "idle", result }));
    if (result.state !== "removed") return;
    dispatch(sourceBrowserSlice.actions.worktreeRemoved(checkout.path));
    const latest = getState();
    // Preserve every matching buffer, including saves that settled while Git ran.
    dispatch(worktreeBuffersRetained(checkout.path));
    // Do not activate another workspace/task/session or an unrelated tab.
    if (latest.git.selectedDiffPath && matches(latest.git.selectedDiffPath))
      dispatch(gitDiffPathSelected(""));
    await dispatch(refreshSources());
    if (current() && Object.keys(getState().sourceBrowser.errors).length)
      update("Worktree was removed, but Sources refresh failed. Refresh Sources to reconcile.");
  } catch (error) {
    if (current())
      update(formatError(error, "worktree lifecycle; reconcile effects before retrying"));
  }
});

/**
 * Create a file or directory entry in the workspace.
 *
 * Reads the create request from `state.modal.createEntryRequest`.
 * Tree selection after creation is dispatched to Redux (projectSelectedPathSet)
 * — the ProjectTreePanel useEffect syncs it to react-arborist.
 */
export const createEntry = createAsyncThunk<void, void, { state: RootState }>(
  "modal/createEntry",
  async (_unused, { dispatch, getState }) => {
    const state = getState() as RootState;
    const request = state.modal.createEntryRequest;
    if (!request) return;

    const { parentPath, kind, value, sourceCheckout } = request;
    const trimmedValue = value.trim();
    if (!trimmedValue) {
      dispatch(
        workspaceErrorSet(
          `Please enter a ${kind === "directory" ? "folder" : `.${kind} file`} name.`,
        ),
      );
      return;
    }

    try {
      if (sourceCheckout) {
        const name = kind === "directory" ? trimmedValue : normalizeNewFileName(trimmedValue, kind);
        if (!name) throw new Error("Please enter a file name.");
        const createdPath = await createSourceEntry(
          sourceCheckout,
          parentPath,
          name,
          kind === "directory",
        );
        await dispatch(loadSourceDirectory({ path: parentPath, checkout: sourceCheckout }));
        dispatch(sourceBrowserSlice.actions.expansionChanged({ path: parentPath, open: true }));
        dispatch(sourceBrowserSlice.actions.selectionChanged(createdPath));
        if (kind !== "directory")
          await dispatch(
            openFile({ path: createdPath, source: "project", sourceCheckout }),
          ).unwrap();
      } else if (kind === "directory") {
        const createdPath = await createWorkspaceDirectory(parentPath, trimmedValue);
        await dispatch(ensureDirectoryLoaded({ path: parentPath, forceRefresh: true })).unwrap();
        const current = state.workspace.expandedPaths;
        if (!current.includes(parentPath)) {
          dispatch(expandedPathsSet([...current, parentPath]));
        }
        dispatch(projectSelectedPathSet(createdPath));
      } else {
        const normalizedName = normalizeNewFileName(trimmedValue, kind);
        if (!normalizedName) {
          dispatch(workspaceErrorSet(`Please enter a .${kind} file name.`));
          return;
        }
        const createdPath = await createWorkspaceFile(parentPath, normalizedName, "");
        await dispatch(ensureDirectoryLoaded({ path: parentPath, forceRefresh: true })).unwrap();
        const current = state.workspace.expandedPaths;
        if (!current.includes(parentPath)) {
          dispatch(expandedPathsSet([...current, parentPath]));
        }
        await dispatch(openFile({ path: createdPath, source: "project" })).unwrap();
      }
      dispatch(workspaceErrorSet(null));
      dispatch(createEntryRequestSet(null));
    } catch (error) {
      dispatch(
        workspaceErrorSet(
          formatError(
            error,
            kind === "directory"
              ? `create folder in ${parentPath}`
              : `create .${kind} file in ${parentPath}`,
          ),
        ),
      );
    }
  },
);

/**
 * Delete a file or directory entry from the workspace.
 *
 * Reads the delete request from `state.modal.deleteEntryRequest`.
 * No non-serializable arguments required — everything comes from Redux state.
 */
export const deleteEntry = createAsyncThunk<void, void, { state: RootState }>(
  "modal/deleteEntry",
  async (_, { dispatch, getState }) => {
    const state = getState() as RootState;
    const request = state.modal.deleteEntryRequest;
    if (!request) return;

    const { parentPath, targetPath, kind, sourceCheckout } = request;
    try {
      if (sourceCheckout) {
        await deleteSourceEntry(sourceCheckout, targetPath);
        dispatch(sourceBrowserSlice.actions.entryRemoved(targetPath));
        await dispatch(loadSourceDirectory({ path: parentPath, checkout: sourceCheckout }));
      } else {
        await deleteWorkspaceEntry(targetPath);
        await dispatch(ensureDirectoryLoaded({ path: parentPath, forceRefresh: true })).unwrap();
      }

      const appTabs = selectOpenTabs(state);
      const tabsToClose = appTabs.filter(
        (tab) => tab.path === targetPath || tab.path.startsWith(`${targetPath}/`),
      );
      const closedIds = new Set(tabsToClose.map((t) => t.id));
      for (const tab of tabsToClose) {
        dispatch(userTabClosed(tab.id));
      }

      const activeTabId = state.tabs.activeTabId;
      if (activeTabId && closedIds.has(activeTabId)) {
        const remaining = appTabs.filter((t) => !closedIds.has(t.id));
        dispatch(userTabActivated(remaining[remaining.length - 1]?.id ?? null));
      }

      const selectedDiffPath = state.git.selectedDiffPath;
      if (
        selectedDiffPath &&
        (selectedDiffPath === targetPath || selectedDiffPath.startsWith(`${targetPath}/`))
      ) {
        dispatch(gitDiffPathSelected(""));
      }

      dispatch(workspaceErrorSet(null));
      dispatch(deleteEntryRequestSet(null));
    } catch (error) {
      dispatch(
        workspaceErrorSet(
          formatError(error, `delete ${kind === "directory" ? "folder" : "file"} ${targetPath}`),
        ),
      );
    }
  },
);
