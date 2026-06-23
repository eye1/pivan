import type { OpenTab } from "../types";

export type FileWatchEventKind = "file-changed" | "directory-changed";

export interface FileWatchEvent {
  kind: FileWatchEventKind;
  path: string;
  /** Sub-kind from the Rust watcher: "modified" | "deleted". Only meaningful for file-changed. */
  subKind: string;
}

export interface FileWatchRoutes {
  refreshTabs: string | null;
  refreshWorkspaceSummary: boolean;
  refreshGitData: boolean;
  refreshDiffPath: string | null;
  reloadDirectory: string | null;
}

export interface FileWatchRouterState {
  tabs: { byId: Record<string, OpenTab> };
  workspace: {
    summary: { root: string } | null;
    expandedPaths: string[];
  };
  uiPrefs?: {
    sidebarView?: string;
  };
}

function hasOpenGitDiffTab(state: FileWatchRouterState): boolean {
  return Object.values(state.tabs.byId).some((tab) => tab.kind === "git-diff");
}

/** Git scans are expensive; only keep them live while the diff surface is actually visible. */
export function isGitSurfaceLive(state: FileWatchRouterState): boolean {
  return state.uiPrefs?.sidebarView === "diff" || hasOpenGitDiffTab(state);
}

/** Pure routing: maps a filesystem event to the set of thunks to dispatch. */
export function computeFileWatchRoutes(
  event: FileWatchEvent,
  state: FileWatchRouterState,
): FileWatchRoutes {
  const routes: FileWatchRoutes = {
    refreshTabs: null,
    refreshWorkspaceSummary: false,
    refreshGitData: false,
    refreshDiffPath: null,
    reloadDirectory: null,
  };

  const { path, kind } = event;

  if (kind === "file-changed") {
    const hitPath =
      Object.values(state.tabs.byId).find(
        (tab) => (tab.kind === "project-file" || tab.kind === "task-artifact") && tab.path === path,
      )?.path ?? null;
    if (hitPath) {
      routes.refreshTabs = hitPath;
    }

    const gitDiffPath =
      Object.values(state.tabs.byId).find((tab) => tab.kind === "git-diff" && tab.path === path)
        ?.path ?? null;
    if (gitDiffPath) {
      routes.refreshDiffPath = gitDiffPath;
    }

    const isEpicArtifact =
      path.includes("/epics/") &&
      (path.endsWith("/checklist.md") ||
        path.endsWith("/trace.md") ||
        path.endsWith("/friction.md") ||
        path.endsWith("/plan.md") ||
        path.endsWith("/kanban.md"));
    if (isEpicArtifact) {
      routes.refreshWorkspaceSummary = true;
    }

    // Skip git refresh for paths that cannot affect tracked working-tree state.
    // node_modules, Rust build artifacts, frontend dist, coverage reports, and git
    // internals all produce watcher noise but are never shown in `git status`.
    const NOISY_SEGMENTS = [
      "/node_modules/",
      "/.git/",
      "/target/",
      "/dist/",
      "/coverage/",
      "/.repohub-gui-state-log/",
      "/.pi/",
    ];
    const isNoisyPath = NOISY_SEGMENTS.some((seg) => path.includes(seg));
    routes.refreshGitData = !isNoisyPath && event.subKind !== "deleted" && isGitSurfaceLive(state);

    const parent = path.substring(0, path.lastIndexOf("/"));
    if (parent && state.workspace.expandedPaths.includes(parent)) {
      routes.reloadDirectory = parent;
    }
  }

  if (kind === "directory-changed") {
    const parent = path.substring(0, path.lastIndexOf("/"));

    if (state.workspace.expandedPaths.includes(path)) {
      routes.reloadDirectory = path;
    } else if (parent && state.workspace.expandedPaths.includes(parent)) {
      routes.reloadDirectory = parent;
    }

    const root = state.workspace.summary?.root;
    const epicsDir = root ? `${root}/epics` : null;
    if (epicsDir && path.startsWith(epicsDir)) {
      routes.refreshWorkspaceSummary = true;
    }
  }

  return routes;
}
