import { createAsyncThunk } from "@reduxjs/toolkit";
import {
  observeGitComparison,
  observeLocalGitComparison,
  readGitComparisonFile,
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
import { comparisonSelectionKey, type GitComparison } from "../../../shared/git";
import type { OpenTab } from "../../../shared/editorTabs";
import type { WorkspaceAutoSyncPreference } from "../../../shared/workspaceAutoSync";
import type { AppDispatch, RootState } from "../../../store/store";
import {
  comparisonReadStarted,
  comparisonReadFinished,
  comparisonContentStarted,
  comparisonContentFinished,
  gitInventoryLoadStarted,
  gitDetailsReadStarted,
  gitDetailsReadFinished,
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
import { selectEligiblePendingGitSyncPaths, selectIsGitSyncRunning } from "./gitSelectors";
import { formatError } from "../../../lib/format";
import { isNativePiGitSyncEnabled } from "../nativeSync";
import { tracePerformance } from "../../../lib/performanceTrace";
import { refreshWorkspaceSummary } from "../../workspace";
import { createGitStatusRuntime, type StatusRequest } from "../application/statusRuntime";
import { createGitSyncRuntime, type SyncFacts } from "../application/syncRuntime";
import { gitClock } from "../adapters/clock";

export const readTaskComparisons = createAsyncThunk<
  void,
  { contextId: string; roots: { root: string; base: string }[]; refreshTarget: boolean },
  { state: RootState }
>(
  "git/readTaskComparisons",
  async ({ contextId, roots, refreshTarget }, { dispatch, getState, requestId }) => {
    const invalidated = getState().git.comparisonContexts[contextId].dirtyRoots;
    const readRoots = roots
      .slice(0, 16)
      .filter(
        ({ root }) =>
          refreshTarget || invalidated === null || Object.keys(invalidated).includes(root),
      );
    dispatch(comparisonReadStarted({ contextId, requestId }));
    const ownsRead = () => {
      const c = getState().git.comparisonContexts[contextId];
      return c?.requestId === requestId || c?.targetRequestId === requestId;
    };
    // Two bounded independent chains, not fanout per file/root. Fresh local data
    // and selected reads need not wait for provider IO; branch facts retain their
    // own completion and admission identity.
    const targets = (async () => {
      const observations: GitComparison[] = [];
      const errors: Record<string, string> = {};
      for (const { root, base } of readRoots) {
        if (!ownsRead()) break;
        try {
          observations.push(await observeGitComparison(root, base, refreshTarget, "branch"));
        } catch (error) {
          errors[root] = String(error);
        }
      }
      return { observations, errors };
    })();
    const observations: GitComparison[] = [];
    const errors: string[] = [];
    const rootErrors: Record<string, string> = {};
    for (const { root, base } of readRoots) {
      if (!ownsRead()) return;
      try {
        observations.push(await observeLocalGitComparison(root, base));
      } catch (error) {
        rootErrors[root] = String(error);
        errors.push(`${root}: ${String(error)}`);
      }
    }
    if (roots.length > 16) errors.push("Only the first 16 task repositories were inspected.");
    dispatch(
      comparisonReadFinished({
        contextId,
        requestId,
        localOnly: true,
        observations,
        readRoots: readRoots.map(({ root }) => root),
        invalidated,
        refreshTarget,
        rootErrors,
        error: errors.length ? errors.join("; ") : undefined,
      }),
    );
    const branch = await targets;
    if (!ownsRead()) return;
    dispatch(
      comparisonReadFinished({
        contextId,
        requestId,
        targetOnly: true,
        refreshTarget,
        readRoots: readRoots.map(({ root }) => root),
        observations: branch.observations,
        rootErrors: branch.errors,
      }),
    );
  },
  {
    condition: ({ contextId }, { getState }) =>
      Boolean(
        getState().git.comparisonContexts[contextId]?.active &&
        !getState().git.comparisonContexts[contextId].requestId &&
        !getState().git.comparisonContexts[contextId].targetRequestId &&
        !getState().git.comparisonContexts[contextId].contentRequestId,
      ),
  },
);

export const readTaskComparisonContent = createAsyncThunk<void, string, { state: RootState }>(
  "git/readTaskComparisonContent",
  async (contextId, { dispatch, getState, requestId }) => {
    const context = getState().git.comparisonContexts[contextId];
    if (
      !context?.active ||
      !context.selected ||
      context.requestId ||
      context.rootErrors[context.selected.root]
    )
      return;
    const { selected } = context;
    const observation = context.observations.find((item) => item.root === selected.root);
    if (selected.entry.scope === "branch" && (context.targetRequestId || observation?.branchError))
      return;
    const entries =
      selected.entry.scope === "branch" ? observation?.branchEntries : observation?.localEntries;
    if (
      !observation ||
      !entries?.some(
        (entry) =>
          comparisonSelectionKey({ root: selected.root, entry }) ===
          comparisonSelectionKey(selected),
      )
    )
      return;
    const selectionKey = comparisonSelectionKey(selected);
    dispatch(comparisonContentStarted({ contextId, requestId }));
    let content;
    let error;
    try {
      content = await readGitComparisonFile(observation, selected.entry);
    } catch (failure) {
      error = String(failure);
    }
    dispatch(
      comparisonContentFinished({
        contextId,
        requestId,
        selectionKey,
        selectionRevision: context.selectionRevision,
        observationKey: context.revision,
        content,
        observation,
        error,
      }),
    );
  },
  {
    condition: (contextId, { getState }) =>
      !getState().git.comparisonContexts[contextId]?.contentRequestId,
  },
);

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
  markAttempt: () => {}, // Native transport owns shared attempt observation.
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

/** An explicit Details read has its own completion, never a coalesced live-runtime
 * acknowledgment. Native reads are read-only; closing invalidates publication,
 * not admitted IO. Successful current reads also warm Resources/Diff facts.
 */
export const readDetailsGitInventory = createAsyncThunk<
  void,
  { contextId: string; associationKey: string },
  { state: RootState }
>(
  "git/readDetailsInventory",
  async ({ contextId, associationKey }, { dispatch, getState, requestId }) => {
    const generation = getState().git.workspaceGeneration;
    const liveInventoryAtStart = getState().git.inventory;
    dispatch(gitDetailsReadStarted({ contextId, associationKey, requestId }));
    const current = () => {
      const git = getState().git;
      return (
        git.workspaceGeneration === generation &&
        git.detailsObservations[contextId]?.requestId === requestId
      );
    };
    try {
      const statuses = await listAllGitChanges(true);
      if (!current()) return;
      dispatch(gitDetailsReadFinished({ contextId, requestId, statuses }));
      // Never overwrite a live scan that started/published while this read ran.
      if (getState().git.inventory === liveInventoryAtStart)
        dispatch(allReposGitStatusRefreshed(statuses));
    } catch (error) {
      if (current())
        dispatch(
          gitDetailsReadFinished({
            contextId,
            requestId,
            error: formatError(error, "read Details Git context"),
          }),
        );
    }
  },
  {
    condition: ({ contextId }, { getState }) => {
      const observation = getState().git.detailsObservations[contextId];
      return Boolean(observation && !observation.requestId && getState().workspace.summary?.root);
    },
  },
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
        running: selectIsGitSyncRunning(state),
        pendingPaths: selectEligiblePendingGitSyncPaths(state),
      };
    },
    started: (attemptedAt) => {
      dispatch(gitSyncStarted({ attemptedAt }));
    },
    succeeded: (paths) => {
      dispatch(gitSyncSucceeded({ paths }));
    },
    failed: () => {
      if (current()) dispatch(gitSyncFailed());
    },
    diagnostic: (value) => {
      dispatch(gitSyncDiagnosticSet(value));
    },
    fallback: (_error, _sourceAction, diagnostic) => {
      dispatch(gitSyncDiagnosticSet({ ...diagnostic, updatedAt: Date.now() }));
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
