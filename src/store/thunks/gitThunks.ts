import { createAsyncThunk } from "@reduxjs/toolkit";
import { listGitChanges, readGitHeadFile, commitAndPushAll } from "../../services/git";
import { readWorkspaceFile } from "../../services/workspace";
import type { OpenTab } from "../../types";
import type { RootState } from "../store";
import {
  gitLoadStarted,
  gitStatusLoaded,
  gitStatusLoadFailed,
  gitDiffLoadStarted,
  gitDiffLoaded,
  gitDiffLoadFailed,
} from "../slices/gitSlice";
import { workspaceErrorSet } from "../slices/uiPrefsSlice";
import { formatError } from "../../lib/formatError";

// loadGitStatus — fetch git status for a path and update the store

export const loadGitStatus = createAsyncThunk<void, string>(
  "git/loadStatus",
  async (path, { dispatch }) => {
    dispatch(gitLoadStarted());
    try {
      const nextStatus = await listGitChanges(path);
      dispatch(gitStatusLoaded(nextStatus));
      dispatch(workspaceErrorSet(null));
    } catch (_error) {
      dispatch(gitStatusLoadFailed());
    }
  },
);

// loadDiff — fetch diff content (HEAD vs working tree) for a file

export const loadDiff = createAsyncThunk<void, { path: string; openTabs?: OpenTab[] }>(
  "git/loadDiff",
  async ({ path, openTabs = [] }, { dispatch }) => {
    dispatch(gitDiffLoadStarted(path));
    try {
      const openProjectTab = openTabs.find(
        (tab) => tab.path === path && tab.kind === "project-file",
      );
      const isDirty = openProjectTab?.isDirty ?? false;

      const [headResult, workingResult] = await Promise.allSettled([
        readGitHeadFile(path),
        readWorkspaceFile(path),
      ]);

      const original = headResult.status === "fulfilled" ? (headResult.value ?? "") : "";
      const modified =
        workingResult.status === "fulfilled"
          ? workingResult.value
          : (openProjectTab?.savedContent ?? "");

      const notices: string[] = [];
      if (isDirty) notices.push("Unsaved editor changes are not included in this diff yet.");
      if (headResult.status === "fulfilled" && headResult.value === null)
        notices.push("New file — no HEAD version yet.");
      if (workingResult.status === "rejected")
        notices.push("File missing in working tree — showing deletion against HEAD.");

      dispatch(gitDiffLoaded({ path, original, modified }));
      if (notices.length > 0) {
        dispatch(gitDiffLoadFailed(notices.join(" ")));
      }
      dispatch(workspaceErrorSet(null));
    } catch (error) {
      const msg = formatError(error, `load diff for ${path}`);
      dispatch(gitDiffLoadFailed(msg));
      dispatch(workspaceErrorSet(msg));
    }
  },
);

// commitAndPushAllFromWorkspace — commit + push all changed files from the
// workspace root (or current git-context path). Dispatched by Sidebar's
// commit-and-push button after useCommitAndPushAction wraps it with UI state.

export const commitAndPushAllFromWorkspace = createAsyncThunk<string, void>(
  "git/commitAndPushAllFromWorkspace",
  async (_, { dispatch, getState }) => {
    const state = getState() as RootState;
    const workspace = state.workspace.summary;
    const activeTabId = state.tabs.activeTabId;
    const activeTab = activeTabId ? state.tabs.byId[activeTabId] : undefined;
    const gitContextPath =
      activeTab?.kind === "project-file" ? activeTab.path : (workspace?.root ?? null);
    if (!gitContextPath) throw new Error("No git repo in context.");

    const result = await commitAndPushAll(gitContextPath, "wip: commit all uncommitted files");
    await dispatch(loadGitStatus(gitContextPath));
    const selectedDiffPath = state.git.selectedDiffPath;
    if (selectedDiffPath) {
      const openTabs = Object.values(state.tabs.byId);
      await dispatch(loadDiff({ path: selectedDiffPath, openTabs }));
    }
    return result;
  },
);

// refreshGitStatusForWorkspace — refresh git status for the workspace root.
// Dispatched by Sidebar's refresh-git-status button.

export const refreshGitStatusForWorkspace = createAsyncThunk<void, void>(
  "git/refreshStatusForWorkspace",
  async (_, { dispatch, getState }) => {
    const state = getState() as RootState;
    const workspace = state.workspace.summary;
    if (!workspace?.root) return;
    await dispatch(loadGitStatus(workspace.root));
  },
);
