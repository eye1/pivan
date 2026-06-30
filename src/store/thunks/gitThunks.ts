import { createAsyncThunk } from "@reduxjs/toolkit";
import {
  listAllGitChanges,
  readGitHeadFile,
  commitAndPushAll,
  commitAndPushSelected,
  syncWorkspaceOnPiStart,
  syncWorkspaceOnPiTurnDone,
  syncWorkspaceHarnessChanges,
} from "../../services/git";
import { readWorkspaceFile } from "../../services/workspace";
import type { OpenTab } from "../../types";
import type { AppDispatch, RootState } from "../store";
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
import { notificationDismiss, notificationPush, workspaceErrorSet } from "../slices/uiPrefsSlice";
import {
  networkAvailabilityCleared,
  networkUnavailableDetected,
} from "../slices/networkAvailabilitySlice";
import { selectEligiblePendingGitSyncPaths } from "../selectors/gitSelectors";
import { formatError } from "../../lib/format";
import { classifyNetworkFailure } from "../../lib/networkAvailability";
import { isNativePiGitSyncEnabled } from "../../lib/nativeGitSync";
import { tracePerformance } from "../../lib/performanceTrace";
import { markNativeGitSyncAttempt } from "../harnessGitRefreshScheduler";
import { refreshWorkspaceSummary } from "./workspaceThunks";

const GIT_STATUS_THROTTLE_MS = 10_000;
const HARNESS_CLEANUP_TRANSIENT_INFO_AUTO_DISMISS_MS = 8_000;
const PI_TURN_DONE_GIT_SYNC_TRANSIENT_INFO_AUTO_DISMISS_MS = 8_000;
const HARNESS_CLEANUP_INDEX_LOCK_INFO_MESSAGE =
  "Another Git process is holding .git/index.lock during harness cleanup. RepoHub will retry automatically; no action is needed unless this keeps happening.";
const HARNESS_CLEANUP_UNPUSHED_COMMITS_INFO_MESSAGE =
  "The primary RepoHub checkout has an unpushed local commit, so harness cleanup paused before moving main. RepoHub will retry automatically; no action is needed unless this keeps happening.";
const HARNESS_CLEANUP_DIRTY_REBASE_EXHAUSTED_FAILURES = 3;
const HARNESS_CLEANUP_DIRTY_REBASE_EXHAUSTED_MESSAGE =
  "Scheduled harness cleanup is still blocked because the primary RepoHub checkout has local changes and Git refused to rebase. RepoHub retried the cleanup several times and will keep retrying; commit or move the local changes, or wait for the condition to clear, then retry sync.";
const PI_TURN_DONE_DIRTY_REBASE_INFO_MESSAGE =
  "The primary RepoHub checkout is temporarily busy with local changes, so Pi git sync paused. RepoHub will retry automatically; no action is needed unless this keeps happening.";
let gitStatusScanInFlight = false;
let gitStatusScanRerunRequested = false;
let lastGitStatusScanStartedAt = Number.NEGATIVE_INFINITY;
let scheduledGitStatusScan: ReturnType<typeof setTimeout> | null = null;

type HarnessCleanupTransientKind = "index-lock" | "unpushed-commits" | "dirty-rebase";
type NativePiTurnDoneGitSyncTransientKind = "dirty-rebase";

interface HarnessCleanupTransientEpisode {
  kind: HarnessCleanupTransientKind;
  consecutiveFailures: number;
  noticeShown: boolean;
}

interface NativePiTurnDoneGitSyncTransientEpisode {
  kind: NativePiTurnDoneGitSyncTransientKind;
  consecutiveFailures: number;
  noticeShown: boolean;
  noticeId: string | null;
}

let harnessCleanupTransientEpisode: HarnessCleanupTransientEpisode | null = null;
let nativePiTurnDoneGitSyncTransientEpisode: NativePiTurnDoneGitSyncTransientEpisode | null = null;

function resetHarnessCleanupTransientEpisode() {
  harnessCleanupTransientEpisode = null;
}

function resetNativePiTurnDoneGitSyncTransientEpisode(
  dispatch?: (action: ReturnType<typeof notificationDismiss>) => void,
) {
  const noticeId = nativePiTurnDoneGitSyncTransientEpisode?.noticeId;
  if (noticeId && dispatch) {
    dispatch(notificationDismiss(noticeId));
  }
  nativePiTurnDoneGitSyncTransientEpisode = null;
}

function classifyDirtyRebaseRefusal(error: unknown): "dirty-rebase" | null {
  const rawMessage = error instanceof Error ? error.message : String(error);
  const normalizedMessage = rawMessage.replace(/\\/g, "/").toLowerCase();
  const isPullRebaseRefusal =
    normalizedMessage.includes("cannot pull with rebase") ||
    normalizedMessage.includes("cannot rebase");
  const hasDirtyWorktreeReason =
    normalizedMessage.includes("unstaged changes") ||
    normalizedMessage.includes("uncommitted changes") ||
    normalizedMessage.includes("your index contains uncommitted changes");
  return isPullRebaseRefusal && hasDirtyWorktreeReason ? "dirty-rebase" : null;
}

function classifyHarnessCleanupTransientError(error: unknown): HarnessCleanupTransientKind | null {
  const rawMessage = error instanceof Error ? error.message : String(error);
  const normalizedMessage = rawMessage.replace(/\\/g, "/").toLowerCase();
  if (
    normalizedMessage.includes("unable to create") &&
    normalizedMessage.includes(".git/index.lock") &&
    normalizedMessage.includes("file exists")
  ) {
    return "index-lock";
  }
  if (
    normalizedMessage.includes("primary checkout has") &&
    normalizedMessage.includes("unpushed commit") &&
    normalizedMessage.includes("refusing to move main before harness sync")
  ) {
    return "unpushed-commits";
  }
  return classifyDirtyRebaseRefusal(error);
}

function classifyNativePiTurnDoneGitSyncTransientError(
  error: unknown,
): NativePiTurnDoneGitSyncTransientKind | null {
  return classifyDirtyRebaseRefusal(error);
}

export const loadAllGitStatus = createAsyncThunk<
  void,
  { background?: boolean; throttle?: boolean } | undefined
>("git/loadAllStatus", async (arg, { dispatch }) => {
  const initialBackground = Boolean(arg?.background);
  const shouldThrottle = Boolean(arg?.throttle);
  if (!shouldThrottle && scheduledGitStatusScan !== null) {
    clearTimeout(scheduledGitStatusScan);
    scheduledGitStatusScan = null;
  }

  if (shouldThrottle) {
    const now = Date.now();
    const remainingMs = lastGitStatusScanStartedAt + GIT_STATUS_THROTTLE_MS - now;
    if (remainingMs > 0) {
      if (scheduledGitStatusScan === null) {
        tracePerformance("gitStatusThrottled", { delayMs: remainingMs });
        scheduledGitStatusScan = setTimeout(() => {
          scheduledGitStatusScan = null;
          void dispatch(loadAllGitStatus({ background: true, throttle: true }));
        }, remainingMs);
      } else {
        tracePerformance("gitStatusThrottleCoalesced", { delayMs: remainingMs });
      }
      return;
    }
  }

  if (gitStatusScanInFlight) {
    gitStatusScanRerunRequested = true;
    tracePerformance("gitStatusCoalesced", { background: initialBackground });
    return;
  }

  // Background refreshes (file-watcher triggered) skip the loading flag so the
  // diff panel does not blink on every file save. Explicit user refreshes and
  // post-commit reloads still show the spinner.
  if (!initialBackground) {
    dispatch(allReposGitLoadStarted());
  }

  gitStatusScanInFlight = true;
  let scanCount = 0;
  try {
    do {
      gitStatusScanRerunRequested = false;
      const scanBackground = initialBackground || scanCount > 0;
      scanCount += 1;
      lastGitStatusScanStartedAt = Date.now();
      const startedAt = performance.now();
      tracePerformance("gitStatusStart", {
        background: scanBackground,
        throttled: shouldThrottle,
      });
      const nextStatus = await listAllGitChanges();
      tracePerformance("gitStatusEnd", {
        background: scanBackground,
        durationMs: Math.round(performance.now() - startedAt),
        repoCount: nextStatus.length,
        fileCount: nextStatus.reduce((total, repo) => total + repo.files.length, 0),
      });
      if (scanBackground) {
        dispatch(allReposGitStatusRefreshed(nextStatus));
      } else {
        dispatch(allReposGitStatusLoaded(nextStatus));
      }
      dispatch(workspaceErrorSet(null));
    } while (gitStatusScanRerunRequested);
  } catch (error) {
    const msg = formatError(error, "load all git status");
    dispatch(allReposGitStatusLoadFailed());
    dispatch(workspaceErrorSet(msg));
  } finally {
    gitStatusScanInFlight = false;
    gitStatusScanRerunRequested = false;
  }
});

export const loadDiff = createAsyncThunk<void, { path: string; openTabs?: OpenTab[] }>(
  "git/loadDiff",
  async ({ path, openTabs = [] }, { dispatch }) => {
    dispatch(gitDiffLoadStarted(path));
    try {
      const startedAt = performance.now();
      tracePerformance("gitDiffStart", { path });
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

      tracePerformance("gitDiffEnd", {
        path,
        durationMs: Math.round(performance.now() - startedAt),
        originalLen: original?.length ?? 0,
        modifiedLen: modified?.length ?? 0,
      });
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
    if (!isNativePiGitSyncEnabled()) return;

    const state = getState() as RootState;
    if (state.git.lastGitSyncAttemptAt === null) {
      resetNativePiTurnDoneGitSyncTransientEpisode(dispatch);
    }
    if (state.git.isGitSyncRunning) return;

    const pendingPaths = selectEligiblePendingGitSyncPaths(state);
    if (pendingPaths.length === 0) return;

    markNativeGitSyncAttempt();
    dispatch(gitSyncStarted({ attemptedAt: Date.now() }));
    try {
      const startedAt = performance.now();
      tracePerformance("gitSyncStart", {
        sessionId,
        pathCount: pendingPaths.length,
      });
      const message = await syncWorkspaceOnPiTurnDone(pendingPaths);
      tracePerformance("gitSyncEnd", {
        sessionId,
        durationMs: Math.round(performance.now() - startedAt),
        pathCount: pendingPaths.length,
        ok: true,
      });
      dispatch(gitSyncSucceeded({ paths: pendingPaths }));
      dispatch(networkAvailabilityCleared({ checkedAt: Date.now() }));
      resetNativePiTurnDoneGitSyncTransientEpisode(dispatch);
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
      tracePerformance("gitSyncEnd", {
        sessionId,
        pathCount: pendingPaths.length,
        ok: false,
      });
      dispatch(gitSyncFailed());
      const message = error instanceof Error ? error.message : String(error);
      const transientKind = classifyNativePiTurnDoneGitSyncTransientError(error);
      if (transientKind !== null) {
        if (nativePiTurnDoneGitSyncTransientEpisode?.kind === transientKind) {
          nativePiTurnDoneGitSyncTransientEpisode.consecutiveFailures += 1;
        } else {
          nativePiTurnDoneGitSyncTransientEpisode = {
            kind: transientKind,
            consecutiveFailures: 1,
            noticeShown: false,
            noticeId: null,
          };
        }
        const episode = nativePiTurnDoneGitSyncTransientEpisode;
        if (episode.consecutiveFailures >= 2 && !episode.noticeShown) {
          const noticeId = `pi-git-sync:${transientKind}:${sessionId}:${Date.now()}`;
          episode.noticeShown = true;
          episode.noticeId = noticeId;
          dispatch(
            notificationPush({
              id: noticeId,
              type: "info",
              message: PI_TURN_DONE_DIRTY_REBASE_INFO_MESSAGE,
              autoDismissMs: PI_TURN_DONE_GIT_SYNC_TRANSIENT_INFO_AUTO_DISMISS_MS,
            }),
          );
        }
      } else {
        const networkFailure = classifyNetworkFailure(error);
        if (networkFailure) {
          resetNativePiTurnDoneGitSyncTransientEpisode(dispatch);
          dispatch(
            networkUnavailableDetected({
              classification: networkFailure,
              sourceAction: "Pi git sync",
            }),
          );
        } else {
          resetNativePiTurnDoneGitSyncTransientEpisode(dispatch);
          dispatch(
            notificationPush({
              id: `pi-git-sync:${sessionId}:${Date.now()}`,
              type: "error",
              message: `Pi git sync failed: ${message}`,
            }),
          );
        }
      }
      await dispatch(loadAllGitStatus({ background: true }));
    }
  },
);

export const runHarnessGitCleanup = createAsyncThunk<void, { reasonPath: string }>(
  "git/runHarnessCleanup",
  async ({ reasonPath }, { dispatch, getState }) => {
    if (!isNativePiGitSyncEnabled()) return;

    const state = getState() as RootState;
    if (state.git.lastGitSyncAttemptAt === null) {
      resetHarnessCleanupTransientEpisode();
    }
    if (state.git.isGitSyncRunning) return;

    markNativeGitSyncAttempt();
    dispatch(gitSyncStarted({ attemptedAt: Date.now() }));
    try {
      const startedAt = performance.now();
      tracePerformance("harnessGitCleanupStart", { reasonPath });
      const cleanupMessage = await syncWorkspaceHarnessChanges();
      const pullMessage = await syncWorkspaceOnPiStart();
      tracePerformance("harnessGitCleanupEnd", {
        reasonPath,
        durationMs: Math.round(performance.now() - startedAt),
        ok: true,
      });
      dispatch(gitSyncSucceeded({ paths: [] }));
      dispatch(networkAvailabilityCleared({ checkedAt: Date.now() }));
      resetHarnessCleanupTransientEpisode();
      [cleanupMessage, pullMessage]
        .filter((message) => message.startsWith("⚠️"))
        .forEach((message) => {
          dispatch(
            notificationPush({
              id: `harness-git-cleanup:${Date.now()}`,
              type: "warning",
              message,
            }),
          );
        });
      await dispatch(refreshWorkspaceSummary())
        .unwrap()
        .catch(() => null);
      await dispatch(loadAllGitStatus({ background: true }));
    } catch (error) {
      tracePerformance("harnessGitCleanupEnd", { reasonPath, ok: false });
      dispatch(gitSyncFailed());
      const message = error instanceof Error ? error.message : String(error);
      const transientKind = classifyHarnessCleanupTransientError(error);
      const isScheduledDirtyRebase =
        transientKind === "dirty-rebase" && reasonPath === "scheduled-refresh";
      const shouldHandleAsTransient =
        transientKind !== null && (transientKind !== "dirty-rebase" || isScheduledDirtyRebase);
      if (shouldHandleAsTransient) {
        if (harnessCleanupTransientEpisode?.kind === transientKind) {
          harnessCleanupTransientEpisode.consecutiveFailures += 1;
        } else {
          harnessCleanupTransientEpisode = {
            kind: transientKind,
            consecutiveFailures: 1,
            noticeShown: false,
          };
        }
        const episode = harnessCleanupTransientEpisode;
        if (transientKind === "dirty-rebase") {
          if (
            episode.consecutiveFailures >= HARNESS_CLEANUP_DIRTY_REBASE_EXHAUSTED_FAILURES &&
            !episode.noticeShown
          ) {
            episode.noticeShown = true;
            dispatch(
              notificationPush({
                id: `harness-git-cleanup:${transientKind}:${Date.now()}`,
                type: "error",
                message: HARNESS_CLEANUP_DIRTY_REBASE_EXHAUSTED_MESSAGE,
              }),
            );
          }
        } else if (episode.consecutiveFailures >= 2 && !episode.noticeShown) {
          episode.noticeShown = true;
          dispatch(
            notificationPush({
              id: `harness-git-cleanup:${transientKind}:${Date.now()}`,
              type: "info",
              message:
                transientKind === "index-lock"
                  ? HARNESS_CLEANUP_INDEX_LOCK_INFO_MESSAGE
                  : HARNESS_CLEANUP_UNPUSHED_COMMITS_INFO_MESSAGE,
              autoDismissMs: HARNESS_CLEANUP_TRANSIENT_INFO_AUTO_DISMISS_MS,
            }),
          );
        }
      } else {
        const networkFailure = classifyNetworkFailure(error);
        if (networkFailure) {
          resetHarnessCleanupTransientEpisode();
          dispatch(
            networkUnavailableDetected({
              classification: networkFailure,
              sourceAction: `harness git cleanup after ${reasonPath}`,
            }),
          );
        } else {
          resetHarnessCleanupTransientEpisode();
          dispatch(
            notificationPush({
              id: `harness-git-cleanup:${Date.now()}`,
              type: "error",
              message: `Harness git cleanup failed after ${reasonPath}: ${message}`,
            }),
          );
        }
      }
      await dispatch(loadAllGitStatus({ background: true }));
    }
  },
);

async function refreshGitStatusAndSelectedDiff(
  dispatch: AppDispatch,
  getState: () => unknown,
): Promise<void> {
  await dispatch(loadAllGitStatus());

  const state = getState() as RootState;
  const selectedDiffPath = state.git.selectedDiffPath;
  if (selectedDiffPath) {
    const openTabs = Object.values(state.tabs.byId);
    await dispatch(loadDiff({ path: selectedDiffPath, openTabs }));
  }
}

export const commitAndPushRepo = createAsyncThunk<string, string>(
  "git/commitAndPushRepo",
  async (path, { dispatch, getState }) => {
    const result = await commitAndPushAll(path, "wip: commit all uncommitted files");
    await refreshGitStatusAndSelectedDiff(dispatch as AppDispatch, getState);
    return result;
  },
);

export type CommitAndPushSelectedRepoPayload = {
  path: string;
  selectedPaths: string[];
  message: string;
};

export const commitAndPushSelectedRepo = createAsyncThunk<string, CommitAndPushSelectedRepoPayload>(
  "git/commitAndPushSelectedRepo",
  async ({ path, selectedPaths, message }, { dispatch, getState }) => {
    const result = await commitAndPushSelected(path, selectedPaths, message);
    await refreshGitStatusAndSelectedDiff(dispatch as AppDispatch, getState);
    return result;
  },
);
