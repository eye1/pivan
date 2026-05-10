import { createAsyncThunk } from "@reduxjs/toolkit";
import { listGitChanges, readGitHeadFile } from "../../services/git";
import { readWorkspaceFile } from "../../services/workspace";
import type { OpenTab } from "../../types";
import {
  gitLoadStarted, gitStatusLoaded, gitStatusLoadFailed,
  gitDiffLoadStarted, gitDiffLoaded, gitDiffLoadFailed,
} from "../slices/gitSlice";
import { workspaceErrorSet } from "../slices/uiPrefsSlice";

// ---------------------------------------------------------------------------
// loadGitStatus — fetch git status for a path and update the store
// ---------------------------------------------------------------------------

export const loadGitStatus = createAsyncThunk<
  void,
  string
>("git/loadStatus", async (path, { dispatch }) => {
  dispatch(gitLoadStarted());
  try {
    const nextStatus = await listGitChanges(path);
    dispatch(gitStatusLoaded(nextStatus));
    dispatch(workspaceErrorSet(null));
  } catch (error) {
    dispatch(gitStatusLoadFailed());
    dispatch(workspaceErrorSet(
      `Failed to inspect git changes: ${error instanceof Error ? error.message : String(error)}`,
    ));
  }
});

// ---------------------------------------------------------------------------
// loadDiff — fetch diff content (HEAD vs working tree) for a file
// ---------------------------------------------------------------------------

export const loadDiff = createAsyncThunk<
  void,
  { path: string; openTabs?: OpenTab[] }
>("git/loadDiff", async ({ path, openTabs = [] }, { dispatch }) => {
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
    const modified = workingResult.status === "fulfilled"
      ? workingResult.value
      : (openProjectTab?.savedContent ?? "");

    const notices: string[] = [];
    if (isDirty) notices.push("Unsaved editor changes are not included in this diff yet.");
    if (headResult.status === "fulfilled" && headResult.value === null) notices.push("New file — no HEAD version yet.");
    if (workingResult.status === "rejected") notices.push("File missing in working tree — showing deletion against HEAD.");

    dispatch(gitDiffLoaded({ path, original, modified }));
    if (notices.length > 0) {
      dispatch(gitDiffLoadFailed(notices.join(" ")));
    }
    dispatch(workspaceErrorSet(null));
  } catch (error) {
    dispatch(gitDiffLoadFailed(
      `Failed to load diff for ${path}: ${error instanceof Error ? error.message : String(error)}`,
    ));
    dispatch(workspaceErrorSet(
      `Failed to load diff for ${path}: ${error instanceof Error ? error.message : String(error)}`,
    ));
  }
});
