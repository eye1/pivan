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
    // Distinct literal feature branches are independent allocations, not conflicts.
    const branches = [
      ...new Set(repositories.filter((repo) => repo.name === name).map((r) => r.featureBranch)),
    ].sort((a, b) => (a === b ? 0 : a === null ? -1 : b === null ? 1 : a < b ? -1 : 1));
    const identityReason = !name.trim() ? "Repository identity unavailable." : null;
    const entries = catalog.filter((checkout) => checkout.repository === name);
    // One primary clone per logical repository, never decorated with an allocation branch.
    rows.push(
      ...resolveRole(name, null, "Primary clone", `${name}:Primary clone`, identityReason, false),
    );
    for (const branch of branches) {
      const prefix =
        branches.length > 1 ? `${name}:Worktree:${JSON.stringify(branch)}` : `${name}:Worktree`;
      const reason = identityReason ?? (!branch ? "No task feature branch recorded." : null);
      rows.push(...resolveRole(name, branch, "Worktree", prefix, reason, true));
    }

    function resolveRole(
      name: string,
      branch: string | null,
      role: "Primary clone" | "Worktree",
      prefix: string,
      reason: string | null,
      worktree: boolean,
    ): TaskResource[] {
      const base = { repository: name || null, branch };
      // A pending scan retains completed exact association facts. Unknown/failed
      // observations are not success; completed removal/conflict still wins.
      const freshnessReason =
        catalogReason ??
        (worktree &&
        inventory.phase !== "ready" &&
        !(inventory.phase === "loading" && inventory.statuses !== null)
          ? (inventory.error ?? "Complete Git inventory unavailable or loading.")
          : null);
      if (reason) return [{ ...base, id: prefix, role, path: null, reason }];
      const kind = worktree ? "worktree" : "primary";
      const candidates = entries.filter((checkout) => checkout.kind === kind);
      const paths = [...new Set(candidates.map((checkout) => checkout.path))].sort();
      const resolved: TaskResource[] = [];
      for (const path of paths) {
        const evidence = catalog.filter((checkout) => checkout.path === path);
        const conflictingCatalog = evidence.some(
          (entry) =>
            entry.repository !== name || entry.kind !== kind || entry.name !== evidence[0].name,
        );
        const git = inventory.statuses?.filter((status) => status.repoRoot === path) ?? [];
        const matchingGit = git.some(
          (status) =>
            status.repoName === name &&
            status.branch === branch &&
            status.rootKind === "feature-worktree",
        );
        if (worktree && !matchingGit) continue;
        const conflictingGit =
          worktree &&
          git.some(
            (status) =>
              status.repoName !== name ||
              status.branch !== branch ||
              status.rootKind !== "feature-worktree",
          );
        resolved.push({
          ...base,
          id: `${prefix}:${path}`,
          role,
          path,
          source: evidence[0],
          reason:
            conflictingCatalog || conflictingGit
              ? "Conflicting checkout evidence; association uncertain."
              : freshnessReason,
        });
      }
      if (resolved.length) return resolved;
      return [
        {
          ...base,
          id: prefix,
          role,
          path: null,
          reason:
            freshnessReason ??
            (worktree
              ? "No admitted worktree matches this repository and feature branch."
              : "Primary clone unavailable or repository identity unconfirmed."),
        },
      ];
    }
  }
  return rows;
}
