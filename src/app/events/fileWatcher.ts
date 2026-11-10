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
import { refreshWorkspaceSummary, ensureDirectoryLoaded } from "../../features/workspace";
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
import { selectWorkspaceAutoSyncRequest } from "../../store/selectors/uiPrefsSelectors";
import { notificationPush } from "../../store/slices/uiPrefsSlice";
import type { WorkspaceAutoSyncPreference } from "../../shared/workspaceAutoSync";
import { wasRecentlySaved } from "../../features/editor/saveEcho";
import { recordLocalCiHistoryError, requestCiMonitorRun } from "../../services/ciMonitor";
import { tracePerformance } from "../../lib/performanceTrace";
import { profileUiEventHandler, recordUiProfilerTiming } from "../../lib/uiResponsivenessProfiler";
import {
  requestStaleDevProcessCleanup,
  resetStaleDevProcessCleanupScheduler,
} from "../../store/staleDevProcessCleanupScheduler";

// Transport sequencing only; Redux consumers/tabs remain the interest authority.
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
      liveWorkspaceFiles: [
        ...new Set(
          Object.values(state.tabs.byId)
            .filter(
              (tab) =>
                (tab.kind === "project-file" || tab.kind === "task-artifact") &&
                tab.path.startsWith(`${root}/tmp/`),
            )
            .map((tab) => tab.path),
        ),
      ].sort(),
    };
    const key = JSON.stringify([root, generation, interests]);
    if (key === previous) return;
    previous = key;
    // Remember visibility gaps even when a serialized native hide/collapse update
    // is superseded before admission. Returning must still get a fresh read.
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
        // Register, then reread newly admitted visible directories: expansion's
        // initial read may have finished before the inode subscription existed.
        const directories = interests.shallowWorkspaceDirectories ?? [];
        for (const path of directories) {
          if (
            (registeredGeneration !== generation || !registeredDirectories.has(path)) &&
            visibleScratchDirectories(getState()).includes(path)
          )
            dispatch?.(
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
        // Remember the attempted scope even on failure, before dispatch can
        // synchronously observe it. Only a real desired-scope/lifecycle change
        // re-arms admission; an old A/B/A completion cannot publish for new A.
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
          // A replacement owns its own desired scope; obsolete cleanup cannot
          // disable it, including cleanup queued behind an admitted native call.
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
): boolean {
  const session = state.sessions.byId[sessionId];
  if (!session) return false;
  return (
    path === session.cockpitChecklistPath ||
    path === session.cockpitTracePath ||
    path === session.cockpitFrictionPath ||
    path === session.cockpitPlanPath ||
    path === session.cockpitTechSpecPath
  );
}

function cockpitArtifactSessionIdsForPath(path: string, state: RootState): number[] {
  const sessionIds = new Set<number>();
  const liveSessionId = state.harness.liveCockpitSessionId;
  if (liveSessionId !== null && sessionOwnsCockpitArtifactPath(path, state, liveSessionId)) {
    sessionIds.add(liveSessionId);
  }

  for (const sessionId of state.harness.piRpcSessionIds) {
    if (sessionOwnsCockpitArtifactPath(path, state, sessionId)) {
      sessionIds.add(sessionId);
    }
  }

  return [...sessionIds];
}

/** Wider debounce for git status (runs across all repos — expensive). */
const GIT_DEBOUNCE_MS = 200;
/** Debounce git metadata bursts from commits/rebases/checkouts across root + repos/*. */
const GIT_METADATA_DEBOUNCE_MS = 1000;
/** Quiet window for non-atomic agent task-file writes before asking the backend scheduler to check. */
const LOCAL_HARNESS_CHECK_DEBOUNCE_MS = 1500;

/** Legacy composition entrypoint now owns only independent process startup. */
export function syncNativeGitStartupForWorkspaceRoot(
  dispatch: AppDispatch,
  _getState: () => RootState,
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
  // Chain each start immediately: concurrent callers cannot share an older wait
  // and overwrite each other's subscriptions. Returned disposal is instance-owned.
  startPromise = (startPromise ?? Promise.resolve()).then(async () => {
    if (activeDisposer) activeDisposer();
    else resetWatcherSchedulers();
    const cockpitRefreshPathsBySession = new Map<number, Set<string>>();
    const cockpitSettlePathsBySession = new Map<number, Set<string>>();
    const pendingGitSyncPaths = new Set<string>();
    const observation = new AbortController();
    let pendingAdmission: WorkspaceAutoSyncPreference | null = null;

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
        dispatched: ({ targetName, delayMs, maxWaitMs }, durationMs, metadata) => {
          recordUiProfilerTiming({
            sourceKind: "file-watcher-dispatch",
            sourceLabel: targetName,
            durationMs,
            metadata: { delayMs, maxWaitMs, ...metadata },
          });
          tracePerformance("fileWatcherDispatch", {
            targetName,
            durationMs: Math.round(durationMs),
          });
        },
      },
    );
    const coalescedDispatch = queue.schedule;

    const refreshGitFromMetadata = () => {
      if (!isGitSurfaceLive(getState())) return;
      dispatch(loadAllGitStatus({ background: true, throttle: true }));
      const selectedDiffPath = getState().git.selectedDiffPath;
      if (selectedDiffPath) {
        dispatch(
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
      // Preserve the actual metadata identity instead of waking every task
      // comparison for unrelated workspace/native-sync activity. The comparison
      // owner coalesces only relevant hints, independently of Sidebar status.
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

      const admission = selectWorkspaceAutoSyncRequest(getState());
      if (eventKind === "file-changed" && admission) {
        if (pendingAdmission !== admission) pendingGitSyncPaths.clear();
        pendingAdmission = admission;
        const workspaceRoot = getState().workspace.summary?.root ?? null;
        const classification = classifyGitSyncPath(payload.path, workspaceRoot);
        if (classification.className !== "ignored") {
          pendingGitSyncPaths.add(classification.path);
          coalescedDispatch(
            "markPendingGitSyncPaths",
            () => {
              const paths = [...pendingGitSyncPaths];
              pendingGitSyncPaths.clear();
              if (selectWorkspaceAutoSyncRequest(getState()) === admission)
                dispatch(gitSyncPathsMarked(paths));
            },
            50,
            250,
            () => ({ pathCount: pendingGitSyncPaths.size, paths: [...pendingGitSyncPaths] }),
          );
        }
      }

      // Skip git refresh + directory reload + tab refresh for files we just
      // saved. The content on disk matches what the editor holds — nothing
      // changed externally that needs re-loading. Pending native sync tracking
      // intentionally happens above so GUI-saved files can still be committed.
      const skipDownstream = wasRecentlySaved(payload.path);
      if (skipDownstream) return;

      const root = getState().workspace.summary?.root;
      if (
        root &&
        eventKind === "directory-changed" &&
        payload.kind === "deleted" &&
        isScratchPath(root, payload.path)
      ) {
        dispatch(directoryUnavailable({ path: payload.path, removed: true }));
      }
      const routes = computeFileWatchRoutes(event, getState());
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
          getState(),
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
            dispatch(refreshCockpitContentForTouchedFiles({ sessionId, filePaths: paths }));
          });
          // A second latest-state read after the final quiet window converges
          // bursty and atomic/non-atomic writes even when the bounded refresh
          // above ran while the producer was still writing.
          coalescedDispatch(
            `settleCockpitContent:${sessionId}`,
            () => {
              const paths = [...(cockpitSettlePathsBySession.get(sessionId) ?? [])];
              cockpitSettlePathsBySession.delete(sessionId);
              dispatch(refreshCockpitContentForTouchedFiles({ sessionId, filePaths: paths }));
            },
            250,
            null,
          );
        }

        const taskPath = deriveTaskPathFromLockPath(payload.path, getState());
        if (taskPath) {
          dispatch(
            processTaskActivatedForLivePiRpcSession({ taskPath, filePaths: [payload.path] }),
          );
        }
      }

      if (routes.refreshTabs) {
        const refreshPath = routes.refreshTabs;
        coalescedDispatch(`refreshTabs:${refreshPath}`, () => {
          dispatch(refreshOpenCleanTabsFromDisk(refreshPath));
        });
        coalescedDispatch(
          `settleTabs:${refreshPath}`,
          () => dispatch(refreshOpenCleanTabsFromDisk(refreshPath)),
          250,
          null,
        );
      }
      if (routes.refreshWorkspaceSummary) {
        coalescedDispatch(
          "refreshWorkspaceSummary",
          () => {
            dispatch(refreshWorkspaceSummary());
          },
          cockpitArtifactRefreshQueued ? 500 : 50,
          cockpitArtifactRefreshQueued ? 1000 : 250,
        );
      }
      if (routes.refreshGitData) {
        // Same path/status can still contain new bytes. Do not infer freshness
        // from an unchanged multi-repo status publication or unrelated artifacts.
        dispatch(comparisonInvalidated(payload.path));
        coalescedDispatch(
          "loadAllGitStatus",
          () => {
            if (isGitSurfaceLive(getState()))
              dispatch(loadAllGitStatus({ background: true, throttle: true }));
          },
          GIT_DEBOUNCE_MS,
          1000,
        );
      }
      if (routes.refreshDiffPath) {
        coalescedDispatch(`loadDiff:${routes.refreshDiffPath}`, () => {
          dispatch(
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
          dispatch(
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
                void recordLocalCiHistoryError({
                  workspaceRoot,
                  monitorStage: "scheduler-request",
                  summary: "Local harness check scheduler request failed",
                  error: message,
                }).catch(() => undefined);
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
      fileChanged: (payload) =>
        profileUiEventHandler("file-watcher", "file-changed", () =>
          handleEvent("file-changed", payload),
        ),
      directoryChanged: (payload) =>
        profileUiEventHandler("file-watcher", "directory-changed", () =>
          handleEvent("directory-changed", payload),
        ),
      gitMetadataChanged: (payload) =>
        profileUiEventHandler("file-watcher", "git-metadata-changed", () =>
          handleGitMetadataEvent(payload),
        ),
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

    // Independent process maintenance; Git startup is native-owned.
    const startupWorkspaceRoot = getState().workspace.summary?.root ?? null;
    if (startupWorkspaceRoot) {
      syncNativeGitStartupForWorkspaceRoot(dispatch, getState, startupWorkspaceRoot);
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
