type GitSyncPathClass = "ignored" | "harness" | "workspace";

export interface GitSyncPathClassification {
  path: string;
  relativePath: string | null;
  className: GitSyncPathClass;
}

const NOISY_SEGMENTS = [
  "/node_modules/",
  "/.git/",
  "/target/",
  "/dist/",
  "/coverage/",
  "/.pivan-state-log/",
  "/__pycache__/",
  "/.pytest_cache/",
  "/.idea/",
  "/.vscode/",
  "/.pi/",
];

const NOISY_SUFFIXES = ["/.DS_Store"];

function normalizeFsPath(path: string): string {
  return path.replace(/\\/g, "/");
}

function workspaceRelativePath(
  path: string,
  workspaceRoot: string | null | undefined,
): string | null {
  if (!workspaceRoot) return null;
  const normalizedPath = normalizeFsPath(path);
  const normalizedRoot = normalizeFsPath(workspaceRoot).replace(/\/$/, "");
  if (normalizedPath === normalizedRoot) return "";
  const prefix = `${normalizedRoot}/`;
  if (!normalizedPath.startsWith(prefix)) return null;
  return normalizedPath.slice(prefix.length);
}

const EPIC_PATH_PREFIX = /^epics\/E[^/]+/;
const TASK_PATH_PREFIX = /^epics\/E[^/]+\/T[^/]+/;

function isOperationalStateSyncPath(relativePath: string): boolean {
  return (
    relativePath === "README.md" ||
    /^epics\/E[^/]+\/INDEX\.md$/.test(relativePath) ||
    /^epics\/E[^/]+\/epic\.md$/.test(relativePath) ||
    /^epics\/E[^/]+\/repos\.md$/.test(relativePath) ||
    /^epics\/E[^/]+\/notes\.md$/.test(relativePath) ||
    /^epics\/E[^/]+\/T[^/]+\/\.lock$/.test(relativePath) ||
    /^epics\/E[^/]+\/T[^/]+\/(checklist|plan|trace|friction|tech-spec)\.md$/.test(relativePath) ||
    /^epics\/E[^/]+\/T[^/]+\/kanban\.json$/.test(relativePath) ||
    /^epics\/E[^/]+\/T[^/]+\/(state\/)?(delivery-facts|close-operation|closure)\.json$/.test(
      relativePath,
    )
  );
}

function isDeniedReviewedDeliverable(relativePath: string): boolean {
  return (
    relativePath.startsWith("repohub-gui/") ||
    relativePath.startsWith("scripts/") ||
    relativePath.startsWith(".github/") ||
    relativePath.startsWith(".agents/commands/") ||
    relativePath.startsWith(".agents/skills/") ||
    relativePath.startsWith(".claude/commands/") ||
    relativePath.startsWith(".claude/hooks/") ||
    relativePath.startsWith(".pi/") ||
    (TASK_PATH_PREFIX.test(relativePath) && relativePath.includes("/content/")) ||
    (EPIC_PATH_PREFIX.test(relativePath) && relativePath.includes("/content/"))
  );
}

export function classifyGitSyncPath(
  path: string,
  workspaceRoot: string | null | undefined,
): GitSyncPathClassification {
  const normalizedPath = normalizeFsPath(path);
  const relativePath = workspaceRelativePath(normalizedPath, workspaceRoot);

  if (relativePath === null || relativePath === "") {
    return { path: normalizedPath, relativePath, className: "ignored" };
  }

  const normalizedForSegments = `/${relativePath}`;
  if (
    NOISY_SEGMENTS.some((segment) => normalizedForSegments.includes(segment)) ||
    NOISY_SUFFIXES.some((suffix) => normalizedForSegments.endsWith(suffix)) ||
    relativePath === "repos" ||
    relativePath.startsWith("repos/")
  ) {
    return { path: normalizedPath, relativePath, className: "ignored" };
  }

  if (isOperationalStateSyncPath(relativePath)) {
    return { path: normalizedPath, relativePath, className: "harness" };
  }

  if (isDeniedReviewedDeliverable(relativePath)) {
    return { path: normalizedPath, relativePath, className: "workspace" };
  }

  return { path: normalizedPath, relativePath, className: "workspace" };
}
