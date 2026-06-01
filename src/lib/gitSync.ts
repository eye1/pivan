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
  "/.repohub-gui-state-log/",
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

function isHarnessSyncPath(relativePath: string): boolean {
  return (
    relativePath === "CLAUDE.md" ||
    relativePath === "README.md" ||
    relativePath === "SETUP.md" ||
    relativePath === "MEMORY.md" ||
    relativePath === "repos.md" ||
    relativePath === ".claude/settings.json" ||
    relativePath.startsWith(".claude/commands/") ||
    relativePath.startsWith(".claude/hooks/") ||
    relativePath.endsWith("/checklist.md") ||
    relativePath.endsWith("/plan.md") ||
    relativePath.endsWith("/trace.md") ||
    relativePath.endsWith("/epic.md") ||
    relativePath.endsWith("/INDEX.md") ||
    relativePath.endsWith("/.lock")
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

  if (isHarnessSyncPath(relativePath)) {
    return { path: normalizedPath, relativePath, className: "harness" };
  }

  return { path: normalizedPath, relativePath, className: "workspace" };
}
