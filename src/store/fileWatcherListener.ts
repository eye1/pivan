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
  refreshLiveCockpitContentForTouchedFiles,
} from "./thunks/harnessThunks";
import { classifyGitSyncPath } from "../lib/gitSync";
import { wasRecentlySaved } from "./recentlySaved";
import { tracePerformance } from "../lib/performanceTrace";

interface TauriFileWatchEvent {
  path: string;
  kind: string;
}

let unlistenFileFn: UnlistenFn | null = null;
let unlistenDirFn: UnlistenFn | null = null;
let unlistenGitMetadataFn: UnlistenFn | null = null;
let startPromise: Promise<() => void> | null = null;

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

function isLiveCockpitArtifactPath(path: string, state: RootState): boolean {
  const liveSessionId = state.harness.liveCockpitSessionId;
  if (liveSessionId === null) return false;
  const session = state.sessions.byId[liveSessionId];
  if (!session) return false;
  return (
    path === session.cockpitChecklistPath ||
    path === session.cockpitTracePath ||
    path === session.cockpitPlanPath
  );
}

/** Wider debounce for git status (runs across all repos — expensive). */
const GIT_DEBOUNCE_MS = 200;
/** Debounce git metadata bursts from commits/rebases/checkouts across root + repos/*. */
const GIT_METADATA_DEBOUNCE_MS = 1000;
const HARNESS_CLEANUP_COOLDOWN_MS = 5 * 60 * 1000;
const HARNESS_CLEANUP_STARTUP_DELAY_MS = 1000;
let lastHarnessCleanupAttemptAt = Number.NEGATIVE_INFINITY;
let scheduledHarnessCleanup: ReturnType<typeof setTimeout> | null = null;
let scheduledHarnessCleanupReasonPath: string | null = null;

export async function startFileWatcherListener(
  dispatch: AppDispatch,
  getState: () => RootState,
): Promise<() => void> {
  if (startPromise) {
    await startPromise;
  }

  startPromise = (async () => {
    stopFileWatcherListener();
    lastHarnessCleanupAttemptAt = Number.NEGATIVE_INFINITY;

    const schedules = new Map<string, ReturnType<typeof setTimeout>>();
    const cockpitRefreshPaths = new Set<string>();
    const pendingGitSyncPaths = new Set<string>();

    const coalescedDispatch = (targetName: string, fn: () => void, delayMs = 50) => {
      const existing = schedules.get(targetName);
      if (existing) clearTimeout(existing);
      tracePerformance("fileWatcherSchedule", { targetName, delayMs });
      schedules.set(
        targetName,
        setTimeout(() => {
          schedules.delete(targetName);
          const startedAt = performance.now();
          fn();
          const durationMs = performance.now() - startedAt;
          tracePerformance("fileWatcherDispatch", {
            targetName,
            durationMs: Math.round(durationMs),
          });
        }, delayMs),
      );
    };

    const dispatchHarnessCleanup = (reasonPath: string) => {
      lastHarnessCleanupAttemptAt = Date.now();
      tracePerformance("harnessGitCleanupDispatch", { reasonPath });
      dispatch(runHarnessGitCleanup({ reasonPath }));
    };

    const scheduleHarnessCleanup = (reasonPath: string, delayMs: number) => {
      scheduledHarnessCleanupReasonPath = reasonPath;
      if (scheduledHarnessCleanup !== null) {
        clearTimeout(scheduledHarnessCleanup);
      }
      tracePerformance("harnessGitCleanupSchedule", { reasonPath, delayMs });
      scheduledHarnessCleanup = setTimeout(() => {
        scheduledHarnessCleanup = null;
        const scheduledReasonPath = scheduledHarnessCleanupReasonPath ?? reasonPath;
        scheduledHarnessCleanupReasonPath = null;
        dispatchHarnessCleanup(scheduledReasonPath);
      }, delayMs);
    };

    const requestHarnessCleanup = (reasonPath: string) => {
      const now = Date.now();
      const remainingMs = lastHarnessCleanupAttemptAt + HARNESS_CLEANUP_COOLDOWN_MS - now;
      if (remainingMs <= 0) {
        if (scheduledHarnessCleanup !== null) {
          clearTimeout(scheduledHarnessCleanup);
          scheduledHarnessCleanup = null;
          scheduledHarnessCleanupReasonPath = null;
        }
        dispatchHarnessCleanup(reasonPath);
        return;
      }
      scheduleHarnessCleanup(reasonPath, remainingMs);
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
      coalescedDispatch("refreshGitFromMetadata", refreshGitFromMetadata, GIT_METADATA_DEBOUNCE_MS);
    };

    const handleEvent = (eventKind: FileWatchEventKind, payload: TauriFileWatchEvent) => {
      const event: FileWatchEvent = { kind: eventKind, path: payload.path, subKind: payload.kind };
      tracePerformance("fileWatcherEvent", {
        eventKind,
        path: payload.path,
        subKind: payload.kind,
      });

      if (eventKind === "file-changed") {
        const workspaceRoot = getState().workspace.summary?.root ?? null;
        const classification = classifyGitSyncPath(payload.path, workspaceRoot);
        if (classification.className !== "ignored") {
          pendingGitSyncPaths.add(classification.path);
          coalescedDispatch("markPendingGitSyncPaths", () => {
            const paths = [...pendingGitSyncPaths];
            pendingGitSyncPaths.clear();
            paths.forEach((path) => dispatch(gitSyncPathMarked(path)));
          });

          requestHarnessCleanup(classification.path);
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
      });

      if (eventKind === "file-changed") {
        if (isLiveCockpitArtifactPath(payload.path, getState())) {
          cockpitRefreshPaths.add(payload.path);
          coalescedDispatch("refreshLiveCockpitContent", () => {
            const paths = [...cockpitRefreshPaths];
            cockpitRefreshPaths.clear();
            dispatch(refreshLiveCockpitContentForTouchedFiles(paths));
          });
        }

        const taskPath = deriveTaskPathFromLockPath(payload.path, getState());
        if (taskPath) {
          dispatch(
            processTaskActivatedForLivePiRpcSession({ taskPath, filePaths: [payload.path] }),
          );
        }
      }

      if (routes.refreshTabs) {
        coalescedDispatch("refreshTabs", () => {
          dispatch(refreshOpenCleanTabsFromDisk(routes.refreshTabs!));
        });
      }
      if (routes.refreshWorkspaceSummary) {
        coalescedDispatch("refreshWorkspaceSummary", () => {
          dispatch(refreshWorkspaceSummary());
        });
      }
      if (routes.refreshGitData) {
        coalescedDispatch(
          "loadAllGitStatus",
          () => dispatch(loadAllGitStatus({ background: true, throttle: true })),
          GIT_DEBOUNCE_MS,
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
        coalescedDispatch("ensureDirectoryLoaded", () => {
          dispatch(
            ensureDirectoryLoaded({
              path: routes.reloadDirectory!,
              forceRefresh: true,
              silent: true,
            }),
          );
        });
      }
    };

    const unlistenFile = await listen<TauriFileWatchEvent>("file-changed", (event) => {
      handleEvent("file-changed", event.payload);
    });

    const unlistenDir = await listen<TauriFileWatchEvent>("directory-changed", (event) => {
      handleEvent("directory-changed", event.payload);
    });

    const unlistenGitMetadata = await listen<TauriFileWatchEvent>("git-metadata-changed", (event) =>
      handleGitMetadataEvent(event.payload),
    );

    const startupReasonPath = getState().workspace.summary?.root ?? "startup";
    scheduleHarnessCleanup(startupReasonPath, HARNESS_CLEANUP_STARTUP_DELAY_MS);

    unlistenFileFn = unlistenFile;
    unlistenDirFn = unlistenDir;
    unlistenGitMetadataFn = unlistenGitMetadata;
    return () => stopFileWatcherListener();
  })();

  return startPromise;
}

function stopFileWatcherListener(): void {
  if (scheduledHarnessCleanup !== null) {
    clearTimeout(scheduledHarnessCleanup);
    scheduledHarnessCleanup = null;
    scheduledHarnessCleanupReasonPath = null;
  }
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
