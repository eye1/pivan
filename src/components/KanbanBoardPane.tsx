import { useCallback, useEffect, useMemo, useState } from "react";
import type {
  CiMonitorRecord,
  MultiRepoGitStatus,
  TaskSummary,
  WorkspaceCiMonitorRecord,
  WorkspaceSummary,
} from "../types";
import {
  deriveKanbanCards,
  groupKanbanCardsByLane,
  KANBAN_LANES,
  type KanbanCard,
  type KanbanLaneId,
} from "../lib/kanbanBoard";
import { EmptyState } from "../sharedComponents";
import type { KanbanStartHitlGates, KanbanStartSessionOverrides } from "../lib/kanbanScheduler";
import type { KanbanTransitionRequest } from "../lib/kanbanTransition";
import { KanbanCardView } from "./kanban/KanbanCardView";
import { KanbanDetailRail } from "./kanban/KanbanDetailRail";
import { KanbanFilterToggle } from "./kanban/KanbanFilters";
import { StartTaskConfirmationDialog } from "./kanban/KanbanStartTaskDialog";
import { KanbanTransitionModal } from "./kanban/KanbanTransitionModal";
import {
  ALL_LANE_IDS,
  ALL_STATUS_IDS,
  STATUS_OPTIONS,
  allEpicIds,
  cardMatchesStatus,
  loadKanbanFilterPrefs,
  normalizePersistedLaneIds,
  persistKanbanFilterPrefs,
  toggleValue,
  type ApplyTransitionHandler,
  type ConfirmedStartDispatcherHandler,
  type KanbanFilterToolbarState,
  type KanbanTransitionDraft,
  type StatusFilter,
  type ResumeDispatcherHandler,
} from "./kanban/kanbanBoardUi";

export type { KanbanFilterToolbarState } from "./kanban/kanbanBoardUi";

export function KanbanBoardPane({
  workspace,
  selectedTaskPath,
  onOpenTask,
  onOpenArtifact,
  onApplyTransition,
  onStartDispatcher,
  onResumeDispatcher,
  allReposGitStatus,
  liveCockpitSessionIds = [],
  ciMonitorRecordsByTaskPath = {},
  workspaceCiMonitorRecord = null,
  onFilterToolbarStateChange,
}: {
  workspace: WorkspaceSummary | null;
  selectedTaskPath: string | null;
  onOpenTask: (task: TaskSummary) => void;
  onOpenArtifact: (task: TaskSummary, fileName: string) => void;
  onApplyTransition?: ApplyTransitionHandler;
  onStartDispatcher?: ConfirmedStartDispatcherHandler;
  onResumeDispatcher?: ResumeDispatcherHandler;
  allReposGitStatus?: MultiRepoGitStatus | null;
  liveCockpitSessionIds?: number[];
  ciMonitorRecordsByTaskPath?: Record<string, CiMonitorRecord>;
  workspaceCiMonitorRecord?: WorkspaceCiMonitorRecord | null;
  onFilterToolbarStateChange?: (state: KanbanFilterToolbarState | null) => void;
}) {
  const persistedFilters = useMemo(() => loadKanbanFilterPrefs(), []);
  const [selectedEpicIds, setSelectedEpicIds] = useState<string[]>(
    () => persistedFilters.selectedEpicIds ?? [],
  );
  const [selectedLaneIds, setSelectedLaneIds] = useState<KanbanLaneId[]>(
    () => normalizePersistedLaneIds(persistedFilters.selectedLaneIds) ?? ALL_LANE_IDS,
  );
  const [selectedStatuses, setSelectedStatuses] = useState<StatusFilter[]>(
    () => persistedFilters.selectedStatuses ?? ALL_STATUS_IDS,
  );
  const [filtersCollapsed, setFiltersCollapsed] = useState(
    () => persistedFilters.filtersCollapsed ?? true,
  );
  const [epicFilterTouched, setEpicFilterTouched] = useState(
    () => persistedFilters.epicFilterTouched ?? false,
  );
  const [detailTaskPath, setDetailTaskPath] = useState<string | null>(null);
  const [transitionTaskPath, setTransitionTaskPath] = useState<string | null>(null);
  const [startDialogTaskPath, setStartDialogTaskPath] = useState<string | null>(null);
  const [transitionDraft, setTransitionDraft] = useState<KanbanTransitionDraft | undefined>();
  const [transitionSaving, setTransitionSaving] = useState(false);
  const [transitionError, setTransitionError] = useState<string | null>(null);
  const [dispatcherSaving, setDispatcherSaving] = useState(false);
  const [dispatcherError, setDispatcherError] = useState<string | null>(null);
  const toggleFilters = useCallback(() => {
    setFiltersCollapsed((collapsed) => !collapsed);
  }, []);

  useEffect(() => {
    persistKanbanFilterPrefs({
      selectedEpicIds,
      selectedLaneIds,
      selectedStatuses,
      filtersCollapsed,
      epicFilterTouched,
    });
  }, [epicFilterTouched, filtersCollapsed, selectedEpicIds, selectedLaneIds, selectedStatuses]);

  useEffect(() => {
    if (!onFilterToolbarStateChange) return;
    onFilterToolbarStateChange({ filtersCollapsed, toggleFilters });
    return () => onFilterToolbarStateChange(null);
  }, [filtersCollapsed, onFilterToolbarStateChange, toggleFilters]);

  const allCards = useMemo(() => deriveKanbanCards(workspace?.epics ?? []), [workspace]);

  const contextualEpicId = useMemo(() => {
    if (!workspace || !selectedTaskPath) return null;
    return (
      workspace.epics.find((epic) => epic.tasks.some((task) => task.path === selectedTaskPath))
        ?.id ?? null
    );
  }, [workspace, selectedTaskPath]);

  const effectiveSelectedEpicIds = useMemo(
    () =>
      !epicFilterTouched && selectedEpicIds.length === 0 ? allEpicIds(workspace) : selectedEpicIds,
    [epicFilterTouched, selectedEpicIds, workspace],
  );

  const filteredCards = useMemo(
    () =>
      allCards.filter(
        (card) =>
          effectiveSelectedEpicIds.includes(card.epicId) &&
          selectedLaneIds.includes(card.laneId) &&
          cardMatchesStatus(card, selectedStatuses),
      ),
    [allCards, effectiveSelectedEpicIds, selectedLaneIds, selectedStatuses],
  );
  const groupedCards = useMemo(() => groupKanbanCardsByLane(filteredCards), [filteredCards]);
  const visibleLanes = useMemo(
    () => KANBAN_LANES.filter((lane) => selectedLaneIds.includes(lane.id)),
    [selectedLaneIds],
  );
  const detailCard = useMemo(
    () => filteredCards.find((card) => card.task.path === detailTaskPath) ?? null,
    [detailTaskPath, filteredCards],
  );
  const transitionCard = useMemo(
    () => allCards.find((card) => card.task.path === transitionTaskPath) ?? null,
    [allCards, transitionTaskPath],
  );
  const startDialogCard = useMemo(
    () => allCards.find((card) => card.task.path === startDialogTaskPath) ?? null,
    [allCards, startDialogTaskPath],
  );

  function openTransition(card: KanbanCard, draft?: KanbanTransitionDraft) {
    setTransitionError(null);
    setTransitionDraft(draft);
    setTransitionTaskPath(card.task.path);
  }

  async function submitTransition(request: KanbanTransitionRequest) {
    if (!transitionCard || !onApplyTransition) return;
    setTransitionSaving(true);
    setTransitionError(null);
    try {
      await onApplyTransition(transitionCard.task, request);
      setTransitionTaskPath(null);
      setTransitionDraft(undefined);
      setDetailTaskPath(transitionCard.task.path);
    } catch (error) {
      setTransitionError(error instanceof Error ? error.message : String(error));
    } finally {
      setTransitionSaving(false);
    }
  }

  function openStartDialog(task: TaskSummary) {
    setDispatcherError(null);
    setStartDialogTaskPath(task.path);
  }

  async function startDispatcher(
    task: TaskSummary,
    hitlGates: KanbanStartHitlGates,
    sessionOverrides?: KanbanStartSessionOverrides,
  ) {
    if (!onStartDispatcher) return;
    setDispatcherSaving(true);
    setDispatcherError(null);
    try {
      if (sessionOverrides) {
        await onStartDispatcher(task, hitlGates, sessionOverrides);
      } else {
        await onStartDispatcher(task, hitlGates);
      }
      setStartDialogTaskPath(null);
    } catch (error) {
      setDispatcherError(error instanceof Error ? error.message : String(error));
    } finally {
      setDispatcherSaving(false);
    }
  }

  async function resumeDispatcher(task: TaskSummary) {
    if (!onResumeDispatcher) return;
    setDispatcherSaving(true);
    setDispatcherError(null);
    try {
      await onResumeDispatcher(task);
    } catch (error) {
      setDispatcherError(error instanceof Error ? error.message : String(error));
    } finally {
      setDispatcherSaving(false);
    }
  }

  if (!workspace) {
    return (
      <EmptyState
        title="Workspace unavailable"
        body="The Kanban board needs the current workspace summary before it can derive lanes."
      />
    );
  }

  const showWorkspaceCiBanner =
    workspaceCiMonitorRecord &&
    ["failed", "pending", "unavailable"].includes(workspaceCiMonitorRecord.state);

  return (
    <div className="kanban-board-pane" data-testid="kanban-board-pane">
      {showWorkspaceCiBanner ? (
        <section
          className={`kanban-workspace-ci-banner ${workspaceCiMonitorRecord.state}`}
          role="status"
          aria-label="Harness/control CI health"
        >
          <strong>Harness/control CI:</strong> {workspaceCiMonitorRecord.summary}
          {workspaceCiMonitorRecord.repository ? ` · ${workspaceCiMonitorRecord.repository}` : ""}
          {workspaceCiMonitorRecord.branch ? `@${workspaceCiMonitorRecord.branch}` : ""}
          {workspaceCiMonitorRecord.error ? ` · ${workspaceCiMonitorRecord.error}` : ""}
          {workspaceCiMonitorRecord.runUrl ? (
            <a href={workspaceCiMonitorRecord.runUrl} target="_blank" rel="noopener noreferrer">
              Open run
            </a>
          ) : null}
        </section>
      ) : null}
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
                className="kanban-filter-button"
                onClick={() => {
                  setEpicFilterTouched(true);
                  setSelectedEpicIds(allEpicIds(workspace));
                }}
              >
                All epics
              </button>
              {contextualEpicId ? (
                <button
                  type="button"
                  className="kanban-filter-button"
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
                    setSelectedEpicIds((values) =>
                      toggleValue(
                        !epicFilterTouched && values.length === 0 ? allEpicIds(workspace) : values,
                        epic.id,
                      ),
                    );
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
                className="kanban-filter-button"
                onClick={() => setSelectedLaneIds(ALL_LANE_IDS)}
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
                className="kanban-filter-button"
                onClick={() => setSelectedStatuses(ALL_STATUS_IDS)}
              >
                All states
              </button>
              <button
                type="button"
                className="kanban-filter-button"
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

      {filteredCards.length === 0 ? (
        <p className="kanban-empty-board" role="status">
          No Kanban cards match the current filters. Clear filters to bring cards back.
        </p>
      ) : null}

      <div className={`kanban-board-workspace ${detailCard ? "has-detail" : ""}`}>
        <div
          className="kanban-lanes"
          aria-label="Kanban lanes"
          style={{
            gridTemplateColumns: `repeat(${Math.max(visibleLanes.length, 1)}, minmax(220px, 1fr))`,
          }}
        >
          {visibleLanes.map((lane) => {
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
                        onShowDetails={(nextCard) => setDetailTaskPath(nextCard.task.path)}
                        onStartDispatcher={
                          onStartDispatcher ? (task) => openStartDialog(task) : undefined
                        }
                        liveCockpitSessionIds={liveCockpitSessionIds}
                        ciMonitorRecord={ciMonitorRecordsByTaskPath[card.task.path]}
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
            onShowTransition={(nextCard) => openTransition(nextCard)}
            onStartDispatcher={onStartDispatcher ? (task) => openStartDialog(task) : undefined}
            onResumeDispatcher={onResumeDispatcher ? (task) => resumeDispatcher(task) : undefined}
            dispatcherSaving={dispatcherSaving}
            dispatcherError={dispatcherError}
            allReposGitStatus={allReposGitStatus}
            liveCockpitSessionIds={liveCockpitSessionIds}
            ciMonitorRecord={ciMonitorRecordsByTaskPath[detailCard.task.path]}
          />
        ) : null}
        {startDialogCard && onStartDispatcher ? (
          <StartTaskConfirmationDialog
            key={startDialogCard.task.path}
            task={startDialogCard.task}
            saving={dispatcherSaving}
            error={dispatcherError}
            onCancel={() => setStartDialogTaskPath(null)}
            onStart={(gates, sessionOverrides) =>
              void startDispatcher(startDialogCard.task, gates, sessionOverrides)
            }
          />
        ) : null}
        {transitionCard && onApplyTransition ? (
          <KanbanTransitionModal
            card={transitionCard}
            initialDraft={transitionDraft}
            saving={transitionSaving}
            error={transitionError}
            onCancel={() => {
              setTransitionTaskPath(null);
              setTransitionDraft(undefined);
            }}
            onSubmit={(request) => void submitTransition(request)}
          />
        ) : null}
      </div>
    </div>
  );
}
