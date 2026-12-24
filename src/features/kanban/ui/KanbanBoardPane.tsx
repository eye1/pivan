import { useMemo, useState } from "react";
import type { CiMonitorRecord } from "../../../shared/monitoring";
import type { TaskSummary, WorkspaceSummary } from "../../../types";
import { EmptyState } from "../../../sharedComponents";
import { epicColourIdentity, epicPillColours } from "../../../shared/epicColours";
import { useAppDispatch, useAppSelector, useAppStore } from "../../../store/hooks";
import { kanbanDetailOpened, kanbanDetailClosed } from "../../../store/slices/uiPrefsSlice";
import {
  selectKanbanDetailTaskPath,
  selectShowKanbanStartApprovalOptions,
} from "../../../store/selectors/uiPrefsSelectors";
import { useKanbanBoardFilters } from "../hooks/useKanbanBoardFilters";
import { useBoardResumePaths } from "../hooks/useBoardResumePaths";
import { KANBAN_LANES } from "../model/kanbanBoard";
import { ALL_LANE_IDS, KANBAN_TASK_AGE_FILTER_OPTIONS } from "../model/kanbanBoardFilters";
import { selectKanbanCards } from "../state/kanbanCardSelectors";
import { startDialogClosed } from "../state/kanbanStartDialogSlice";
import {
  createKanbanBoardActions,
  type ConfirmedStartDispatcherHandler,
  type ResumeDispatcherHandler,
} from "../state/kanbanBoardActions";
import { KanbanCardView } from "./KanbanCardView";
import { KanbanDetailRail } from "./KanbanDetailRail";
import { KanbanFilterToggle } from "./KanbanFilters";
import { StartTaskConfirmationDialog } from "./KanbanStartTaskDialog";
import type { KanbanFilterToolbarState } from "./kanbanBoardUi";

export type { KanbanFilterToolbarState } from "./kanbanBoardUi";

const NO_LIVE_SESSIONS: number[] = [];

export function KanbanBoardPane({
  workspace,
  selectedTaskPath,
  onOpenTask,
  onOpenArtifact,
  onStartDispatcher,
  onResumeDispatcher,
  liveCockpitSessionIds = NO_LIVE_SESSIONS,
  ciMonitorRecordsByTaskPath = {},
  onFilterToolbarStateChange,
}: {
  workspace: WorkspaceSummary | null;
  selectedTaskPath: string | null;
  onOpenTask: (task: TaskSummary) => void;
  onOpenArtifact: (task: TaskSummary, fileName: string) => void;
  onStartDispatcher?: ConfirmedStartDispatcherHandler;
  onResumeDispatcher?: ResumeDispatcherHandler;
  liveCockpitSessionIds?: number[];
  ciMonitorRecordsByTaskPath?: Record<string, CiMonitorRecord>;
  onFilterToolbarStateChange?: (state: KanbanFilterToolbarState | null) => void;
}) {
  const store = useAppStore();
  const dispatch = useAppDispatch();
  const epicColourAssignments = useAppSelector((state) => state.workspace.epicColourAssignments);
  const defaultStayInKanban = useAppSelector((state) =>
    workspace?.root ? state.uiPrefs.kanbanStayInKanbanByWorkspace[workspace.root] === true : false,
  );
  const showApprovalOptions = useAppSelector(selectShowKanbanStartApprovalOptions);
  const detailTaskPath = useAppSelector((state) => selectKanbanDetailTaskPath(state, workspace));
  const startDialogTaskPath = useAppSelector(({ kanbanStartDialog: { target } }) =>
    target && target.workspaceRoot === workspace?.root ? target.taskPath : null,
  );
  const startPending = useAppSelector((state) => state.kanbanStartDialog.pending);
  const [resumePending, setResumePending] = useState(false);
  const [dispatcherError, setDispatcherError] = useState<string | null>(null);
  const [actions] = useState(() =>
    createKanbanBoardActions(store, setResumePending, setDispatcherError),
  );
  const dispatcherSaving = startPending || resumePending;
  const allCards = selectKanbanCards(workspace);
  const resumePaths = useBoardResumePaths(allCards, liveCockpitSessionIds);
  const filters = useKanbanBoardFilters(
    workspace,
    allCards,
    selectedTaskPath,
    onFilterToolbarStateChange,
  );
  const {
    filteredCards,
    visibleLanes,
    groupedCards,
    contextualEpicId,
    myTasksUnavailable,
    selectedAgeFilterOption,
  } = filters;
  const detailCard = useMemo(
    () => filteredCards.find((card) => card.task.path === detailTaskPath) ?? null,
    [detailTaskPath, filteredCards],
  );
  const startDialogCard = useMemo(
    () => allCards.find((card) => card.task.path === startDialogTaskPath) ?? null,
    [allCards, startDialogTaskPath],
  );
  const resumeDispatcher = onResumeDispatcher
    ? (task: TaskSummary) => actions.resume(onResumeDispatcher, task)
    : undefined;

  if (!workspace) {
    return (
      <EmptyState
        title="Workspace unavailable"
        body="The Kanban board needs the current workspace summary before it can derive lanes."
      />
    );
  }

  return (
    <div
      className="kanban-board-pane"
      data-testid="kanban-board-pane"
      onClickCapture={(event) => {
        const target = event.target;
        if (
          !detailTaskPath ||
          !(target instanceof Element) ||
          !event.currentTarget.contains(target) ||
          target.closest(".kanban-detail-rail, .kanban-modal-backdrop, [data-kanban-detail-open]")
        ) {
          return;
        }
        dispatch(kanbanDetailClosed());
      }}
    >
      {!filters.filtersCollapsed ? (
        <div
          className="kanban-filter-panel"
          id="kanban-filter-panel"
          aria-label="Kanban multi-select filters"
        >
          <fieldset className="kanban-filter-group kanban-filter-group--epics">
            <legend>Epics</legend>
            <div className="kanban-filter-row">
              <button
                type="button"
                className="kanban-filter-button"
                onClick={() => filters.selectEpics(filters.allEpicIds())}
              >
                Select all
              </button>
              <button
                type="button"
                className="kanban-filter-button"
                onClick={() => filters.selectEpics([])}
              >
                Select none
              </button>
              {contextualEpicId ? (
                <button
                  type="button"
                  className="kanban-filter-button"
                  onClick={() => filters.selectEpics([contextualEpicId])}
                >
                  Focus current epic
                </button>
              ) : null}
              {workspace.epics.map((epic) => (
                <KanbanFilterToggle
                  key={epic.path}
                  label={`${epic.id} — ${epic.slug}`}
                  ariaLabel={`Epic: ${epic.id} — ${epic.slug}`}
                  checked={filters.effectiveSelectedEpicIds.includes(epic.id)}
                  onChange={() => filters.toggleEpic(epic.id)}
                />
              ))}
            </div>
          </fieldset>
          <fieldset className="kanban-filter-group kanban-filter-group--lanes">
            <legend>Lanes</legend>
            <div className="kanban-filter-row">
              <button
                type="button"
                className="kanban-filter-button"
                onClick={() => filters.selectLanes(ALL_LANE_IDS)}
              >
                Select all
              </button>
              <button
                type="button"
                className="kanban-filter-button"
                onClick={() => filters.selectLanes([])}
              >
                Select none
              </button>
              {KANBAN_LANES.map((lane) => (
                <KanbanFilterToggle
                  key={lane.id}
                  label={lane.title}
                  ariaLabel={`Lane: ${lane.title}`}
                  checked={filters.selectedLaneIds.includes(lane.id)}
                  onChange={() => filters.toggleLane(lane.id)}
                />
              ))}
            </div>
          </fieldset>
          <fieldset className="kanban-filter-group kanban-filter-group--assignee">
            <legend>Assignee</legend>
            <div className="kanban-filter-stack">
              <div className="kanban-filter-row">
                <KanbanFilterToggle
                  label="My tasks"
                  ariaLabel="My tasks"
                  checked={filters.myTasksActive}
                  disabled={myTasksUnavailable}
                  onChange={filters.toggleMyTasks}
                />
              </div>
              <label className="kanban-filter-select-label">
                <span>Task age</span>
                <select
                  aria-label="Task age"
                  value={filters.taskAgeFilter}
                  onChange={(event) => filters.selectAge(event.target.value)}
                >
                  {KANBAN_TASK_AGE_FILTER_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {myTasksUnavailable ? (
              <p className="kanban-filter-help">
                {`My tasks is unavailable: ${filters.currentUserError ?? "git config user.name is not set for this workspace"}.`}
              </p>
            ) : null}
            <p className="kanban-filter-help">
              {selectedAgeFilterOption.description}.
              {filters.taskAgeFilter !== "all"
                ? " Unprocessed friction also bypasses this filter."
                : ""}
            </p>
          </fieldset>
        </div>
      ) : null}

      {filteredCards.length === 0 ? (
        <p className="kanban-empty-board" role="status">
          {filters.emptyBoardMessage}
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
                        epicPillColours={
                          workspace &&
                          epicColourAssignments[
                            epicColourIdentity(workspace.root, card.epicPath)
                          ] !== undefined
                            ? epicPillColours(
                                epicColourAssignments[
                                  epicColourIdentity(workspace.root, card.epicPath)
                                ],
                              )
                            : undefined
                        }
                        selected={selectedTaskPath === card.task.path}
                        onShowDetails={(nextCard) =>
                          dispatch(
                            kanbanDetailOpened({
                              workspaceRoot: workspace.root,
                              taskPath: nextCard.task.path,
                            }),
                          )
                        }
                        onStartDispatcher={
                          onStartDispatcher
                            ? (task) => actions.openStart(workspace.root, task)
                            : undefined
                        }
                        onResumeDispatcher={resumeDispatcher}
                        dispatcherSaving={dispatcherSaving}
                        liveCockpitSessionIds={liveCockpitSessionIds}
                        localResumeSessionPath={resumePaths[card.task.path] ?? null}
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
            onClose={() => dispatch(kanbanDetailClosed())}
            onOpenTask={onOpenTask}
            onOpenArtifact={onOpenArtifact}
            onResumeDispatcher={resumeDispatcher}
            dispatcherSaving={dispatcherSaving}
            dispatcherError={dispatcherError}
            liveCockpitSessionIds={liveCockpitSessionIds}
            localResumeSessionPath={resumePaths[detailCard.task.path] ?? null}
            ciMonitorRecord={ciMonitorRecordsByTaskPath[detailCard.task.path]}
          />
        ) : null}
        {dispatcherError && !detailCard && !startDialogCard ? (
          <p role="alert">{dispatcherError}</p>
        ) : null}
        {startDialogCard && onStartDispatcher ? (
          <StartTaskConfirmationDialog
            key={JSON.stringify([workspace.root, startDialogCard.task.path])}
            task={startDialogCard.task}
            defaultStayInKanban={defaultStayInKanban}
            showApprovalOptions={showApprovalOptions}
            onCancel={() => dispatch(startDialogClosed())}
            onStart={(gates, sessionOverrides, navigation) =>
              void actions.start(
                workspace.root,
                onStartDispatcher,
                startDialogCard.task,
                gates,
                sessionOverrides,
                navigation,
              )
            }
          />
        ) : null}
      </div>
    </div>
  );
}
