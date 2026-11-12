import type { TaskSummary, WorkspaceSummary } from "../../../types";
import type { KanbanRepository } from "../../../shared/kanban";
import type { GitRepoStatus } from "../../../shared/git";
import type { SourceCheckout } from "../../../services/sourceBrowser";
import { isCanonicalTaskId, isCanonicalTaskDirectory } from "../../../lib/taskIdentity";

export type TaskResource = {
  id: string;
  role: "Primary clone" | "Worktree" | "Scratch" | "Artifacts" | "Legacy content";
  repository: string | null;
  branch: string | null;
  path: string | null;
  source?: SourceCheckout;
  reason: string | null;
};

/** Require the displayed task's exact canonical identity in the selected workspace. */
function canonicalTaskLocation(summary: WorkspaceSummary | null, task: TaskSummary) {
  if (!summary || !isCanonicalTaskId(task.id)) return null;
  const epic = summary.epics.find((epic) =>
    epic.tasks.some((candidate) => candidate.path === task.path && candidate.id === task.id),
  );
  const root = summary.root.replace(/\/$/, "");
  if (
    !root.startsWith("/") ||
    root
      .slice(1)
      .split("/")
      .some((part) => !part || part === "." || part === "..") ||
    !epic ||
    !/^E(?!0000)\d{4}$/.test(epic.id) ||
    !epic.path.startsWith(`${root}/epics/${epic.id}-`) ||
    !/^E\d{4}-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(epic.path.slice(`${root}/epics/`.length))
  )
    return null;
  if (
    !task.path.startsWith(`${epic.path}/${task.id}-`) ||
    !isCanonicalTaskDirectory(task.path.slice(epic.path.length + 1))
  )
    return null;
  return { root, epicId: epic.id, taskId: task.id, taskPath: task.path };
}

export function taskScratchPath(
  summary: WorkspaceSummary | null,
  task: TaskSummary,
): string | null {
  const location = canonicalTaskLocation(summary, task);
  return location ? `${location.root}/tmp/${location.epicId}/${location.taskId}` : null;
}

/** Local resources never depend on source catalog or repository association. */
export function projectTaskLocalFolders(
  summary: WorkspaceSummary | null,
  task: TaskSummary,
): TaskResource[] {
  const location = canonicalTaskLocation(summary, task);
  return (["Scratch", "Artifacts", "Legacy content"] as const).map((role) => ({
    id: role === "Legacy content" ? "content" : role.toLowerCase(),
    role,
    repository: null,
    branch: null,
    path: !location
      ? null
      : role === "Legacy content"
        ? `${location.taskPath}/content`
        : `${location.root}/${role === "Scratch" ? "tmp" : "artifacts"}/${location.epicId}/${location.taskId}`,
    reason: location ? null : `Canonical task ${role.toLowerCase()} identity unavailable.`,
  }));
}

/** Exact identities only: owner qualifiers, branch strings and physical paths are never guessed. */
export function projectTaskSources(
  repositories: readonly KanbanRepository[],
  catalog: readonly SourceCheckout[],
  inventory: {
    phase: string;
    error: string | null;
    statuses:
      readonly Pick<GitRepoStatus, "repoRoot" | "repoName" | "branch" | "rootKind">[] | null;
  },
  catalogReason: string | null,
): TaskResource[] {
  if (!repositories.length)
    return [
      {
        id: "association",
        role: "Worktree",
        repository: null,
        branch: null,
        path: null,
        reason: "No task repository metadata recorded.",
      },
    ];
  const rows: TaskResource[] = [];
  const names = [...new Set(repositories.map((repo) => repo.name))].sort();
  for (const name of names) {
    const records = repositories.filter((repo) => repo.name === name);
    const branches = [...new Set(records.map((repo) => repo.featureBranch))];
    const branch = branches.length === 1 ? branches[0] : null;
    const base = { repository: name || null, branch };
    const associationReason = !name.trim()
      ? "Repository identity unavailable."
      : branches.length > 1
        ? "Conflicting task repository records."
        : null;
    const entries = catalog.filter((checkout) => checkout.repository === name);
    for (const role of ["Primary clone", "Worktree"] as const) {
      const prefix = `${name}:${role}`;
      const reason =
        associationReason ??
        (role === "Worktree" && !branch ? "No task feature branch recorded." : null);
      // A pending scan retains completed exact association facts. Unknown/failed
      // observations are not success; completed removal/conflict still wins.
      const freshnessReason =
        catalogReason ??
        (role === "Worktree" &&
        inventory.phase !== "ready" &&
        !(inventory.phase === "loading" && inventory.statuses !== null)
          ? (inventory.error ?? "Complete Git inventory unavailable or loading.")
          : null);
      if (reason) {
        rows.push({ ...base, id: prefix, role, path: null, reason });
        continue;
      }
      const candidates = entries.filter(
        (checkout) => checkout.kind === (role === "Worktree" ? "worktree" : "primary"),
      );
      const paths = [...new Set(candidates.map((checkout) => checkout.path))].sort();
      let count = 0;
      for (const path of paths) {
        const evidence = catalog.filter((checkout) => checkout.path === path);
        const conflictingCatalog = evidence.some(
          (entry) =>
            entry.repository !== name ||
            entry.kind !== candidates[0]?.kind ||
            entry.name !== evidence[0].name,
        );
        const git = inventory.statuses?.filter((status) => status.repoRoot === path) ?? [];
        const matchingGit = git.some(
          (status) =>
            status.repoName === name &&
            status.branch === branch &&
            status.rootKind === "feature-worktree",
        );
        if (role === "Worktree" && !matchingGit) continue;
        const conflictingGit =
          role === "Worktree" &&
          git.some(
            (status) =>
              status.repoName !== name ||
              status.branch !== branch ||
              status.rootKind !== "feature-worktree",
          );
        const source = evidence[0];
        rows.push({
          ...base,
          id: `${prefix}:${path}`,
          role,
          path,
          source,
          reason:
            conflictingCatalog || conflictingGit
              ? "Conflicting checkout evidence; association uncertain."
              : freshnessReason,
        });
        count += 1;
      }
      if (!count)
        rows.push({
          ...base,
          id: prefix,
          role,
          path: null,
          reason:
            freshnessReason ??
            (role === "Worktree"
              ? "No admitted worktree matches this repository and feature branch."
              : "Primary clone unavailable or repository identity unconfirmed."),
        });
    }
  }
  return rows;
}
