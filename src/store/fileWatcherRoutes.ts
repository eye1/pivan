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
  refreshGitStatus: boolean;
  reloadDirectory: string | null;
}

export interface FileWatchRouterState {
  tabs: { byId: Record<string, OpenTab> };
  workspace: {
    summary: { root: string } | null;
    expandedPaths: string[];
  };
}

/** Pure routing: maps a filesystem event to the set of thunks to dispatch. */
export function computeFileWatchRoutes(
  event: FileWatchEvent,
  state: FileWatchRouterState,
): FileWatchRoutes {
  const routes: FileWatchRoutes = {
    refreshTabs: null,
    refreshWorkspaceSummary: false,
    refreshGitStatus: false,
    reloadDirectory: null,
  };

  const { path, kind } = event;

  if (kind === "file-changed") {
    const hitPath =
      Object.values(state.tabs.byId).find(
        (tab) =>
          (tab.kind === "project-file" || tab.kind === "task-artifact") && tab.path === path,
      )?.path ?? null;
    if (hitPath) {
      routes.refreshTabs = hitPath;
    }

    const isEpicArtifact =
      path.includes("/epics/") &&
      (path.endsWith("/checklist.md") || path.endsWith("/plan.md") || path.endsWith("/trace.md"));
    if (isEpicArtifact) {
      routes.refreshWorkspaceSummary = true;
    }

    routes.refreshGitStatus = event.subKind !== "deleted";

    const parent = path.substring(0, path.lastIndexOf("/"));
    if (parent && state.workspace.expandedPaths.includes(parent)) {
      routes.reloadDirectory = parent;
    }
  }

  if (kind === "directory-changed") {
    const parent = path.substring(0, path.lastIndexOf("/"));

    // Reload the affected directory itself if expanded.
    // Reload its parent if expanded (covers new subdirs/files — macOS
    // FSEvents doesn't emit parent-dir events for child creation).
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
