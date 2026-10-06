// Optional legacy-compatible facts from one actual Bash invocation; never a
// current-selection/environment fallback or a filesystem permission.
export type ToolLogOrigin = {
  workspaceRoot: string;
  cwd: string;
  values: Record<string, string>;
  pathAliases?: Record<string, string>;
  sessionId: string;
  toolCallId: string;
};
const allowed =
  /^(?:PIVAN_(?:WORKSPACE_ROOT|TASK_PATH|TASK_SCRATCH|EPIC_PATH|REPO_PATH|REPOSITORIES_ROOT|WORKTREE_ROOT|SOURCE_WORKTREE|EPIC_ID|REPO_NAME)|PIVAN_SOURCE_REPO_[0-9]+_WORKTREE)$/;
export function parseToolLogOrigin(value: unknown, toolCallId: string): ToolLogOrigin | undefined {
  if (!value || typeof value !== "object" || JSON.stringify(value).length > 64 * 1024) return;
  const raw = value as Record<string, unknown>;
  const text = (v: unknown): v is string =>
    typeof v === "string" &&
    v.length > 0 &&
    v.length <= 8192 &&
    !v.includes("\0") &&
    !v.includes("\n") &&
    !v.includes("\r");
  if (
    raw.toolCallId !== toolCallId ||
    !text(raw.workspaceRoot) ||
    !raw.workspaceRoot.startsWith("/") ||
    !text(raw.cwd) ||
    !raw.cwd.startsWith("/") ||
    !text(raw.sessionId) ||
    !raw.values ||
    typeof raw.values !== "object"
  )
    return;
  const values = Object.fromEntries(
    Object.entries(raw.values).filter(([name, v]) => allowed.test(name) && text(v)),
  );
  const pathAliases =
    raw.pathAliases && typeof raw.pathAliases === "object"
      ? Object.fromEntries(
          Object.entries(raw.pathAliases).filter(
            ([name, v]) => name.startsWith("/") && text(name) && text(v) && v.startsWith("/"),
          ),
        )
      : undefined;
  return {
    workspaceRoot: raw.workspaceRoot,
    cwd: raw.cwd,
    sessionId: raw.sessionId,
    toolCallId,
    values,
    pathAliases,
  };
}
