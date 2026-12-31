import { createSelector } from "@reduxjs/toolkit";
import { WORKSPACE_SCRATCH_DIR } from "../../shared/workspaceScratch";
import { closedFrictionFilesToWatch } from "../../features/kanban/model/kanbanBoard";
import {
  subscribeFileWatcher,
  setFileWatcherInterests,
  type FileWatcherInterests,
  type NativeFileWatchPayload,
} from "../../services/fileWatcher";
import { createWatcherQueue } from "../../features/workspace/application/watcherQueue";
import {
  isScratchPath,
  isWorkspaceBrowserVisible,
  visibleScratchDirectories,
  visibleWorkspaceDirectories,
} from "../../features/workspace/domain/visibleDirectories";
import type { AppDispatch, RootState } from "../../store/store";
import type {
  FileWatchEvent,
  FileWatchEventKind,
} from "../../features/workspace/domain/fileWatcherRoutes";
import {
  computeFileWatchRoutes,
  isGitSurfaceLive,
} from "../../features/workspace/domain/fileWatcherRoutes";
import { refreshOpenCleanTabsFromDisk } from "../../features/editor/commands";
import { refreshWatchedWorkspaceSummary, ensureDirectoryLoaded } from "../../features/workspace";
import { directoryUnavailable } from "../../features/workspace/state/workspaceSlice";
import { loadAllGitStatus, loadDiff } from "../../features/git/commands";
import {
  comparisonInvalidated,
  comparisonMetadataChanged,
  gitSyncPathsMarked,
} from "../../features/git/state/gitSlice";
import {
  processTaskActivatedForLivePiRpcSession,
  refreshCockpitContentForTouchedFiles,
} from "../../store/thunks/harnessThunks";
import { classifyGitSyncPath } from "../../features/git/domain/gitSync";
import { selectWorkspaceGitSyncTarget } from "../../features/git/state/gitSelectors";
import { notificationPush } from "../../store/slices/uiPrefsSlice";
import type { WorkspaceGitSyncTarget } from "../../shared/gitBackground";
import { wasRecentlySaved } from "../../features/editor/saveEcho";
import { recordLocalCiHistoryError, requestCiMonitorRun } from "../../services/ciMonitor";
import { tracePerformance } from "../../lib/performanceTrace";
import {
  requestStaleDevProcessCleanup,
  resetStaleDevProcessCleanupScheduler,
} from "../../store/staleDevProcessCleanupScheduler";

const TASK_FOLDER_FILE = /^epics\/E\d{4}-[^/]+\/T[^/]+\/[^/]+$/;
const DECISION_LOG_FILE = /^epics\/E\d{4}-[^/]+\/decisions\.md$/;

function isLiveCandidate(path: string, root: string): boolean {
  if (path.startsWith(`${root}/${WORKSPACE_SCRATCH_DIR}/`)) return true;
  if (!path.startsWith(`${root}/`)) return false;
  const relative = path.slice(root.length + 1);
  return TASK_FOLDER_FILE.test(relative) || DECISION_LOG_FILE.test(relative);
}

function liveWorkspaceFiles(
  state: RootState,
  root: string,
  closedFrictionFiles: string[],
): string[] {
  const paths = Object.values(state.tabs.byId)
    .filter((tab) => tab.kind === "project-file" || tab.kind === "task-artifact")
    .map((tab) => tab.path);
  const details = state.uiPrefs.kanbanDetailTarget;
  if (details?.workspaceRoot === root) {
    paths.push(`${details.taskPath}/trace.md`, `${details.taskPath}/review.md`);
  }
  const sessionIds = [state.harness.liveCockpitSessionId, ...state.harness.piRpcSessionIds];
  for (const sessionId of sessionIds) {
    const session = sessionId === null ? undefined : state.sessions.byId[sessionId];
    if (!session) continue;
    paths.push(
      ...[
        session.cockpitChecklistPath,
        session.cockpitTracePath,
        session.cockpitFrictionPath,
        session.cockpitPlanPath,
        session.cockpitTechSpecPath,
        session.cockpitReviewPath,
      ].filter((path): path is string => Boolean(path)),
    );
  }
  return [
    ...new Set([...paths, ...closedFrictionFiles].filter((path) => isLiveCandidate(path, root))),
  ].sort();
}

let scopeOwner: AbortController | null = null;
let scopeUpdates: Promise<void> = Promise.resolve();

export function startFileWatcherScope(
  getState: () => RootState,
  subscribe: (changed: () => void) => () => void,
  dispatch?: AppDispatch,
): () => void {
  const owner = new AbortController();
  scopeOwner?.abort();
  scopeOwner = owner;
  let previous: string | null = null;
  let request: object | null = null;
  let disposed = false;
  let registeredDirectories = new Set<string>();
  let registeredGeneration: number | null = null;
  const selectClosedFrictionFilesToWatch = createSelector(
    [(state: RootState) => state.workspace.summary],
    (summary) => closedFrictionFilesToWatch(summary?.epics ?? [], Date.now()),
  );
  const update = () => {
    const state = getState();
    const root = state.workspace.summary?.root;
    if (disposed || scopeOwner !== owner) return;
    if (!root) {
      previous = null;
      request = null;
      registeredGeneration = null;
      registeredDirectories.clear();
      return;
    }
    const generation = state.workspace.directoryGeneration;
    const shallowDirectories = visibleScratchDirectories(state);
    const interests: FileWatcherInterests = {
      gitLive: isGitSurfaceLive(state),
      ...(shallowDirectories.length ? { shallowWorkspaceDirectories: shallowDirectories } : {}),
      liveWorkspaceFiles: liveWorkspaceFiles(state, root, selectClosedFrictionFilesToWatch(state)),
    };
    const key = JSON.stringify([root, generation, interests]);
    if (key === previous) return;
    previous = key;
    const desiredDirectories = new Set(shallowDirectories);
    registeredDirectories = new Set(
      [...registeredDirectories].filter((path) => desiredDirectories.has(path)),
    );
    const observationSignal = owner.signal;
    const attempt = {};
    request = attempt;
    const isCurrent = () =>
      !disposed &&
      scopeOwner === owner &&
      request === attempt &&
      getState().workspace.summary?.root === root &&
      getState().workspace.directoryGeneration === generation;
    scopeUpdates = scopeUpdates
      .then(async () => {
        if (!isCurrent()) return;
        const outcome = await setFileWatcherInterests(root, interests);
        if (!isCurrent()) return;
        const directories = interests.shallowWorkspaceDirectories ?? [];
        for (const path of directories) {
          if (
            (registeredGeneration !== generation || !registeredDirectories.has(path)) &&
            visibleScratchDirectories(getState()).includes(path)
          )
            void dispatch?.(
              ensureDirectoryLoaded({
                path,
                forceRefresh: true,
                silent: true,
                visibleOnly: true,
                physicalOnly: true,
                observationSignal,
              }),
            );
        }
        registeredDirectories = new Set(directories);
        registeredGeneration = generation;
        const rejected = [
          ...(outcome?.rejectedWorkspaceFiles ?? []),
          ...(outcome?.rejectedWorkspaceDirectories ?? []),
        ];
        if (rejected.length) {
          throw new Error(
            `Native Workspace/Git interest reconciled; rejected scratch interests: ${rejected.join("; ")}`,
          );
        }
      })
      .catch((error: unknown) => {
        if (isCurrent()) {
          tracePerformance("fileWatcherScopeFailed", {
            workspaceRoot: root,
            error: String(error).slice(0, 600),
          });
          console.error("File watcher scope update failed", error);
          dispatch?.(
            notificationPush({
              id: `file-watcher:${root}`,
              type: "error",
              message: `File observation scope failed: ${String(error).slice(0, 600)}. Re-select this workspace to recover.`,
            }),
          );
        }
      });
  };
  const unsubscribe = subscribe(update);
  update();
  return () => {
    if (disposed) return;
    disposed = true;
    owner.abort();
    unsubscribe();
    if (scopeOwner !== owner) return;
    scopeOwner = null;
    const root = getState().workspace.summary?.root;
    if (root) {
      scopeUpdates = scopeUpdates
        .then(async () => {
          if (scopeOwner !== null || getState().workspace.summary?.root !== root) return;
          await setFileWatcherInterests(root, { gitLive: false, liveWorkspaceFiles: [] });
        })
        .catch((error: unknown) => console.error("File watcher scope cleanup failed", error));
    }
  };
}

let activeDisposer: (() => void) | null = null;
let startPromise: Promise<() => void> | null = null;
let startupCleanupWorkspaceRoot: string | null = null;

function normalizePath(path: string): string {
  return path.replace(/\\/g, "/");
}

function deriveTaskPathFromLockPath(path: string, state: RootState): string | null {
  const normalized = normalizePath(path);
  if (!normalized.endsWith("/.lock")) return null;
  const root = state.workspace.summary?.root;
  if (!root) return null;
  const normalizedRoot = normalizePath(root).replace(/\/$/, "");
  const prefix = `${normalizedRoot}/epics/`;
  if (!normalized.startsWith(prefix)) return null;
  const relParts = normalized.slice(prefix.length).split("/");
  if (relParts.length !== 3 || relParts[2] !== ".lock") return null;
  return `${normalizedRoot}/epics/${relParts[0]}/${relParts[1]}`;
}

function sessionOwnsCockpitArtifactPath(
  path: string,
  state: RootState,
  sessionId: number,
  saveEcho: boolean,
): boolean {
  const session = state.sessions.byId[sessionId];
  if (!session) return false;
  if (path === session.cockpitBrief?.path || path === session.cockpitReviewPath) return true;
  if (saveEcho) return false;
  return (
    path === session.cockpitChecklistPath ||
    path === session.cockpitTracePath ||
    path === session.cockpitFrictionPath ||
    path === session.cockpitPlanPath ||
    path === session.cockpitTechSpecPath
  );
}

function cockpitArtifactSessionIdsForPath(path: string, state: RootState, saveEcho: boolean) {
  const ids = new Set([state.harness.liveCockpitSessionId, ...state.harness.piRpcSessionIds]);
  return [...ids].filter(
    (id): id is number => id !== null && sessionOwnsCockpitArtifactPath(path, state, id, saveEcho),
  );
}

const GIT_DEBOUNCE_MS = 200;
const GIT_METADATA_DEBOUNCE_MS = 1000;
const LOCAL_HARNESS_CHECK_DEBOUNCE_MS = 1500;

export function requestStartupStaleDevProcessCleanup(
  dispatch: AppDispatch,
  workspaceRoot: string | null,
): void {
  if (!workspaceRoot || startupCleanupWorkspaceRoot === workspaceRoot) return;
  startupCleanupWorkspaceRoot = workspaceRoot;
  void requestStaleDevProcessCleanup(dispatch, workspaceRoot, {
    bypassCooldown: true,
    reason: "startup",
  });
}

export function startFileWatcherListener(
  dispatch: AppDispatch,
  getState: () => RootState,
): Promise<() => void> {
  startPromise = (startPromise ?? Promise.resolve()).then(async () => {
    if (activeDisposer) activeDisposer();
    else resetWatcherSchedulers();
    const cockpitRefreshPathsBySession = new Map<number, Set<string>>();
    const cockpitSettlePathsBySession = new Map<number, Set<string>>();
    const pendingGitSyncPaths = new Set<string>();
    const observation = new AbortController();
    let pendingAdmission: WorkspaceGitSyncTarget | null = null;

    const queue = createWatcherQueue(
      {
        now: () => performance.now(),
        schedule: (callback, delay) => {
          const timer = setTimeout(callback, delay);
          return () => clearTimeout(timer);
        },
      },
      {
        scheduled: (timing) => tracePerformance("fileWatcherSchedule", { ...timing }),
        dispatched: ({ targetName }, durationMs) => {
          tracePerformance("fileWatcherDispatch", {
            targetName,
            durationMs: Math.round(durationMs),
          });
        },
      },
    );
    const coalescedDispatch = queue.schedule;
    let summaryBatch: { root: string; generation: number; paths: Set<string> | null } | null = null;
    let summaryReadActive = false;
    let summaryBatchReady = false;

    const flushSummaryBatch = () => {
      summaryBatchReady = true;
      if (summaryReadActive || observation.signal.aborted) return;
      const batch = summaryBatch;
      summaryBatch = null;
      summaryBatchReady = false;
      const { summary, directoryGeneration } = getState().workspace;
      if (!batch || summary?.root !== batch.root || directoryGeneration !== batch.generation)
        return;
      summaryReadActive = true;
      void Promise.resolve(
        dispatch(
          refreshWatchedWorkspaceSummary({
            root: batch.root,
            paths: batch.paths ? [...batch.paths] : null,
          }),
        ),
      ).finally(() => {
        summaryReadActive = false;
        if (summaryBatchReady) flushSummaryBatch();
      });
    };

    const scheduleSummary = (
      root: string,
      generation: number,
      path: string,
      withCockpit: boolean,
    ) => {
      if (!summaryBatch || summaryBatch.root !== root || summaryBatch.generation !== generation) {
        summaryBatch = { root, generation, paths: new Set() };
      }
      summaryBatch.paths?.add(path);
      if (summaryBatch.paths && summaryBatch.paths.size > 256) summaryBatch.paths = null;
      coalescedDispatch(
        "refreshWorkspaceSummary",
        flushSummaryBatch,
        withCockpit ? 500 : 50,
        withCockpit ? 1000 : 250,
      );
    };

    const refreshGitFromMetadata = () => {
      if (!isGitSurfaceLive(getState())) return;
      void dispatch(loadAllGitStatus({ background: true, throttle: true }));
      const selectedDiffPath = getState().git.selectedDiffPath;
      if (selectedDiffPath) {
        void dispatch(
          loadDiff({
            path: selectedDiffPath,
            openTabs: Object.values(getState().tabs.byId),
          }),
        );
      }
    };

    const handleGitMetadataEvent = (payload: NativeFileWatchPayload) => {
      tracePerformance("fileWatcherEvent", {
        eventKind: "git-metadata-changed",
        path: payload.path,
        subKind: payload.kind,
      });
      if (!isGitSurfaceLive(getState())) {
        tracePerformance("fileWatcherIgnored", {
          eventKind: "git-metadata-changed",
          path: payload.path,
          reason: "git-surface-not-live",
        });
        return;
      }
      dispatch(comparisonMetadataChanged(payload.path));
      coalescedDispatch(
        "refreshGitFromMetadata",
        refreshGitFromMetadata,
        GIT_METADATA_DEBOUNCE_MS,
        5000,
      );
    };

    const handleEvent = (eventKind: FileWatchEventKind, payload: NativeFileWatchPayload) => {
      const event: FileWatchEvent = { kind: eventKind, path: payload.path, subKind: payload.kind };
      tracePerformance("fileWatcherEvent", {
        eventKind,
        path: payload.path,
        subKind: payload.kind,
      });

      const admission = selectWorkspaceGitSyncTarget(getState());
      if (eventKind === "file-changed" && admission) {
        if (pendingAdmission !== admission) pendingGitSyncPaths.clear();
        pendingAdmission = admission;
        const classification = classifyGitSyncPath(payload.path, admission.workspaceRoot);
        if (classification.className !== "ignored") {
          pendingGitSyncPaths.add(classification.path);
          coalescedDispatch(
            "markPendingGitSyncPaths",
            () => {
              const paths = [...pendingGitSyncPaths];
              pendingGitSyncPaths.clear();
              if (selectWorkspaceGitSyncTarget(getState()) === admission)
                dispatch(gitSyncPathsMarked(paths));
            },
            50,
            250,
          );
        }
      }

      const state = getState();
      const root = state.workspace.summary?.root;
      const routes = computeFileWatchRoutes(event, state);
      const saveEcho = wasRecentlySaved(payload.path);
      if (
        !saveEcho &&
        root &&
        eventKind === "directory-changed" &&
        payload.kind === "deleted" &&
        isScratchPath(root, payload.path)
      ) {
        dispatch(directoryUnavailable({ path: payload.path, removed: true }));
      }
      tracePerformance("fileWatcherRoutes", {
        eventKind,
        path: payload.path,
        refreshTabs: routes.refreshTabs,
        refreshWorkspaceSummary: routes.refreshWorkspaceSummary,
        refreshGitData: routes.refreshGitData,
        refreshDiffPath: routes.refreshDiffPath,
        reloadDirectory: routes.reloadDirectory,
        requestLocalHarnessCheck: routes.requestLocalHarnessCheck,
      });

      let cockpitArtifactRefreshQueued = false;
      if (eventKind === "file-changed") {
        const cockpitArtifactSessionIds = cockpitArtifactSessionIdsForPath(
          payload.path,
          state,
          saveEcho,
        );
        cockpitArtifactRefreshQueued = cockpitArtifactSessionIds.length > 0;
        for (const sessionId of cockpitArtifactSessionIds) {
          const refreshPaths = cockpitRefreshPathsBySession.get(sessionId) ?? new Set<string>();
          refreshPaths.add(payload.path);
          cockpitRefreshPathsBySession.set(sessionId, refreshPaths);

          const settlePaths = cockpitSettlePathsBySession.get(sessionId) ?? new Set<string>();
          settlePaths.add(payload.path);
          cockpitSettlePathsBySession.set(sessionId, settlePaths);

          coalescedDispatch(`refreshCockpitContent:${sessionId}`, () => {
            const paths = [...(cockpitRefreshPathsBySession.get(sessionId) ?? [])];
            cockpitRefreshPathsBySession.delete(sessionId);
            void dispatch(refreshCockpitContentForTouchedFiles({ sessionId, filePaths: paths }));
          });
          coalescedDispatch(
            `settleCockpitContent:${sessionId}`,
            () => {
              const paths = [...(cockpitSettlePathsBySession.get(sessionId) ?? [])];
              cockpitSettlePathsBySession.delete(sessionId);
              void dispatch(refreshCockpitContentForTouchedFiles({ sessionId, filePaths: paths }));
            },
            250,
            null,
          );
        }

        const taskPath = deriveTaskPathFromLockPath(payload.path, getState());
        if (taskPath && !saveEcho) {
          void dispatch(
            processTaskActivatedForLivePiRpcSession({ taskPath, filePaths: [payload.path] }),
          );
        }
      }
      if (saveEcho) {
        if (root && routes.refreshWorkspaceSummary)
          scheduleSummary(root, state.workspace.directoryGeneration, payload.path, false);
        return;
      }

      if (routes.refreshTabs) {
        const refreshPath = routes.refreshTabs;
        coalescedDispatch(`refreshTabs:${refreshPath}`, () => {
          void dispatch(refreshOpenCleanTabsFromDisk(refreshPath));
        });
        coalescedDispatch(
          `settleTabs:${refreshPath}`,
          () => void dispatch(refreshOpenCleanTabsFromDisk(refreshPath)),
          250,
          null,
        );
      }
      if (root && routes.refreshWorkspaceSummary) {
        scheduleSummary(
          root,
          state.workspace.directoryGeneration,
          payload.path,
          cockpitArtifactRefreshQueued,
        );
      }
      if (routes.refreshGitData) {
        dispatch(comparisonInvalidated(payload.path));
        coalescedDispatch(
          "loadAllGitStatus",
          () => {
            if (isGitSurfaceLive(getState()))
              void dispatch(loadAllGitStatus({ background: true, throttle: true }));
          },
          GIT_DEBOUNCE_MS,
          1000,
        );
      }
      if (routes.refreshDiffPath) {
        coalescedDispatch(`loadDiff:${routes.refreshDiffPath}`, () => {
          void dispatch(
            loadDiff({
              path: routes.refreshDiffPath!,
              openTabs: Object.values(getState().tabs.byId),
            }),
          );
        });
      }
      if (routes.reloadDirectory) {
        const directoryPath = routes.reloadDirectory;
        const snapshot = getState();
        const root = snapshot.workspace.summary?.root;
        const generation = snapshot.workspace.directoryGeneration;
        coalescedDispatch(`ensureDirectoryLoaded:${directoryPath}`, () => {
          const fresh = getState();
          if (
            fresh.workspace.summary?.root !== root ||
            fresh.workspace.directoryGeneration !== generation
          )
            return;
          if (
            root &&
            isScratchPath(root, directoryPath) &&
            (!isWorkspaceBrowserVisible(fresh) ||
              !visibleWorkspaceDirectories(fresh).includes(directoryPath))
          )
            return;
          void dispatch(
            ensureDirectoryLoaded({
              path: directoryPath,
              forceRefresh: true,
              silent: true,
              visibleOnly: root ? isScratchPath(root, directoryPath) : false,
              observationSignal: observation.signal,
            }),
          );
        });
      }
      if (routes.requestLocalHarnessCheck) {
        coalescedDispatch(
          "requestLocalHarnessCheck",
          () => {
            const workspaceRoot = getState().workspace.summary?.root;
            void requestCiMonitorRun().catch((error) => {
              const message = error instanceof Error ? error.message : String(error);
              if (workspaceRoot) {
                const retainSchedulerFailureWithoutHistory = () => undefined;
                void recordLocalCiHistoryError({
                  workspaceRoot,
                  monitorStage: "scheduler-request",
                  summary: "Local harness check scheduler request failed",
                  error: message,
                }).catch(retainSchedulerFailureWithoutHistory);
              }
              tracePerformance("localHarnessCheckRequestFailed", { error: message });
            });
          },
          LOCAL_HARNESS_CHECK_DEBOUNCE_MS,
          null,
        );
      }
    };

    const unlisten = await subscribeFileWatcher({
      fileChanged: (payload) => handleEvent("file-changed", payload),
      directoryChanged: (payload) => handleEvent("directory-changed", payload),
      gitMetadataChanged: handleGitMetadataEvent,
      failed: (payload) => {
        if (getState().workspace.summary?.root !== payload.path) return;
        dispatch(
          notificationPush({
            id: `file-watcher:${payload.path}`,
            type: "error",
            message: `File observation stopped: ${payload.kind}. Re-select this workspace to recover.`,
          }),
        );
      },
    }).catch((error: unknown) => {
      queue.dispose();
      throw error;
    });

    const startupWorkspaceRoot = getState().workspace.summary?.root ?? null;
    if (startupWorkspaceRoot) {
      requestStartupStaleDevProcessCleanup(dispatch, startupWorkspaceRoot);
    }

    let disposed = false;
    const dispose = () => {
      if (disposed) return;
      disposed = true;
      observation.abort();
      queue.dispose();
      cockpitRefreshPathsBySession.clear();
      cockpitSettlePathsBySession.clear();
      pendingGitSyncPaths.clear();
      unlisten();
      if (activeDisposer === dispose) {
        activeDisposer = null;
        resetWatcherSchedulers();
      }
    };
    activeDisposer = dispose;
    return dispose;
  });

  return startPromise;
}

function resetWatcherSchedulers(): void {
  startupCleanupWorkspaceRoot = null;
  resetStaleDevProcessCleanupScheduler();
}
