import { isTaskDirectoryCandidate } from "../../../lib/taskIdentity";
import {
  isScratchPath,
  isWorkspaceBrowserVisible,
  visibleScratchDirectories,
} from "./visibleDirectories";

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
  requestLocalHarnessCheck: boolean;
}

export interface FileWatchRouterState {
  tabs: { byId: Record<string, { kind: string; path: string }> };
  workspace: {
    summary: { root: string; repositoriesRoot?: string } | null;
    expandedPaths: string[];
    directoryEntries?: Record<string, Array<{ path: string }>>;
  };
  uiPrefs?: {
    sidebarView?: string;
    filesSubtab?: string;
    sidebarHidden?: boolean;
  };
  git?: { comparisonContexts?: Record<string, { active?: boolean }> };
}

function normalizePath(path: string): string {
  return path.replace(/\\/g, "/");
}

function relativeWorkspacePath(path: string, root: string | null | undefined): string | null {
  if (!root) return null;
  const normalizedRoot = normalizePath(root).replace(/\/$/, "");
  const normalizedPath = normalizePath(path);
  if (!normalizedPath.startsWith(`${normalizedRoot}/`)) return null;
  return normalizedPath.slice(normalizedRoot.length + 1);
}

function isTaskArtifact(relative: string, filenames: Set<string>): boolean {
  const parts = relative.split("/");
  return (
    parts.length === 4 &&
    parts[0] === "epics" &&
    /^E\d{4}-/.test(parts[1]) &&
    isTaskDirectoryCandidate(parts[2]) &&
    filenames.has(parts[3])
  );
}

// Successor display readiness also depends on canonical artifacts and lock ownership.
// Use the existing coalesced summary refresh lane, never launch/consent actions.
const SUMMARY_RELEVANT_TASK_FILES = new Set([
  "checklist.md",
  "kanban.json",
  "plan.md",
  "trace.md",
  "tech-spec.md",
  ".lock",
]);
const LOCAL_HARNESS_CHECK_TASK_FILES = new Set(["checklist.md"]);

function isWorkspaceSummaryPath(path: string, root: string | null | undefined): boolean {
  const relative = relativeWorkspacePath(path, root);
  if (!relative) return false;
  if (
    relative === "README.md" ||
    relative === ".pivan/task-id-associations.json" ||
    relative === ".pivan/task-successors/ledger.json"
  )
    return true;
  if (/^epics\/E\d{4}-[^/]+\/(INDEX\.md|epic\.md)$/.test(relative)) return true;
  return isTaskArtifact(relative, SUMMARY_RELEVANT_TASK_FILES);
}

function isRepositoriesSummaryDirectory(
  path: string,
  repositoriesRoot: string | null | undefined,
): boolean {
  if (!repositoriesRoot) return false;
  const normalizedRoot = normalizePath(repositoriesRoot).replace(/\/$/, "");
  const normalizedPath = normalizePath(path).replace(/\/$/, "");
  if (normalizedPath === normalizedRoot) return true;
  const relative = relativeWorkspacePath(normalizedPath, normalizedRoot);
  return relative !== null && !relative.includes("/");
}

function isExternalRepositorySourceFile(
  path: string,
  repositoriesRoot: string | null | undefined,
): boolean {
  const relative = relativeWorkspacePath(path, repositoriesRoot);
  if (!relative || !relative.includes("/")) return false;
  return !relative.includes("/.git/");
}

function isSummaryRelevantEpicDirectory(path: string, root: string | null | undefined): boolean {
  const relative = relativeWorkspacePath(path, root);
  if (!relative) return false;
  if (relative === "epics") return true;
  const parts = relative.split("/");
  if (parts.length === 2 && parts[0] === "epics" && /^E\d{4}-/.test(parts[1])) return true;
  if (
    parts.length === 3 &&
    parts[0] === "epics" &&
    /^E\d{4}-/.test(parts[1]) &&
    isTaskDirectoryCandidate(parts[2])
  ) {
    return true;
  }
  return false;
}

function isLocalHarnessCheckPath(path: string, root: string | null | undefined): boolean {
  const relative = relativeWorkspacePath(path, root);
  if (!relative || relative.startsWith("repos/") || relative.startsWith("tmp/")) return false;
  if (
    [
      "AGENTS.md",
      "CLAUDE.md",
      "README.md",
      "SETUP.md",
      ".pivan/task-id-associations.json",
    ].includes(relative)
  )
    return true;
  if (/^epics\/E\d{4}-[^/]+\/(INDEX\.md|epic\.md)$/.test(relative)) return true;
  if (isTaskArtifact(relative, LOCAL_HARNESS_CHECK_TASK_FILES)) return true;
  return relative.startsWith(".agents/") || relative.startsWith(".github/workflows/");
}

function hasOpenGitDiffTab(state: FileWatchRouterState): boolean {
  return Object.values(state.tabs.byId).some((tab) => tab.kind === "git-diff");
}

/** Details is a manual observation, not an automatic Git consumer. */
export function isGitSurfaceLive(state: FileWatchRouterState): boolean {
  return (
    state.uiPrefs?.sidebarView === "diff" ||
    hasOpenGitDiffTab(state) ||
    Object.values(state.git?.comparisonContexts ?? {}).some((context) => context.active !== false)
  );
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
    requestLocalHarnessCheck: false,
  };

  const { path, kind } = event;
  const workspaceRelative = relativeWorkspacePath(path, state.workspace.summary?.root);
  if (workspaceRelative === "repos" || workspaceRelative?.startsWith("repos/")) {
    return routes;
  }
  if (
    kind === "file-changed" &&
    isExternalRepositorySourceFile(path, state.workspace.summary?.repositoriesRoot)
  ) {
    return routes;
  }

  const root = state.workspace.summary?.root;
  if (root && isScratchPath(root, path)) {
    const visible = visibleScratchDirectories(state);
    const parent = path.substring(0, path.lastIndexOf("/"));
    if (kind === "directory-changed") {
      routes.reloadDirectory =
        event.subKind !== "deleted" && visible.includes(path)
          ? path
          : visible.includes(parent) || (parent === root && isWorkspaceBrowserVisible(state))
            ? parent
            : null;
    } else {
      routes.refreshTabs = Object.values(state.tabs.byId).some(
        (tab) => (tab.kind === "project-file" || tab.kind === "task-artifact") && tab.path === path,
      )
        ? path
        : null;
      if (
        visible.includes(parent) &&
        (event.subKind === "deleted" ||
          !state.workspace.directoryEntries?.[parent]?.some((entry) => entry.path === path))
      )
        routes.reloadDirectory = parent;
    }
    return routes; // Scratch browsing never wakes summary, Git or harness work.
  }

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

    if (isWorkspaceSummaryPath(path, state.workspace.summary?.root)) {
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
      "/.pivan-state-log/",
      "/.pi/",
    ];
    const isNoisyPath = NOISY_SEGMENTS.some((seg) => path.includes(seg));
    routes.refreshGitData = !isNoisyPath && event.subKind !== "deleted" && isGitSurfaceLive(state);

    const parent = path.substring(0, path.lastIndexOf("/"));
    if (parent && state.workspace.expandedPaths.includes(parent)) {
      const knownEntries = state.workspace.directoryEntries?.[parent];
      const isKnownEntry = knownEntries?.some((entry) => entry.path === path) ?? false;
      // Existing-file content writes cannot alter the directory listing. Reload
      // only for deletes or paths absent from the current controlled tree so
      // create/delete discovery remains correct without content-write churn.
      if (event.subKind === "deleted" || !isKnownEntry) {
        routes.reloadDirectory = parent;
      }
    }

    routes.requestLocalHarnessCheck =
      event.subKind !== "deleted" && isLocalHarnessCheckPath(path, state.workspace.summary?.root);
  }

  if (kind === "directory-changed") {
    // Includes non-recursive repository/worktree listing changes (removal or creation).
    routes.refreshGitData = isGitSurfaceLive(state);
    const parent = path.substring(0, path.lastIndexOf("/"));

    if (state.workspace.expandedPaths.includes(path)) {
      routes.reloadDirectory = path;
    } else if (parent && state.workspace.expandedPaths.includes(parent)) {
      routes.reloadDirectory = parent;
    }

    if (isSummaryRelevantEpicDirectory(path, state.workspace.summary?.root)) {
      routes.refreshWorkspaceSummary = true;
      routes.requestLocalHarnessCheck = true;
    } else if (isRepositoriesSummaryDirectory(path, state.workspace.summary?.repositoriesRoot)) {
      routes.refreshWorkspaceSummary = true;
    }
  }

  return routes;
}
