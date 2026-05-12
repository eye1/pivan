import { createAsyncThunk } from "@reduxjs/toolkit";
import type { RootState } from "../store";
import type { ProjectTreeNode } from "../../types";
import type { TreeApi } from "react-arborist";
import {
  createWorkspaceDirectory,
  createWorkspaceFile,
  deleteWorkspaceEntry,
} from "../../services/workspace";
import { normalizeNewFileName } from "../../parsers";
import { formatError } from "../../lib/formatError";
import { workspaceErrorSet } from "../slices/uiPrefsSlice";
import { userTabClosed, userTabActivated } from "../slices/tabsSlice";
import { gitDiffPathSelected } from "../slices/gitSlice";
import { createEntryRequestSet, deleteEntryRequestSet } from "../slices/modalSlice";
import { expandedPathsSet } from "../slices/workspaceSlice";
import { ensureDirectoryLoaded } from "./workspaceThunks";
import { openFile } from "./tabsThunks";
import { selectOpenTabs } from "../selectors/tabsSelectors";

/**
 * Create a file or directory entry in the workspace.
 *
 * Reads the create request from `state.modal.createEntryRequest`.
 * The `projectTreeRef` argument is a React ref — technically non-serializable
 * but necessary for DOM interaction after creation.
 */
export const createEntry = createAsyncThunk<
  void,
  { projectTreeRef: React.RefObject<TreeApi<ProjectTreeNode> | null> }
>("modal/createEntry", async ({ projectTreeRef }, { dispatch, getState }) => {
  const state = getState() as RootState;
  const request = state.modal.createEntryRequest;
  if (!request) return;

  const { parentPath, kind, value } = request;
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
    if (kind === "directory") {
      const createdPath = await createWorkspaceDirectory(parentPath, trimmedValue);
      await dispatch(ensureDirectoryLoaded({ path: parentPath, forceRefresh: true })).unwrap();
      const current = state.workspace.expandedPaths;
      if (!current.includes(parentPath)) {
        dispatch(expandedPathsSet([...current, parentPath]));
      }
      projectTreeRef.current?.open(parentPath);
      projectTreeRef.current?.select(createdPath, { focus: false });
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
      projectTreeRef.current?.open(parentPath);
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
});

/**
 * Delete a file or directory entry from the workspace.
 *
 * Reads the delete request from `state.modal.deleteEntryRequest`.
 * No non-serializable arguments required — everything comes from Redux state.
 */
export const deleteEntry = createAsyncThunk<void, void>(
  "modal/deleteEntry",
  async (_, { dispatch, getState }) => {
    const state = getState() as RootState;
    const request = state.modal.deleteEntryRequest;
    if (!request) return;

    const { parentPath, targetPath, kind } = request;
    try {
      await deleteWorkspaceEntry(targetPath);
      await dispatch(ensureDirectoryLoaded({ path: parentPath, forceRefresh: true })).unwrap();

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
