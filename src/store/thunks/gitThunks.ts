import { createAsyncThunk } from "@reduxjs/toolkit";
import {
  listAllGitChanges,
  readGitHeadFile,
  readGitImage,
  readGitWorkingTreeFile,
  commitAndPushAll,
  commitAndPushSelected,
  syncWorkspaceOnPiStart,
  syncWorkspaceOnPiTurnDone,
  syncWorkspaceHarnessChanges,
} from "../../services/git";
import type { OpenTab } from "../../types";
import type { AppDispatch, RootState } from "../store";
import type { GitSyncDiagnostic } from "../slices/gitSlice";
import {
  gitInventoryLoadStarted,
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
  gitSyncDiagnosticSet,
} from "../slices/gitSlice";
import { workspaceErrorSet } from "../slices/uiPrefsSlice";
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
const HARNESS_CLEANUP_DIRTY_REBASE_EXHAUSTED_FAILURES = 3;
const HARNESS_CLEANUP_INDEX_LOCK_INFO_MESSAGE =
  "Another Git process is holding .git/index.lock during harness cleanup.";
const HARNESS_CLEANUP_UNPUSHED_COMMITS_INFO_MESSAGE =
  "The primary Pivan checkout has an unpushed local commit, so harness cleanup paused before moving main.";
const HARNESS_CLEANUP_DIRTY_REBASE_EXHAUSTED_MESSAGE =
  "Scheduled harness cleanup is still blocked because the primary Pivan checkout has local changes and Git refused to rebase.";
const PI_TURN_DONE_DIRTY_REBASE_INFO_MESSAGE =
  "The primary Pivan checkout is temporarily busy with local changes, so Pi git sync paused.";
const PI_GIT_SYNC_INDEX_LOCK_INFO_MESSAGE =
  "Another Git process is holding .git/index.lock, so Pi git sync paused.";
let gitStatusScanInFlight = false;
let gitStatusScanRerunRequested = false;
let lastGitStatusScanStartedAt = Number.NEGATIVE_INFINITY;
let scheduledGitStatusScan: ReturnType<typeof setTimeout> | null = null;

type HarnessCleanupTransientKind = "index-lock" | "unpushed-commits" | "dirty-rebase";
type NativePiTurnDoneGitSyncTransientKind = "dirty-rebase" | "index-lock";

interface HarnessCleanupTransientEpisode {
  kind: HarnessCleanupTransientKind;
  consecutiveFailures: number;
  noticeShown: boolean;
}

interface NativePiTurnDoneGitSyncTransientEpisode {
  kind: NativePiTurnDoneGitSyncTransientKind;
  consecutiveFailures: number;
  noticeShown: boolean;
}

let harnessCleanupTransientEpisode: HarnessCleanupTransientEpisode | null = null;
let nativePiTurnDoneGitSyncTransientEpisode: NativePiTurnDoneGitSyncTransientEpisode | null = null;

function resetHarnessCleanupTransientEpisode() {
  harnessCleanupTransientEpisode = null;
}

function resetNativePiTurnDoneGitSyncTransientEpisode() {
  nativePiTurnDoneGitSyncTransientEpisode = null;
}

function normalizedGitErrorMessage(error: unknown): string {
  const rawMessage = error instanceof Error ? error.message : String(error);
  return rawMessage.replace(/\\/g, "/").toLowerCase();
}

function classifyGitIndexLockContention(error: unknown): "index-lock" | null {
  const normalizedMessage = normalizedGitErrorMessage(error);
  return normalizedMessage.includes("unable to create") &&
    normalizedMessage.includes(".git/index.lock") &&
    normalizedMessage.includes("file exists")
    ? "index-lock"
    : null;
}

function classifyDirtyRebaseRefusal(error: unknown): "dirty-rebase" | null {
  const normalizedMessage = normalizedGitErrorMessage(error);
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
  const normalizedMessage = normalizedGitErrorMessage(error);
  if (classifyGitIndexLockContention(error)) {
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
  return classifyGitIndexLockContention(error) ?? classifyDirtyRebaseRefusal(error);
}

function setGitSyncDiagnostic(
  dispatch: (action: ReturnType<typeof gitSyncDiagnosticSet>) => void,
  diagnostic: Omit<GitSyncDiagnostic, "updatedAt">,
) {
  dispatch(gitSyncDiagnosticSet({ ...diagnostic, updatedAt: Date.now() }));
}

export const loadAllGitStatus = createAsyncThunk<
  void,
  { background?: boolean; throttle?: boolean } | undefined
>("git/loadAllStatus", async (arg, { dispatch, getState }) => {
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
  let scanGeneration = (getState() as RootState).git.workspaceGeneration;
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
      scanGeneration = (getState() as RootState).git.workspaceGeneration;
      dispatch(gitInventoryLoadStarted());
      const nextStatus = await listAllGitChanges(true);
      if (scanGeneration !== (getState() as RootState).git.workspaceGeneration) {
        gitStatusScanRerunRequested = true;
        continue;
      }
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
    if (scanGeneration === (getState() as RootState).git.workspaceGeneration) {
      dispatch(allReposGitStatusLoadFailed(msg));
      dispatch(workspaceErrorSet(msg));
    }
  } finally {
    gitStatusScanInFlight = false;
    const rerun = gitStatusScanRerunRequested;
    gitStatusScanRerunRequested = false;
    if (rerun) void dispatch(loadAllGitStatus({ background: true }));
  }
});

export const loadDiff = createAsyncThunk<void, { path: string; openTabs?: OpenTab[] }>(
  "git/loadDiff",
  async ({ path, openTabs = [] }, { dispatch, getState, requestId }) => {
    dispatch(gitDiffLoadStarted({ path, requestId }));
    const ownsRequest = () => {
      const { git } = getState() as RootState;
      return git.selectedDiffPath === path && git.diffRequestId === requestId;
    };
    try {
      const startedAt = performance.now();
      tracePerformance("gitDiffStart", { path });
      const openProjectTab = openTabs.find(
        (tab) => tab.path === path && tab.kind === "project-file",
      );
      const isDirty = openProjectTab?.isDirty ?? false;

      if (/\.(png|jpe?g|gif|webp|bmp)$/i.test(path)) {
        const preview = await readGitImage(path).catch((error: unknown) => ({
          kind: "fallback" as const,
          reason: "unreadable" as const,
          message: formatError(error, "read image preview"),
        }));
        if (!ownsRequest()) return;
        dispatch(
          gitDiffLoaded({
            path,
            requestId,
            original: "",
            modified: "",
            preview,
            notice: isDirty ? "Unsaved editor changes are not included in this diff yet." : null,
          }),
        );
        dispatch(workspaceErrorSet(null));
        return;
      }

      const [headResult, workingResult] = await Promise.allSettled([
        readGitHeadFile(path),
        readGitWorkingTreeFile(path),
      ]);

      const unsupported = [headResult, workingResult].some(
        (result) =>
          result.status === "rejected" &&
          String(result.reason).includes("Unsupported binary Git preview"),
      );
      if (unsupported) {
        if (!ownsRequest()) return;
        dispatch(
          gitDiffLoaded({
            path,
            requestId,
            original: "",
            modified: "",
            notice: null,
            preview: {
              kind: "fallback",
              reason: "unsupported",
              message:
                "Preview unavailable for this binary file. Supported images: PNG, JPEG, GIF, WebP and BMP.",
            },
          }),
        );
        dispatch(workspaceErrorSet(null));
        return;
      }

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
      if (!ownsRequest()) return;
      dispatch(
        gitDiffLoaded({ path, requestId, original, modified, notice: notices.join(" ") || null }),
      );
      dispatch(workspaceErrorSet(null));
    } catch (error) {
      if (!ownsRequest()) return;
      const msg = formatError(error, `load diff for ${path}`);
      dispatch(gitDiffLoadFailed({ path, requestId, message: msg }));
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
      resetNativePiTurnDoneGitSyncTransientEpisode();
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
      resetNativePiTurnDoneGitSyncTransientEpisode();
      if (message.startsWith("⚠️")) {
        setGitSyncDiagnostic(dispatch, {
          source: "pi-turn-done",
          severity: "warning",
          message,
          retryable: false,
        });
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
          };
        }
        const episode = nativePiTurnDoneGitSyncTransientEpisode;
        if (episode.consecutiveFailures >= 2 && !episode.noticeShown) {
          episode.noticeShown = true;
          setGitSyncDiagnostic(dispatch, {
            source: "pi-turn-done",
            severity: "info",
            message:
              transientKind === "index-lock"
                ? PI_GIT_SYNC_INDEX_LOCK_INFO_MESSAGE
                : PI_TURN_DONE_DIRTY_REBASE_INFO_MESSAGE,
            detail:
              "Pivan will retry automatically; no action is needed unless this keeps happening.",
            retryable: true,
          });
        }
      } else {
        const networkFailure = classifyNetworkFailure(error);
        if (networkFailure) {
          resetNativePiTurnDoneGitSyncTransientEpisode();
          dispatch(
            networkUnavailableDetected({
              classification: networkFailure,
              sourceAction: "Pi git sync",
            }),
          );
        } else {
          resetNativePiTurnDoneGitSyncTransientEpisode();
          setGitSyncDiagnostic(dispatch, {
            source: "pi-turn-done",
            severity: "error",
            message: `Pi git sync failed: ${message}`,
            retryable: false,
          });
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
      const warningMessage = [cleanupMessage, pullMessage].find((message) =>
        message.startsWith("⚠️"),
      );
      if (warningMessage) {
        setGitSyncDiagnostic(dispatch, {
          source: "harness-cleanup",
          severity: "warning",
          message: warningMessage,
          retryable: false,
        });
      }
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
            setGitSyncDiagnostic(dispatch, {
              source: "harness-cleanup",
              severity: "error",
              message: HARNESS_CLEANUP_DIRTY_REBASE_EXHAUSTED_MESSAGE,
              detail:
                "Pivan retried the cleanup several times and will keep retrying; commit or move the local changes, or wait for the condition to clear, then retry sync.",
              retryable: false,
            });
          }
        } else if (episode.consecutiveFailures >= 2 && !episode.noticeShown) {
          episode.noticeShown = true;
          setGitSyncDiagnostic(dispatch, {
            source: "harness-cleanup",
            severity: "info",
            message:
              transientKind === "index-lock"
                ? HARNESS_CLEANUP_INDEX_LOCK_INFO_MESSAGE
                : HARNESS_CLEANUP_UNPUSHED_COMMITS_INFO_MESSAGE,
            detail:
              "Pivan will retry automatically; no action is needed unless this keeps happening.",
            retryable: true,
          });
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
          setGitSyncDiagnostic(dispatch, {
            source: "harness-cleanup",
            severity: "error",
            message: `Harness git cleanup failed after ${reasonPath}: ${message}`,
            retryable: false,
          });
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
