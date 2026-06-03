import { useMemo, useState, type ReactNode } from "react";
import type { TaskSummary, WorkspaceSummary } from "../types";
import {
  deriveKanbanCards,
  getKanbanLaneTitle,
  groupKanbanCardsByLane,
  KANBAN_LANES,
  type KanbanCard,
  type KanbanCardStatus,
  type KanbanLaneId,
} from "../lib/kanbanBoard";
import { EmptyState, TaskProgressBar, TaskStatusBadge } from "../sharedComponents";

const ALL_LANES = "all";
const ALL_EPICS = "all";
const ALL_STATUSES = "all";

type StatusFilter = typeof ALL_STATUSES | KanbanCardStatus | "blocked" | "locked";

function normalizeSearch(value: string) {
  return value.trim().toLowerCase();
}

function cardMatchesSearch(card: KanbanCard, query: string) {
  if (!query) return true;
  const haystack = [
    card.epicId,
    card.epicSlug,
    card.task.id,
    card.task.slug,
    card.task.statusText ?? "",
    card.task.progressText ?? "",
    getKanbanLaneTitle(card.laneId),
    card.metadata?.modeType ?? "",
    card.metadata?.autonomyLevel ?? "",
    card.metadata?.substate ?? "",
    card.metadata?.featureBranch ?? "",
    card.metadata?.pr ?? "",
  ]
    .join(" ")
    .toLowerCase();
  return haystack.includes(query);
}

function cardMatchesStatus(card: KanbanCard, status: StatusFilter) {
  if (status === ALL_STATUSES) return true;
  if (status === "blocked") return card.overlays.blocked;
  if (status === "locked") return card.overlays.locked;
  return card.status === status;
}

function KanbanBadge({ children, tone = "neutral" }: { children: ReactNode; tone?: string }) {
  return <span className={`kanban-badge ${tone}`}>{children}</span>;
}

function KanbanCardView({
  card,
  selected,
  onOpenTask,
  onOpenArtifact,
}: {
  card: KanbanCard;
  selected: boolean;
  onOpenTask: (task: TaskSummary) => void;
  onOpenArtifact: (task: TaskSummary, fileName: string) => void;
}) {
  const task = card.task;
  const metadata = card.metadata;
  const repoSummary = metadata?.repos.length ? metadata.repos.join(", ") : null;
  const branchOrPr = [metadata?.featureBranch, metadata?.pr].filter(Boolean).join(" · ");
  return (
    <article className={selected ? "kanban-card selected" : "kanban-card"}>
      <button className="kanban-card-main" type="button" onClick={() => onOpenTask(task)}>
        <span className="kanban-card-title-row">
          <span className="kanban-card-task-id">{task.id}</span>
          <span className="kanban-card-title">{task.slug}</span>
          {card.overlays.locked ? (
            <span
              className="task-lock-indicator"
              title={`Locked by ${task.lock?.owner ?? "unknown"}`}
              aria-label="Locked task"
            >
              🔒
            </span>
          ) : null}
        </span>
        <span className="kanban-card-meta-row">
          <span className="tree-meta">
            {card.epicId} · {card.epicSlug}
          </span>
          <TaskStatusBadge task={task} />
        </span>
        <span className="kanban-card-progress-row">
          <TaskProgressBar task={task} />
          <span className="tree-meta task-progress-label">{task.progressPercent ?? 0}%</span>
          <span className="tree-meta">{task.latestVersion ?? "no version"}</span>
        </span>
        {metadata ? (
          <span className="kanban-card-meta-row">
            <span className="tree-meta">
              Lane: {metadata.currentLane ?? getKanbanLaneTitle(card.laneId)}
            </span>
            <span className="tree-meta">Task status: {task.statusText ?? "unknown"}</span>
          </span>
        ) : null}
        {metadata && (repoSummary || branchOrPr) ? (
          <span className="kanban-card-meta-row">
            {repoSummary ? <span className="tree-meta">Repo: {repoSummary}</span> : null}
            {branchOrPr ? <span className="tree-meta">{branchOrPr}</span> : null}
          </span>
        ) : null}
        <span className="kanban-card-next-action">{card.nextAction}</span>
        <span className="kanban-card-reason">
          {card.laneSource === "explicit" ? "Explicit" : "Derived"} from {card.laneReason}
        </span>
      </button>
      <div className="kanban-card-overlays" aria-label="Card overlays">
        {card.overlays.projectionOnly ? (
          <KanbanBadge tone="neutral">projection-only</KanbanBadge>
        ) : (
          <KanbanBadge tone="success">kanban.md</KanbanBadge>
        )}
        {metadata?.modeType ? <KanbanBadge tone="neutral">{metadata.modeType}</KanbanBadge> : null}
        {metadata?.autonomyLevel ? (
          <KanbanBadge tone="neutral">{metadata.autonomyLevel}</KanbanBadge>
        ) : null}
        {metadata?.substate ? <KanbanBadge tone="warning">{metadata.substate}</KanbanBadge> : null}
        {card.guardrailsTotal !== null ? (
          <KanbanBadge tone="neutral">
            Guardrails {card.guardrailsPassed}/{card.guardrailsTotal}
          </KanbanBadge>
        ) : null}
        {metadata?.warnings.length ? (
          <KanbanBadge tone="danger">metadata warning</KanbanBadge>
        ) : null}
        {card.overlays.blocked ? <KanbanBadge tone="danger">blocked</KanbanBadge> : null}
        {card.overlays.locked ? <KanbanBadge tone="warning">running</KanbanBadge> : null}
        <KanbanBadge tone="muted">stale unknown</KanbanBadge>
      </div>
      <div className="kanban-card-actions">
        <button type="button" className="task-inline-link" onClick={() => onOpenTask(task)}>
          Cockpit
        </button>
        <button
          type="button"
          className="task-inline-link"
          onClick={() => onOpenArtifact(task, "checklist.md")}
        >
          Checklist
        </button>
        <button
          type="button"
          className="task-inline-link"
          onClick={() => onOpenArtifact(task, "plan.md")}
        >
          Plan
        </button>
        <button
          type="button"
          className="task-inline-link"
          onClick={() => onOpenArtifact(task, "trace.md")}
        >
          Trace
        </button>
      </div>
    </article>
  );
}

export function KanbanBoardPane({
  workspace,
  selectedTaskPath,
  onOpenTask,
  onOpenArtifact,
}: {
  workspace: WorkspaceSummary | null;
  selectedTaskPath: string | null;
  onOpenTask: (task: TaskSummary) => void;
  onOpenArtifact: (task: TaskSummary, fileName: string) => void;
}) {
  const [search, setSearch] = useState("");
  const [epicFilter, setEpicFilter] = useState(ALL_EPICS);
  const [laneFilter, setLaneFilter] = useState<typeof ALL_LANES | KanbanLaneId>(ALL_LANES);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>(ALL_STATUSES);

  const allCards = useMemo(() => deriveKanbanCards(workspace?.epics ?? []), [workspace]);
  const query = normalizeSearch(search);
  const filteredCards = useMemo(
    () =>
      allCards.filter(
        (card) =>
          (epicFilter === ALL_EPICS || card.epicId === epicFilter) &&
          (laneFilter === ALL_LANES || card.laneId === laneFilter) &&
          cardMatchesStatus(card, statusFilter) &&
          cardMatchesSearch(card, query),
      ),
    [allCards, epicFilter, laneFilter, query, statusFilter],
  );
  const groupedCards = useMemo(() => groupKanbanCardsByLane(filteredCards), [filteredCards]);

  if (!workspace) {
    return (
      <EmptyState
        title="Workspace unavailable"
        body="The Kanban board needs the current workspace summary before it can derive lanes."
      />
    );
  }

  return (
    <div className="kanban-board-pane" data-testid="kanban-board-pane">
      <header className="kanban-board-header">
        <div>
          <div className="section-title no-margin">Kanban board</div>
          <p>
            Uses task-local kanban.md metadata when present; otherwise falls back to derived lanes.
          </p>
        </div>
        <div className="kanban-board-counts">
          <strong>{filteredCards.length}</strong>
          <span>shown</span>
          <span>of {allCards.length}</span>
        </div>
      </header>

      <div className="kanban-toolbar" aria-label="Kanban filters">
        <input
          className="kanban-search-input"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search tasks, epics, status"
          aria-label="Search Kanban cards"
        />
        <select
          value={epicFilter}
          onChange={(event) => setEpicFilter(event.target.value)}
          aria-label="Filter by epic"
        >
          <option value={ALL_EPICS}>All epics</option>
          {workspace.epics.map((epic) => (
            <option key={epic.path} value={epic.id}>
              {epic.id} — {epic.slug}
            </option>
          ))}
        </select>
        <select
          value={laneFilter}
          onChange={(event) => setLaneFilter(event.target.value as typeof ALL_LANES | KanbanLaneId)}
          aria-label="Filter by lane"
        >
          <option value={ALL_LANES}>All lanes</option>
          {KANBAN_LANES.map((lane) => (
            <option key={lane.id} value={lane.id}>
              {lane.title}
            </option>
          ))}
        </select>
        <select
          value={statusFilter}
          onChange={(event) => setStatusFilter(event.target.value as StatusFilter)}
          aria-label="Filter by status"
        >
          <option value={ALL_STATUSES}>All statuses</option>
          <option value="todo">Todo</option>
          <option value="active">Active</option>
          <option value="done">Done</option>
          <option value="blocked">Blocked</option>
          <option value="locked">Running/locked</option>
        </select>
      </div>

      <div className="kanban-lanes" aria-label="Kanban lanes">
        {KANBAN_LANES.map((lane) => {
          const laneCards = groupedCards[lane.id];
          return (
            <section className="kanban-lane" key={lane.id} aria-label={`${lane.title} lane`}>
              <div className="kanban-lane-header">
                <div>
                  <h2>{lane.title}</h2>
                  <p>{lane.description}</p>
                </div>
                <span className="kanban-lane-count">{laneCards.length}</span>
              </div>
              <div className="kanban-lane-cards">
                {laneCards.length > 0 ? (
                  laneCards.map((card) => (
                    <KanbanCardView
                      key={card.task.path}
                      card={card}
                      selected={selectedTaskPath === card.task.path}
                      onOpenTask={onOpenTask}
                      onOpenArtifact={onOpenArtifact}
                    />
                  ))
                ) : (
                  <div className="kanban-empty-lane">No matching cards</div>
                )}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
