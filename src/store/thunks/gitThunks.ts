import { createAsyncThunk } from "@reduxjs/toolkit";
import {
  listAllGitChanges,
  readGitHeadFile,
  commitAndPushAll,
  syncWorkspaceOnPiTurnDone,
  syncWorkspaceHarnessChanges,
} from "../../services/git";
import { readWorkspaceFile } from "../../services/workspace";
import type { OpenTab } from "../../types";
import type { RootState } from "../store";
import {
  allReposGitLoadStarted,
  allReposGitStatusLoaded,
  allReposGitStatusRefreshed,
  allReposGitStatusLoadFailed,
  gitDiffLoadStarted,
  gitDiffLoaded,
  gitDiffLoadFailed,
  gitSyncStarted,
  gitSyncSucceeded,
  gitSyncFailed,
} from "../slices/gitSlice";
import { notificationPush, workspaceErrorSet } from "../slices/uiPrefsSlice";
import { selectEligiblePendingGitSyncPaths } from "../selectors/gitSelectors";
import { formatError } from "../../lib/format";

export const loadAllGitStatus = createAsyncThunk<void, { background?: boolean } | undefined>(
  "git/loadAllStatus",
  async (arg, { dispatch }) => {
    // Background refreshes (file-watcher triggered) skip the loading flag so the
    // diff panel does not blink on every file save. Explicit user refreshes and
    // post-commit reloads still show the spinner.
    if (!arg?.background) {
      dispatch(allReposGitLoadStarted());
    }
    try {
      const nextStatus = await listAllGitChanges();
      if (arg?.background) {
        dispatch(allReposGitStatusRefreshed(nextStatus));
      } else {
        dispatch(allReposGitStatusLoaded(nextStatus));
      }
      dispatch(workspaceErrorSet(null));
    } catch (error) {
      const msg = formatError(error, "load all git status");
      dispatch(allReposGitStatusLoadFailed());
      dispatch(workspaceErrorSet(msg));
    }
  },
);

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

export const flushPendingGitSync = createAsyncThunk<void, { sessionId: string }>(
  "git/flushPendingGitSync",
  async ({ sessionId }, { dispatch, getState }) => {
    const state = getState() as RootState;
    if (state.git.isGitSyncRunning) return;

    const pendingPaths = selectEligiblePendingGitSyncPaths(state);
    if (pendingPaths.length === 0) return;

    dispatch(gitSyncStarted({ attemptedAt: Date.now() }));
    try {
      const message = await syncWorkspaceOnPiTurnDone(
        state.uiPrefs.autoCommitEnabled,
        pendingPaths,
      );
      dispatch(gitSyncSucceeded({ paths: pendingPaths }));
      if (message.startsWith("⚠️")) {
        dispatch(
          notificationPush({
            id: `pi-git-sync:${sessionId}:${Date.now()}`,
            type: "warning",
            message,
          }),
        );
      }
      await dispatch(loadAllGitStatus({ background: true }));
    } catch (error) {
      dispatch(gitSyncFailed());
      const message = error instanceof Error ? error.message : String(error);
      dispatch(
        notificationPush({
          id: `pi-git-sync:${sessionId}:${Date.now()}`,
          type: "error",
          message: `Pi git sync failed: ${message}`,
        }),
      );
      await dispatch(loadAllGitStatus({ background: true }));
    }
  },
);

export const runHarnessGitCleanup = createAsyncThunk<void, { reasonPath: string }>(
  "git/runHarnessCleanup",
  async ({ reasonPath }, { dispatch, getState }) => {
    const state = getState() as RootState;
    if (state.git.isGitSyncRunning) return;

    dispatch(gitSyncStarted({ attemptedAt: Date.now() }));
    try {
      const message = await syncWorkspaceHarnessChanges();
      dispatch(gitSyncSucceeded({ paths: [] }));
      if (message.startsWith("⚠️")) {
        dispatch(
          notificationPush({
            id: `harness-git-cleanup:${Date.now()}`,
            type: "warning",
            message,
          }),
        );
      }
      await dispatch(loadAllGitStatus({ background: true }));
    } catch (error) {
      dispatch(gitSyncFailed());
      const message = error instanceof Error ? error.message : String(error);
      dispatch(
        notificationPush({
          id: `harness-git-cleanup:${Date.now()}`,
          type: "error",
          message: `Harness git cleanup failed after ${reasonPath}: ${message}`,
        }),
      );
      await dispatch(loadAllGitStatus({ background: true }));
    }
  },
);

export const commitAndPushRepo = createAsyncThunk<string, string>(
  "git/commitAndPushRepo",
  async (path, { dispatch, getState }) => {
    const result = await commitAndPushAll(path, "wip: commit all uncommitted files");
    await dispatch(loadAllGitStatus());

    const state = getState() as RootState;
    const selectedDiffPath = state.git.selectedDiffPath;
    if (selectedDiffPath) {
      const openTabs = Object.values(state.tabs.byId);
      await dispatch(loadDiff({ path: selectedDiffPath, openTabs }));
    }
    return result;
  },
);
