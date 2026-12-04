import type { useTaskGitInventory } from "../../git/hooks/useTaskGitInventory";
import type { KanbanBranchPrSnapshot } from "../model/kanbanBranchPr";

function AllocationContextEntry({
  repo,
}: {
  repo: KanbanBranchPrSnapshot["repositoryRecords"][number];
}) {
  const { observation } = repo;
  const prCount =
    repo.pullRequests.length > 0
      ? `${repo.pullRequests.length} PR${repo.pullRequests.length === 1 ? "" : "s"}`
      : "no PR";
  const syncDetail = [observation.syncLabel, observation.noteLabel].filter(Boolean).join(" · ");
  return (
    <li className="kanban-detail-field kanban-allocation-entry">
      <strong className="kanban-allocation-identity">
        {repo.repoLabel}
        <span className="kanban-branch-muted">{` · ${repo.featureBranch}`}</span>
      </strong>
      <span className="kanban-branch-muted">{`base ${repo.baseBranch} · ${prCount}`}</span>
      <span className={`kanban-branch-state ${observation.tone}`}>{observation.stateLabel}</span>
      {observation.rootLabel ? (
        <span className="kanban-branch-muted">{observation.rootLabel}</span>
      ) : null}
      {syncDetail ? <span className="kanban-branch-muted">{syncDetail}</span> : null}
    </li>
  );
}

export function TaskDetailBranchContextSection({
  repositoryRecords,
  inventory,
  refresh,
  refreshing,
}: {
  repositoryRecords: KanbanBranchPrSnapshot["repositoryRecords"];
  inventory: ReturnType<typeof useTaskGitInventory>["inventory"];
  refresh: () => void;
  refreshing: boolean;
}) {
  return (
    <section className="kanban-detail-section" aria-label="Workspace and branch context">
      <h3>Workspace and branch context</h3>
      <button
        type="button"
        className="secondary-button compact-button kanban-git-context-refresh"
        onClick={refresh}
        disabled={refreshing}
        aria-label="Refresh workspace Git context"
      >
        Refresh Git context
      </button>
      <p className="kanban-branch-muted" role="status">
        {inventory.phase === "loading"
          ? inventory.statuses
            ? "Refreshing Git context… Last observation retained."
            : "Checking Git status…"
          : inventory.phase === "failed"
            ? `Git status unavailable — scan failed. ${inventory.error ?? "Retry with Refresh Git context."} ${inventory.statuses ? "Last-known facts are unconfirmed." : "No observation available."}`
            : inventory.phase === "ready"
              ? "Last observed Git context. Refresh to check again."
              : "Git context unconfirmed. Refresh to check repository association."}
      </p>
      {repositoryRecords.length > 0 ? (
        <ul
          className="kanban-detail-list kanban-branch-context-list"
          aria-label="Repository branch context"
          role="list"
        >
          {repositoryRecords.map((repo) => (
            <AllocationContextEntry key={repo.key} repo={repo} />
          ))}
        </ul>
      ) : (
        <p className="kanban-branch-muted">No repository execution records yet.</p>
      )}
    </section>
  );
}
