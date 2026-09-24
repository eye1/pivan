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
} from "../../../services/git";
import type { OpenTab } from "../../../shared/editorTabs";
import type { WorkspaceAutoSyncPreference } from "../../../shared/workspaceAutoSync";
import type { AppDispatch, RootState } from "../../../store/store";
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
} from "./gitSlice";
import { workspaceErrorSet } from "../../../store/slices/uiPrefsSlice";
import { selectWorkspaceAutoSyncRequest } from "../../../store/selectors/uiPrefsSelectors";
import {
  networkAvailabilityCleared,
  networkUnavailableDetected,
} from "../../monitoring/state/networkAvailabilitySlice";
import { selectEligiblePendingGitSyncPaths } from "./gitSelectors";
import { formatError } from "../../../lib/format";
import { classifyNetworkFailure } from "../../monitoring/domain/networkAvailability";
import { isNativePiGitSyncEnabled } from "../nativeSync";
import { tracePerformance } from "../../../lib/performanceTrace";
import { markNativeGitSyncAttempt } from "./harnessGitRefreshScheduler";
import { refreshWorkspaceSummary } from "../../workspace";
import { createGitStatusRuntime, type StatusRequest } from "../application/statusRuntime";
import { createGitSyncRuntime, type SyncFacts } from "../application/syncRuntime";
import { gitClock } from "../adapters/clock";

// App-session lifetime is intentional: thunk calls share one scan and independent
// failure episodes. Redux remains the only owner of visible facts/admission state.
const statusRuntime = createGitStatusRuntime({
  clock: gitClock,
  trace: tracePerformance,
  list: () => listAllGitChanges(true),
});
const syncRuntime = createGitSyncRuntime({
  enabled: () => isNativePiGitSyncEnabled(),
  clock: gitClock,
  trace: tracePerformance,
  markAttempt: () => markNativeGitSyncAttempt(),
  turnDone: (paths, request) => syncWorkspaceOnPiTurnDone(paths, request),
  cleanup: (request) => syncWorkspaceHarnessChanges(request),
  pull: (request) => syncWorkspaceOnPiStart(request),
});
export const loadAllGitStatus = createAsyncThunk<void, StatusRequest>(
  "git/loadAllStatus",
  (arg, { dispatch, getState }) =>
    statusRuntime.refresh(arg, {
      generation: () => (getState() as RootState).git.workspaceGeneration,
      loading: () => {
        dispatch(allReposGitLoadStarted());
      },
      inventoryLoading: () => {
        dispatch(gitInventoryLoadStarted());
      },
      loaded: (status, background) => {
        dispatch(background ? allReposGitStatusRefreshed(status) : allReposGitStatusLoaded(status));
        dispatch(workspaceErrorSet(null));
      },
      failed: (error) => {
        const message = formatError(error, "load all git status");
        dispatch(allReposGitStatusLoadFailed(message));
        dispatch(workspaceErrorSet(message));
      },
      request: (request) => {
        void dispatch(loadAllGitStatus(request));
      },
    }),
);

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

function syncFacts(dispatch: AppDispatch, getState: () => unknown): SyncFacts {
  const generation = (getState() as RootState).git.workspaceGeneration;
  const current = () => (getState() as RootState).git.workspaceGeneration === generation;
  return {
    admission: () => (current() ? selectWorkspaceAutoSyncRequest(getState() as RootState) : null),
    snapshot: () => {
      const state = getState() as RootState;
      return {
        lastAttemptAt: state.git.lastGitSyncAttemptAt,
        running: state.git.isGitSyncRunning,
        pendingPaths: selectEligiblePendingGitSyncPaths(state),
      };
    },
    started: (attemptedAt) => {
      dispatch(gitSyncStarted({ attemptedAt }));
    },
    succeeded: (paths, checkedAt) => {
      dispatch(gitSyncSucceeded({ paths }));
      dispatch(networkAvailabilityCleared({ checkedAt }));
    },
    failed: () => {
      if (current()) dispatch(gitSyncFailed());
    },
    diagnostic: (value) => {
      dispatch(gitSyncDiagnosticSet(value));
    },
    fallback: (error, sourceAction, diagnostic) => {
      const classification = classifyNetworkFailure(error);
      if (classification) dispatch(networkUnavailableDetected({ classification, sourceAction }));
      else dispatch(gitSyncDiagnosticSet({ ...diagnostic, updatedAt: Date.now() }));
    },
    refreshWorkspace: () => dispatch(refreshWorkspaceSummary()).unwrap(),
    refreshStatus: () => dispatch(loadAllGitStatus({ background: true })),
  };
}
export const flushPendingGitSync = createAsyncThunk<void, { sessionId: string }>(
  "git/flushPendingGitSync",
  ({ sessionId }, { dispatch, getState }) =>
    syncRuntime.flush(sessionId, syncFacts(dispatch as AppDispatch, getState)),
);
export const runHarnessGitCleanup = createAsyncThunk<
  void,
  { reasonPath: string; request?: WorkspaceAutoSyncPreference }
>("git/runHarnessCleanup", ({ reasonPath, request }, { dispatch, getState }) => {
  if (request && selectWorkspaceAutoSyncRequest(getState() as RootState) !== request) return;
  return syncRuntime.cleanup(reasonPath, syncFacts(dispatch as AppDispatch, getState));
});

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
