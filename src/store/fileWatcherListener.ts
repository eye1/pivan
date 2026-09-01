import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { AppDispatch, RootState } from "./store";
import type { FileWatchEvent, FileWatchEventKind } from "./fileWatcherRoutes";
import { computeFileWatchRoutes, isGitSurfaceLive } from "./fileWatcherRoutes";
import { refreshOpenCleanTabsFromDisk } from "./thunks/tabsThunks";
import { refreshWorkspaceSummary, ensureDirectoryLoaded } from "./thunks/workspaceThunks";
import { loadAllGitStatus, loadDiff, runHarnessGitCleanup } from "./thunks/gitThunks";
import { gitSyncPathMarked } from "./slices/gitSlice";
import {
  processTaskActivatedForLivePiRpcSession,
  refreshCockpitContentForTouchedFiles,
} from "./thunks/harnessThunks";
import { classifyGitSyncPath } from "../lib/gitSync";
import { isGuidedCreateTaskSessionReference } from "../lib/piSessionTaskAssociation";
import { isNativePiGitSyncEnabled } from "../lib/nativeGitSync";
import { wasRecentlySaved } from "./recentlySaved";
import { recordLocalCiHistoryError, requestCiMonitorRun } from "../services/ciMonitor";
import { tracePerformance } from "../lib/performanceTrace";
import { profileUiEventHandler, recordUiProfilerTiming } from "../lib/uiResponsivenessProfiler";
import {
  HARNESS_CLEANUP_STARTUP_DELAY_MS,
  requestHarnessGitCleanup,
  resetHarnessGitCleanupScheduler,
  scheduleHarnessGitCleanup,
} from "./harnessGitCleanupScheduler";
import {
  startScheduledHarnessGitRefresh,
  stopScheduledHarnessGitRefresh,
} from "./harnessGitRefreshScheduler";
import {
  requestStaleDevProcessCleanup,
  resetStaleDevProcessCleanupScheduler,
} from "./staleDevProcessCleanupScheduler";

interface TauriFileWatchEvent {
  path: string;
  kind: string;
}

let unlistenFileFn: UnlistenFn | null = null;
let unlistenDirFn: UnlistenFn | null = null;
let unlistenGitMetadataFn: UnlistenFn | null = null;
let startPromise: Promise<() => void> | null = null;
let startupCleanupWorkspaceRoot: string | null = null;
let nativeSyncStartupWorkspaceRoot: string | null = null;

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
    if (
      isGuidedCreateTaskSessionReference({
        rpcSessionId: state.harness.piRpcSessionIdByCockpitId?.[sessionId],
        label: state.harness.piRpcSessionLabelByCockpitId?.[sessionId],
      }) &&
      sessionOwnsCockpitArtifactPath(path, state, sessionId)
    ) {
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

export function syncNativeGitStartupForWorkspaceRoot(
  dispatch: AppDispatch,
  getState: () => RootState,
  workspaceRoot: string | null,
): void {
  if (!workspaceRoot) {
    nativeSyncStartupWorkspaceRoot = null;
    stopScheduledHarnessGitRefresh();
    return;
  }

  if (startupCleanupWorkspaceRoot !== workspaceRoot) {
    startupCleanupWorkspaceRoot = workspaceRoot;
    void requestStaleDevProcessCleanup(dispatch, workspaceRoot, {
      bypassCooldown: true,
      reason: "startup",
    });
  }

  if (!isNativePiGitSyncEnabled()) {
    nativeSyncStartupWorkspaceRoot = null;
    return;
  }

  if (nativeSyncStartupWorkspaceRoot === workspaceRoot) return;
  nativeSyncStartupWorkspaceRoot = workspaceRoot;
  scheduleHarnessGitCleanup(dispatch, workspaceRoot, HARNESS_CLEANUP_STARTUP_DELAY_MS);
  startScheduledHarnessGitRefresh(dispatch, getState, runHarnessGitCleanup);
}

function resetNativeGitStartupLifecycle(): void {
  startupCleanupWorkspaceRoot = null;
  nativeSyncStartupWorkspaceRoot = null;
}

export async function startFileWatcherListener(
  dispatch: AppDispatch,
  getState: () => RootState,
): Promise<() => void> {
  if (startPromise) {
    await startPromise;
  }

  startPromise = (async () => {
    stopFileWatcherListener();
    resetHarnessGitCleanupScheduler();

    const schedules = new Map<
      string,
      { timer: ReturnType<typeof setTimeout>; firstScheduledAt: number }
    >();
    const cockpitRefreshPathsBySession = new Map<number, Set<string>>();
    const cockpitSettlePathsBySession = new Map<number, Set<string>>();
    const pendingGitSyncPaths = new Set<string>();

    const coalescedDispatch = (
      targetName: string,
      fn: () => void,
      delayMs = 50,
      maxWaitMs: number | null = 250,
      metadata?: () => Record<string, unknown>,
    ) => {
      const existing = schedules.get(targetName);
      if (existing) clearTimeout(existing.timer);
      const now = performance.now();
      const firstScheduledAt = existing?.firstScheduledAt ?? now;
      const remainingMaxWait =
        maxWaitMs === null ? delayMs : Math.max(0, maxWaitMs - (now - firstScheduledAt));
      const scheduledDelayMs = Math.min(delayMs, remainingMaxWait);
      tracePerformance("fileWatcherSchedule", {
        targetName,
        delayMs: scheduledDelayMs,
        maxWaitMs,
      });
      schedules.set(targetName, {
        firstScheduledAt,
        timer: setTimeout(() => {
          schedules.delete(targetName);
          const startedAt = performance.now();
          const extraMetadata = metadata?.() ?? {};
          fn();
          const durationMs = performance.now() - startedAt;
          recordUiProfilerTiming({
            sourceKind: "file-watcher-dispatch",
            sourceLabel: targetName,
            durationMs,
            metadata: { delayMs: scheduledDelayMs, maxWaitMs, ...extraMetadata },
          });
          tracePerformance("fileWatcherDispatch", {
            targetName,
            durationMs: Math.round(durationMs),
          });
        }, scheduledDelayMs),
      });
    };

    const refreshGitFromMetadata = () => {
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

    const handleGitMetadataEvent = (payload: TauriFileWatchEvent) => {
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
      coalescedDispatch(
        "refreshGitFromMetadata",
        refreshGitFromMetadata,
        GIT_METADATA_DEBOUNCE_MS,
        5000,
      );
    };

    const handleEvent = (eventKind: FileWatchEventKind, payload: TauriFileWatchEvent) => {
      const event: FileWatchEvent = { kind: eventKind, path: payload.path, subKind: payload.kind };
      tracePerformance("fileWatcherEvent", {
        eventKind,
        path: payload.path,
        subKind: payload.kind,
      });

      if (eventKind === "file-changed" && isNativePiGitSyncEnabled()) {
        const workspaceRoot = getState().workspace.summary?.root ?? null;
        const classification = classifyGitSyncPath(payload.path, workspaceRoot);
        if (classification.className !== "ignored") {
          pendingGitSyncPaths.add(classification.path);
          coalescedDispatch(
            "markPendingGitSyncPaths",
            () => {
              const paths = [...pendingGitSyncPaths];
              pendingGitSyncPaths.clear();
              paths.forEach((path) => dispatch(gitSyncPathMarked(path)));
            },
            50,
            250,
            () => ({ pathCount: pendingGitSyncPaths.size, paths: [...pendingGitSyncPaths] }),
          );

          requestHarnessGitCleanup(dispatch, classification.path);
        }
      }

      // Skip git refresh + directory reload + tab refresh for files we just
      // saved. The content on disk matches what the editor holds — nothing
      // changed externally that needs re-loading. Pending native sync tracking
      // intentionally happens above so GUI-saved files can still be committed.
      const skipDownstream = wasRecentlySaved(payload.path);
      if (skipDownstream) return;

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
        coalescedDispatch(
          "loadAllGitStatus",
          () => dispatch(loadAllGitStatus({ background: true, throttle: true })),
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
        coalescedDispatch(`ensureDirectoryLoaded:${directoryPath}`, () => {
          dispatch(
            ensureDirectoryLoaded({
              path: directoryPath,
              forceRefresh: true,
              silent: true,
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

    const unlistenFile = await listen<TauriFileWatchEvent>("file-changed", (event) => {
      profileUiEventHandler("file-watcher", "file-changed", () =>
        handleEvent("file-changed", event.payload),
      );
    });

    const unlistenDir = await listen<TauriFileWatchEvent>("directory-changed", (event) => {
      profileUiEventHandler("file-watcher", "directory-changed", () =>
        handleEvent("directory-changed", event.payload),
      );
    });

    const unlistenGitMetadata = await listen<TauriFileWatchEvent>("git-metadata-changed", (event) =>
      profileUiEventHandler("file-watcher", "git-metadata-changed", () =>
        handleGitMetadataEvent(event.payload),
      ),
    );

    // Only run the startup harness git cleanup once a workspace is resolved.
    // Scheduling it before workspace selection (e.g. first run on a fresh
    // machine) makes the backend fail to resolve the workspace root and surfaces
    // a scary "Could not resolve Pivan workspace root" error banner.
    const startupWorkspaceRoot = getState().workspace.summary?.root ?? null;
    if (startupWorkspaceRoot) {
      syncNativeGitStartupForWorkspaceRoot(dispatch, getState, startupWorkspaceRoot);
    }

    unlistenFileFn = unlistenFile;
    unlistenDirFn = unlistenDir;
    unlistenGitMetadataFn = unlistenGitMetadata;
    return () => stopFileWatcherListener();
  })();

  return startPromise;
}

function stopFileWatcherListener(): void {
  stopScheduledHarnessGitRefresh();
  resetNativeGitStartupLifecycle();
  resetHarnessGitCleanupScheduler();
  resetStaleDevProcessCleanupScheduler();
  if (unlistenFileFn) {
    unlistenFileFn();
    unlistenFileFn = null;
  }
  if (unlistenDirFn) {
    unlistenDirFn();
    unlistenDirFn = null;
  }
  if (unlistenGitMetadataFn) {
    unlistenGitMetadataFn();
    unlistenGitMetadataFn = null;
  }
}
