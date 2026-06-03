import { useMemo, useState, type ReactNode } from "react";
import type { TaskSummary, WorkspaceSummary } from "../types";
import {
  deriveKanbanCards,
  getKanbanLaneTitle,
  groupKanbanCardsByLane,
  KANBAN_LANES,
  type KanbanCard,
  type KanbanLaneId,
} from "../lib/kanbanBoard";
import { EmptyState, TaskStatusBadge } from "../sharedComponents";

const STATUS_OPTIONS = [
  { id: "todo", label: "Todo" },
  { id: "active", label: "Active" },
  { id: "done", label: "Done" },
  { id: "blocked", label: "Blocked" },
  { id: "running", label: "Running" },
  { id: "needsOperator", label: "Needs operator" },
  { id: "highRisk", label: "High risk" },
  { id: "qaFailed", label: "QA failed" },
  { id: "prReady", label: "PR ready" },
] as const;

type StatusFilter = (typeof STATUS_OPTIONS)[number]["id"];
type Density = "comfortable" | "compact";

function normalizeSearch(value: string) {
  return value.trim().toLowerCase();
}

function toggleValue<T>(values: T[], value: T) {
  return values.includes(value)
    ? values.filter((candidate) => candidate !== value)
    : [...values, value];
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
    card.metadata?.handoffNextAction ?? "",
  ]
    .join(" ")
    .toLowerCase();
  return haystack.includes(query);
}

function cardMatchesStatus(card: KanbanCard, statuses: StatusFilter[]) {
  if (statuses.length === 0) return true;
  return statuses.some((status) => {
    if (status === "blocked") return card.overlays.blocked;
    if (status === "running") return card.overlays.running;
    if (status === "needsOperator") return card.overlays.needsOperator;
    if (status === "highRisk") return card.overlays.highRisk;
    if (status === "qaFailed") return card.overlays.qaFailed;
    if (status === "prReady") return card.overlays.prReady;
    return card.status === status;
  });
}

function metadataText(value: string | number | null | undefined, fallback = "—") {
  if (value === null || value === undefined || value === "") return fallback;
  return String(value);
}

function KanbanBadge({ children, tone = "neutral" }: { children: ReactNode; tone?: string }) {
  return <span className={`kanban-badge ${tone}`}>{children}</span>;
}

function KanbanFilterToggle({
  label,
  ariaLabel = label,
  checked,
  onChange,
}: {
  label: string;
  ariaLabel?: string;
  checked: boolean;
  onChange: () => void;
}) {
  return (
    <label className="kanban-filter-toggle">
      <input type="checkbox" checked={checked} onChange={onChange} aria-label={ariaLabel} />
      <span>{label}</span>
    </label>
  );
}

function CardSignalBadges({ card }: { card: KanbanCard }) {
  return (
    <>
      {card.overlays.projectionOnly ? (
        <KanbanBadge tone="muted">projection-only</KanbanBadge>
      ) : (
        <KanbanBadge tone="success">kanban.md</KanbanBadge>
      )}
      {card.metadata?.modeType ? (
        <KanbanBadge tone="neutral">{card.metadata.modeType}</KanbanBadge>
      ) : null}
      {card.metadata?.autonomyLevel ? (
        <KanbanBadge tone="neutral">{card.metadata.autonomyLevel}</KanbanBadge>
      ) : null}
      {card.metadata?.substate ? (
        <KanbanBadge tone="warning">{card.metadata.substate}</KanbanBadge>
      ) : null}
      {card.overlays.blocked ? <KanbanBadge tone="danger">blocked</KanbanBadge> : null}
      {card.overlays.running ? <KanbanBadge tone="warning">running</KanbanBadge> : null}
      {card.overlays.needsOperator ? (
        <KanbanBadge tone="warning">needs operator</KanbanBadge>
      ) : null}
      {card.overlays.qaFailed ? <KanbanBadge tone="danger">QA failed</KanbanBadge> : null}
      {card.overlays.highRisk ? <KanbanBadge tone="danger">high risk</KanbanBadge> : null}
      {card.overlays.prReady ? <KanbanBadge tone="success">PR ready</KanbanBadge> : null}
      {card.guardrailsTotal !== null ? (
        <KanbanBadge tone="neutral">
          Guardrails {card.guardrailsPassed}/{card.guardrailsTotal}
        </KanbanBadge>
      ) : null}
      {card.metadata?.warnings.length ? (
        <KanbanBadge tone="danger">metadata warning</KanbanBadge>
      ) : null}
      <KanbanBadge tone="muted">stale unknown</KanbanBadge>
    </>
  );
}

function KanbanCardView({
  card,
  selected,
  expanded,
  density,
  onOpenTask,
  onOpenArtifact,
  onShowDetails,
  onToggleExpanded,
}: {
  card: KanbanCard;
  selected: boolean;
  expanded: boolean;
  density: Density;
  onOpenTask: (task: TaskSummary) => void;
  onOpenArtifact: (task: TaskSummary, fileName: string) => void;
  onShowDetails: (card: KanbanCard) => void;
  onToggleExpanded: (taskPath: string) => void;
}) {
  const task = card.task;
  const metadata = card.metadata;
  const repoSummary = metadata?.repos.length ? metadata.repos.join(", ") : null;
  const branchOrPr = [metadata?.featureBranch, metadata?.pr].filter(Boolean).join(" · ");
  const progress = task.progressPercent ?? 0;
  const stateClasses = [
    selected ? "selected" : "",
    density === "compact" ? "compact" : "",
    card.overlays.blocked ? "is-blocked" : "",
    card.overlays.qaFailed ? "is-qa-failed" : "",
    card.overlays.highRisk ? "is-high-risk" : "",
    card.overlays.prReady ? "is-pr-ready" : "",
    card.overlays.running ? "is-running" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <article className={`kanban-card ${stateClasses}`} data-testid="kanban-card">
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
        <span className="kanban-card-state-grid">
          <span>
            <span className="kanban-field-label">Lane</span>
            <strong>{metadata?.currentLane ?? getKanbanLaneTitle(card.laneId)}</strong>
          </span>
          <span>
            <span className="kanban-field-label">Task status</span>
            <TaskStatusBadge task={task} />
          </span>
        </span>
        <span className="kanban-card-next-action">{card.nextAction}</span>
      </button>

      <div className="kanban-card-overlays" aria-label="Card overlays">
        <CardSignalBadges card={card} />
      </div>

      {expanded ? (
        <div className="kanban-card-expanded" aria-label={`${task.id} expanded details`}>
          <div>
            <span className="kanban-field-label">Checklist progress</span>
            <span>
              {progress}% · {task.latestVersion ?? "no version"}
            </span>
          </div>
          <div>
            <span className="kanban-field-label">Lane source</span>
            <span>
              {card.laneSource === "explicit" ? "Explicit" : "Derived"} — {card.laneReason}
            </span>
          </div>
          {repoSummary || branchOrPr ? (
            <div>
              <span className="kanban-field-label">Repo / branch / PR</span>
              <span>{[repoSummary, branchOrPr].filter(Boolean).join(" · ")}</span>
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="kanban-card-actions">
        <button type="button" className="task-inline-link" onClick={() => onShowDetails(card)}>
          Details
        </button>
        <button
          type="button"
          className="task-inline-link"
          onClick={() => onToggleExpanded(task.path)}
        >
          {expanded ? "Collapse" : "Expand"}
        </button>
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

function KanbanDetailRail({
  card,
  onClose,
  onOpenTask,
  onOpenArtifact,
}: {
  card: KanbanCard;
  onClose: () => void;
  onOpenTask: (task: TaskSummary) => void;
  onOpenArtifact: (task: TaskSummary, fileName: string) => void;
}) {
  const task = card.task;
  const metadata = card.metadata;
  const pr = metadata?.pr;
  const isPrUrl = typeof pr === "string" && /^https?:\/\//.test(pr);

  return (
    <aside className="kanban-detail-rail" aria-label="Kanban task detail">
      <header className="kanban-detail-header">
        <div>
          <div className="section-title no-margin">{task.id} detail</div>
          <p>{task.slug}</p>
        </div>
        <button
          type="button"
          className="task-inline-link"
          onClick={onClose}
          aria-label="Close Kanban detail"
        >
          Close
        </button>
      </header>

      <section className="kanban-detail-section">
        <h3>Next action</h3>
        <p>{card.nextAction}</p>
        <div className="kanban-card-overlays">
          <CardSignalBadges card={card} />
        </div>
      </section>

      <section className="kanban-detail-section">
        <h3>Status vs lane</h3>
        <dl className="kanban-detail-grid">
          <div>
            <dt>Task status</dt>
            <dd>{metadataText(task.statusText, "unknown")}</dd>
          </div>
          <div>
            <dt>Checklist progress</dt>
            <dd>{task.progressPercent ?? 0}%</dd>
          </div>
          <div>
            <dt>Kanban lane</dt>
            <dd>{metadata?.currentLane ?? getKanbanLaneTitle(card.laneId)}</dd>
          </div>
          <div>
            <dt>Substate</dt>
            <dd>{metadataText(metadata?.substate)}</dd>
          </div>
          <div>
            <dt>Lane source</dt>
            <dd>
              {card.laneSource} · {card.laneReason}
            </dd>
          </div>
        </dl>
      </section>

      <section className="kanban-detail-section">
        <h3>Handoff</h3>
        <dl className="kanban-detail-grid">
          <div>
            <dt>Resume prompt</dt>
            <dd>{metadataText(metadata?.handoffResumePrompt, "No explicit resume prompt")}</dd>
          </div>
          <div>
            <dt>Evidence</dt>
            <dd>{metadataText(metadata?.handoffEvidence, "No explicit evidence link")}</dd>
          </div>
          <div>
            <dt>Last updated</dt>
            <dd>{metadataText(metadata?.lastUpdated)}</dd>
          </div>
        </dl>
      </section>

      <section className="kanban-detail-section">
        <h3>Repo / branch / PR</h3>
        <dl className="kanban-detail-grid">
          <div>
            <dt>Repos</dt>
            <dd>{metadata?.repos.length ? metadata.repos.join(", ") : "—"}</dd>
          </div>
          <div>
            <dt>Base branch</dt>
            <dd>{metadataText(metadata?.baseBranch)}</dd>
          </div>
          <div>
            <dt>Feature branch</dt>
            <dd>{metadataText(metadata?.featureBranch)}</dd>
          </div>
          <div>
            <dt>PR</dt>
            <dd>
              {isPrUrl ? (
                <a href={pr} target="_blank" rel="noreferrer">
                  {pr}
                </a>
              ) : (
                metadataText(pr)
              )}
            </dd>
          </div>
          <div>
            <dt>Deploy target</dt>
            <dd>{metadataText(metadata?.deployTarget)}</dd>
          </div>
        </dl>
      </section>

      <section className="kanban-detail-section">
        <h3>Guardrails</h3>
        {metadata?.guardrails.length ? (
          <ul className="kanban-detail-list">
            {metadata.guardrails.map((guardrail) => (
              <li key={guardrail.label}>
                <span aria-hidden="true">{guardrail.checked ? "✓" : "□"}</span>
                <span>{guardrail.label}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p>No explicit guardrail metadata yet.</p>
        )}
      </section>

      <section className="kanban-detail-section">
        <h3>Sessions and artifacts</h3>
        <p>
          {task.lock
            ? `Running lock: ${task.lock.owner} since ${task.lock.started}.`
            : "No active task lock in the workspace summary."}
        </p>
        <div className="kanban-detail-actions">
          <button type="button" className="task-inline-link" onClick={() => onOpenTask(task)}>
            Open cockpit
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
          {metadata ? (
            <button
              type="button"
              className="task-inline-link"
              onClick={() => onOpenArtifact(task, "kanban.md")}
            >
              kanban.md
            </button>
          ) : null}
        </div>
      </section>

      <section className="kanban-detail-section">
        <h3>Transitions and warnings</h3>
        {metadata?.transitions.length ? (
          <ul className="kanban-detail-list">
            {metadata.transitions.map((transition) => (
              <li key={transition.raw}>{transition.raw}</li>
            ))}
          </ul>
        ) : (
          <p>No raw transition history yet.</p>
        )}
        {metadata?.warnings.length ? (
          <ul className="kanban-detail-list warning">
            {metadata.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        ) : null}
      </section>
    </aside>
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
  const [selectedEpicIds, setSelectedEpicIds] = useState<string[]>([]);
  const [selectedLaneIds, setSelectedLaneIds] = useState<KanbanLaneId[]>([]);
  const [selectedStatuses, setSelectedStatuses] = useState<StatusFilter[]>(["todo", "active"]);
  const [density, setDensity] = useState<Density>("comfortable");
  const [filtersCollapsed, setFiltersCollapsed] = useState(true);
  const [epicFilterTouched, setEpicFilterTouched] = useState(false);
  const [expandedTaskPaths, setExpandedTaskPaths] = useState<Set<string>>(() => new Set());
  const [detailTaskPath, setDetailTaskPath] = useState<string | null>(null);

  const allCards = useMemo(() => deriveKanbanCards(workspace?.epics ?? []), [workspace]);
  const contextualEpicId = useMemo(() => {
    if (!workspace || !selectedTaskPath) return null;
    return (
      workspace.epics.find((epic) => epic.tasks.some((task) => task.path === selectedTaskPath))
        ?.id ?? null
    );
  }, [workspace, selectedTaskPath]);

  const effectiveSelectedEpicIds = useMemo(
    () => (!epicFilterTouched && contextualEpicId ? [contextualEpicId] : selectedEpicIds),
    [contextualEpicId, epicFilterTouched, selectedEpicIds],
  );

  const query = normalizeSearch(search);
  const filteredCards = useMemo(
    () =>
      allCards.filter(
        (card) =>
          (effectiveSelectedEpicIds.length === 0 ||
            effectiveSelectedEpicIds.includes(card.epicId)) &&
          (selectedLaneIds.length === 0 || selectedLaneIds.includes(card.laneId)) &&
          cardMatchesStatus(card, selectedStatuses) &&
          cardMatchesSearch(card, query),
      ),
    [allCards, effectiveSelectedEpicIds, query, selectedLaneIds, selectedStatuses],
  );
  const groupedCards = useMemo(() => groupKanbanCardsByLane(filteredCards), [filteredCards]);
  const detailCard = useMemo(
    () => filteredCards.find((card) => card.task.path === detailTaskPath) ?? null,
    [detailTaskPath, filteredCards],
  );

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
      <div className="kanban-toolbar" aria-label="Kanban controls">
        <input
          className="kanban-search-input"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search tasks, epics, status, branch, next action"
          aria-label="Search Kanban cards"
        />
        <div className="kanban-density-controls" aria-label="Card density">
          <button
            type="button"
            className={density === "comfortable" ? "tab active" : "tab"}
            onClick={() => setDensity("comfortable")}
          >
            Comfortable
          </button>
          <button
            type="button"
            className={density === "compact" ? "tab active" : "tab"}
            onClick={() => setDensity("compact")}
          >
            Compact
          </button>
          <button
            type="button"
            className="tab"
            onClick={() => setFiltersCollapsed((collapsed) => !collapsed)}
            aria-expanded={!filtersCollapsed}
            aria-controls="kanban-filter-panel"
          >
            Filters
          </button>
        </div>
      </div>

      {!filtersCollapsed ? (
        <div
          className="kanban-filter-panel"
          id="kanban-filter-panel"
          aria-label="Kanban multi-select filters"
        >
          <fieldset>
            <legend>Epics</legend>
            <div className="kanban-filter-row">
              <button
                type="button"
                className="task-inline-link"
                onClick={() => {
                  setEpicFilterTouched(true);
                  setSelectedEpicIds([]);
                }}
              >
                All epics
              </button>
              {contextualEpicId ? (
                <button
                  type="button"
                  className="task-inline-link"
                  onClick={() => {
                    setEpicFilterTouched(true);
                    setSelectedEpicIds([contextualEpicId]);
                  }}
                >
                  Focus current epic
                </button>
              ) : null}
              {workspace.epics.map((epic) => (
                <KanbanFilterToggle
                  key={epic.path}
                  label={`${epic.id} — ${epic.slug}`}
                  ariaLabel={`Epic: ${epic.id} — ${epic.slug}`}
                  checked={effectiveSelectedEpicIds.includes(epic.id)}
                  onChange={() => {
                    setEpicFilterTouched(true);
                    setSelectedEpicIds((values) => toggleValue(values, epic.id));
                  }}
                />
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend>Lanes</legend>
            <div className="kanban-filter-row">
              <button
                type="button"
                className="task-inline-link"
                onClick={() => setSelectedLaneIds([])}
              >
                All lanes
              </button>
              {KANBAN_LANES.map((lane) => (
                <KanbanFilterToggle
                  key={lane.id}
                  label={lane.title}
                  ariaLabel={`Lane: ${lane.title}`}
                  checked={selectedLaneIds.includes(lane.id)}
                  onChange={() => setSelectedLaneIds((values) => toggleValue(values, lane.id))}
                />
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend>Status and overlays</legend>
            <div className="kanban-filter-row">
              <button
                type="button"
                className="task-inline-link"
                onClick={() => setSelectedStatuses([])}
              >
                All states
              </button>
              <button
                type="button"
                className="task-inline-link"
                onClick={() => setSelectedStatuses(["todo", "active"])}
              >
                Hide done
              </button>
              {STATUS_OPTIONS.map((option) => (
                <KanbanFilterToggle
                  key={option.id}
                  label={option.label}
                  ariaLabel={`Status: ${option.label}`}
                  checked={selectedStatuses.includes(option.id)}
                  onChange={() => setSelectedStatuses((values) => toggleValue(values, option.id))}
                />
              ))}
            </div>
          </fieldset>
        </div>
      ) : null}

      <div className={`kanban-board-workspace ${detailCard ? "has-detail" : ""}`}>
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
                        expanded={expandedTaskPaths.has(card.task.path)}
                        density={density}
                        onOpenTask={onOpenTask}
                        onOpenArtifact={onOpenArtifact}
                        onShowDetails={(nextCard) => setDetailTaskPath(nextCard.task.path)}
                        onToggleExpanded={(taskPath) =>
                          setExpandedTaskPaths((current) => {
                            const next = new Set(current);
                            if (next.has(taskPath)) next.delete(taskPath);
                            else next.add(taskPath);
                            return next;
                          })
                        }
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
        {detailCard ? (
          <KanbanDetailRail
            card={detailCard}
            onClose={() => setDetailTaskPath(null)}
            onOpenTask={onOpenTask}
            onOpenArtifact={onOpenArtifact}
          />
        ) : null}
      </div>
    </div>
  );
}
