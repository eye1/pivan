import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import type { CiMonitorRecord } from "../../../shared/monitoring";
import type { TaskSummary, WorkspaceSummary } from "../../../types";
import type { KanbanRemoteCiRequest } from "../../../shared/kanban";
import {
  deriveKanbanCards,
  groupKanbanCardsByLane,
  isKanbanCardAssociatedWithCurrentUser,
  isKanbanCardVisibleForTaskAge,
  KANBAN_LANES,
  type KanbanLaneId,
} from "../model/kanbanBoard";
import { EmptyState } from "../../../sharedComponents";
import { deriveKanbanSessionTraceability } from "../model/kanbanScheduler";
import type {
  KanbanStartHitlGates,
  KanbanStartSessionOverrides,
  KanbanStartNavigationOptions,
} from "../domain/startIntent";
import { KanbanCardView } from "./KanbanCardView";
import { epicColourIdentity, epicPillColours } from "../../../shared/epicColours";
import { KanbanDetailRail } from "./KanbanDetailRail";
import { KanbanFilterToggle } from "./KanbanFilters";
import { StartTaskConfirmationDialog } from "./KanbanStartTaskDialog";
import { useAppDispatch, useAppSelector } from "../../../store/hooks";
import {
  kanbanStartPreferenceCommitted,
  kanbanDetailOpened,
  kanbanDetailClosed,
} from "../../../store/slices/uiPrefsSlice";
import { piRpcResolveSessionPath } from "../../../services/piRpc";
import {
  selectDefaultKanbanDeployReleaseGate,
  selectDefaultKanbanQaSmokeGate,
  selectDefaultKanbanReviewPrGate,
  selectKanbanDetailTaskPath,
} from "../../../store/selectors/uiPrefsSelectors";
import {
  ALL_LANE_IDS,
  allEpicIds,
  DEFAULT_KANBAN_TASK_AGE_FILTER,
  KANBAN_TASK_AGE_FILTER_OPTIONS,
  loadKanbanFilterPrefs,
  normalizePersistedLaneIds,
  normalizePersistedTaskAgeFilter,
  persistKanbanFilterPrefs,
  toggleValue,
  type ConfirmedStartDispatcherHandler,
  type KanbanFilterToolbarState,
  type ResumeDispatcherHandler,
} from "./kanbanBoardUi";

export type { KanbanFilterToolbarState } from "./kanbanBoardUi";

const NO_LIVE_SESSIONS: number[] = [];

// The editor retains this stable callback; isolate it from board/catalog props.
function useFilterToggle(setFiltersCollapsed: Dispatch<SetStateAction<boolean>>) {
  return useCallback(() => {
    setFiltersCollapsed((collapsed) => !collapsed);
  }, [setFiltersCollapsed]);
}

export function KanbanBoardPane({
  workspace,
  selectedTaskPath,
  onOpenTask,
  onOpenArtifact,
  onStartDispatcher,
  onResumeDispatcher,
  liveCockpitSessionIds = NO_LIVE_SESSIONS,
  ciMonitorRecordsByTaskPath = {},
  onRemoteCiRepair,
  onReviewProposal,
  openProposalReviewTaskPaths,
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
  onRemoteCiRepair?: (task: TaskSummary, request: KanbanRemoteCiRequest) => void;
  onReviewProposal?: (task: TaskSummary) => Promise<void> | void;
  openProposalReviewTaskPaths?: ReadonlySet<string>;
  onFilterToolbarStateChange?: (state: KanbanFilterToolbarState | null) => void;
}) {
  const dispatch = useAppDispatch();
  const rpcSessionIdByCockpitId = useAppSelector(
    (state) => state.harness.piRpcSessionIdByCockpitId,
  );
  const epicColourAssignments = useAppSelector((state) => state.workspace.epicColourAssignments);
  const defaultStayInKanban = useAppSelector((state) =>
    workspace?.root ? state.uiPrefs.kanbanStayInKanbanByWorkspace[workspace.root] === true : false,
  );
  const dispatcherPendingRef = useRef(false);
  const persistedFilters = useMemo(() => loadKanbanFilterPrefs(), []);
  const [selectedEpicIds, setSelectedEpicIds] = useState<string[]>(
    () => persistedFilters.selectedEpicIds ?? [],
  );
  const [selectedLaneIds, setSelectedLaneIds] = useState<KanbanLaneId[]>(
    () => normalizePersistedLaneIds(persistedFilters.selectedLaneIds) ?? ALL_LANE_IDS,
  );
  const [filtersCollapsed, setFiltersCollapsed] = useState(
    () => persistedFilters.filtersCollapsed ?? true,
  );
  const [epicFilterTouched, setEpicFilterTouched] = useState(
    () => persistedFilters.epicFilterTouched ?? false,
  );
  const [myTasksOnly, setMyTasksOnly] = useState(() => persistedFilters.myTasksOnly ?? false);
  const [taskAgeFilter, setTaskAgeFilter] = useState(
    () =>
      normalizePersistedTaskAgeFilter(persistedFilters.taskAgeFilter) ??
      DEFAULT_KANBAN_TASK_AGE_FILTER,
  );
  const defaultQaSmokeGate = useAppSelector(selectDefaultKanbanQaSmokeGate);
  const defaultReviewPrGate = useAppSelector(selectDefaultKanbanReviewPrGate);
  const defaultDeployReleaseGate = useAppSelector(selectDefaultKanbanDeployReleaseGate);
  const detailTaskPath = useAppSelector((state) => selectKanbanDetailTaskPath(state, workspace));
  const [startDialogTaskPath, setStartDialogTaskPath] = useState<string | null>(null);
  const [dispatcherSaving, setDispatcherSaving] = useState(false);
  const [dispatcherError, setDispatcherError] = useState<string | null>(null);
  const [reviewError, setReviewError] = useState<string | null>(null);
  async function reviewProposal(task: TaskSummary) {
    setReviewError(null);
    try {
      await onReviewProposal?.(task);
    } catch (error) {
      setReviewError(error instanceof Error ? error.message : String(error));
    }
  }
  function reviewHandlerForTask(task: TaskSummary) {
    return onReviewProposal && !openProposalReviewTaskPaths?.has(task.path)
      ? (proposal: TaskSummary) => {
          void reviewProposal(proposal);
        }
      : undefined;
  }
  const [localResumeSessionPathsByTaskPath, setLocalResumeSessionPathsByTaskPath] = useState<
    Record<string, { lookupKey: string; path: string | null }>
  >({});
  const toggleFilters = useFilterToggle(setFiltersCollapsed);

  useEffect(() => {
    persistKanbanFilterPrefs({
      selectedEpicIds,
      selectedLaneIds,
      filtersCollapsed,
      epicFilterTouched,
      myTasksOnly,
      taskAgeFilter,
    });
  }, [
    epicFilterTouched,
    filtersCollapsed,
    myTasksOnly,
    selectedEpicIds,
    selectedLaneIds,
    taskAgeFilter,
  ]);

  useEffect(() => {
    if (!onFilterToolbarStateChange) return;
    onFilterToolbarStateChange({ filtersCollapsed, toggleFilters });
    return () => onFilterToolbarStateChange(null);
  }, [filtersCollapsed, onFilterToolbarStateChange, toggleFilters]);

  const allCards = useMemo(() => deriveKanbanCards(workspace?.epics ?? []), [workspace]);
  const resumeSessionLookups = useMemo(
    () =>
      allCards
        .filter(
          (card) =>
            deriveKanbanSessionTraceability(
              card.task,
              liveCockpitSessionIds,
              {
                localSessionPath: "local-session-candidate",
              },
              rpcSessionIdByCockpitId,
            ).resumeAvailable,
        )
        .map((card) => {
          const sessionPath = card.task.kanban?.scheduler?.piSessionPath ?? null;
          return {
            taskPath: card.task.path,
            sessionPath,
            lookupKey: sessionPath ?? "",
          };
        })
        .filter((lookup) => lookup.sessionPath),
    [allCards, liveCockpitSessionIds, rpcSessionIdByCockpitId],
  );

  useEffect(() => {
    let cancelled = false;
    const resolution =
      resumeSessionLookups.length === 0
        ? Promise.resolve([])
        : Promise.all(
            resumeSessionLookups.map(async (lookup) => {
              try {
                const resolvedPath = await piRpcResolveSessionPath(lookup.sessionPath);
                return [
                  lookup.taskPath,
                  { lookupKey: lookup.lookupKey, path: resolvedPath },
                ] as const;
              } catch {
                return [lookup.taskPath, { lookupKey: lookup.lookupKey, path: null }] as const;
              }
            }),
          );

    resolution.then((results) => {
      if (cancelled) return;
      setLocalResumeSessionPathsByTaskPath(Object.fromEntries(results));
    });

    return () => {
      cancelled = true;
    };
  }, [resumeSessionLookups]);

  const resumeSessionLookupKeysByTaskPath = useMemo(
    () =>
      Object.fromEntries(resumeSessionLookups.map((lookup) => [lookup.taskPath, lookup.lookupKey])),
    [resumeSessionLookups],
  );

  const localResumeSessionPathForTask = useCallback(
    (taskPath: string) => {
      const record = localResumeSessionPathsByTaskPath[taskPath];
      if (!record || record.lookupKey !== resumeSessionLookupKeysByTaskPath[taskPath]) return null;
      return record.path;
    },
    [localResumeSessionPathsByTaskPath, resumeSessionLookupKeysByTaskPath],
  );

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

  const currentUserName = workspace?.currentUser?.name?.trim() || null;
  const currentUserError = workspace?.currentUser?.error?.trim() || null;
  const myTasksUnavailable = !currentUserName;
  const myTasksActive = myTasksOnly && !myTasksUnavailable;

  const preAgeFilteredCards = useMemo(
    () =>
      allCards.filter(
        (card) =>
          effectiveSelectedEpicIds.includes(card.epicId) &&
          selectedLaneIds.includes(card.laneId) &&
          (!myTasksActive || isKanbanCardAssociatedWithCurrentUser(card, currentUserName)),
      ),
    [allCards, currentUserName, effectiveSelectedEpicIds, myTasksActive, selectedLaneIds],
  );
  const filteredCards = useMemo(
    () => preAgeFilteredCards.filter((card) => isKanbanCardVisibleForTaskAge(card, taskAgeFilter)),
    [preAgeFilteredCards, taskAgeFilter],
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
  const startDialogCard = useMemo(
    () => allCards.find((card) => card.task.path === startDialogTaskPath) ?? null,
    [allCards, startDialogTaskPath],
  );
  const selectedAgeFilterOption =
    KANBAN_TASK_AGE_FILTER_OPTIONS.find((option) => option.value === taskAgeFilter) ??
    KANBAN_TASK_AGE_FILTER_OPTIONS[0];
  const ageFilterActive = taskAgeFilter !== "all";
  const ageFilterHidesAllCards = ageFilterActive && preAgeFilteredCards.length > 0;
  const emptyBoardMessage = ageFilterHidesAllCards
    ? myTasksActive
      ? `No completed/cancelled cards match My tasks, the current Epic/Lane filters, and ${selectedAgeFilterOption.label}. Choose Show all to include older or undated completed/cancelled tasks.`
      : `No completed/cancelled cards match the current filters. Terminal age is limited to ${selectedAgeFilterOption.label}; choose Show all to include older or undated completed/cancelled tasks.`
    : myTasksActive
      ? "No Kanban cards match My tasks and the current Epic/Lane filters."
      : "No Kanban cards match the current filters. Clear filters to bring cards back.";

  function openStartDialog(task: TaskSummary) {
    setDispatcherError(null);
    setStartDialogTaskPath(task.path);
  }

  async function startDispatcher(
    task: TaskSummary,
    hitlGates: KanbanStartHitlGates,
    sessionOverrides?: KanbanStartSessionOverrides,
    navigation?: KanbanStartNavigationOptions,
  ) {
    if (!onStartDispatcher || dispatcherPendingRef.current) return;
    dispatcherPendingRef.current = true;
    const workspaceRoot = workspace?.root;
    const stayInKanban = navigation?.stayInKanban === true;
    setDispatcherSaving(true);
    setDispatcherError(null);
    try {
      if (stayInKanban) {
        await onStartDispatcher(task, hitlGates, sessionOverrides, { stayInKanban });
      } else if (sessionOverrides) {
        await onStartDispatcher(task, hitlGates, sessionOverrides);
      } else {
        await onStartDispatcher(task, hitlGates);
      }
      if (workspaceRoot) {
        dispatch(kanbanStartPreferenceCommitted({ workspaceRoot, stayInKanban }));
      }
      setStartDialogTaskPath(null);
    } catch (error) {
      setDispatcherError(error instanceof Error ? error.message : String(error));
    } finally {
      dispatcherPendingRef.current = false;
      setDispatcherSaving(false);
    }
  }

  async function resumeDispatcher(task: TaskSummary) {
    if (!onResumeDispatcher || dispatcherPendingRef.current) return;
    dispatcherPendingRef.current = true;
    setDispatcherSaving(true);
    setDispatcherError(null);
    try {
      await onResumeDispatcher(task);
    } catch (error) {
      setDispatcherError(error instanceof Error ? error.message : String(error));
    } finally {
      dispatcherPendingRef.current = false;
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

  return (
    <div className="kanban-board-pane" data-testid="kanban-board-pane">
      {!filtersCollapsed ? (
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
                onClick={() => {
                  setEpicFilterTouched(true);
                  setSelectedEpicIds(allEpicIds(workspace));
                }}
              >
                Select all
              </button>
              <button
                type="button"
                className="kanban-filter-button"
                onClick={() => {
                  setEpicFilterTouched(true);
                  setSelectedEpicIds([]);
                }}
              >
                Select none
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
          <fieldset className="kanban-filter-group kanban-filter-group--lanes">
            <legend>Lanes</legend>
            <div className="kanban-filter-row">
              <button
                type="button"
                className="kanban-filter-button"
                onClick={() => setSelectedLaneIds(ALL_LANE_IDS)}
              >
                Select all
              </button>
              <button
                type="button"
                className="kanban-filter-button"
                onClick={() => setSelectedLaneIds([])}
              >
                Select none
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
          <fieldset className="kanban-filter-group kanban-filter-group--assignee">
            <legend>Assignee</legend>
            <div className="kanban-filter-stack">
              <div className="kanban-filter-row">
                <KanbanFilterToggle
                  label="My tasks"
                  ariaLabel="My tasks"
                  checked={myTasksOnly && !myTasksUnavailable}
                  disabled={myTasksUnavailable}
                  onChange={() => setMyTasksOnly((value) => !value)}
                />
              </div>
              <label className="kanban-filter-select-label">
                <span>Task age</span>
                <select
                  aria-label="Task age"
                  value={taskAgeFilter}
                  onChange={(event) =>
                    setTaskAgeFilter(
                      normalizePersistedTaskAgeFilter(event.target.value) ??
                        DEFAULT_KANBAN_TASK_AGE_FILTER,
                    )
                  }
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
                {`My tasks is unavailable: ${currentUserError ?? "git config user.name is not set for this workspace"}.`}
              </p>
            ) : null}
            <p className="kanban-filter-help">{selectedAgeFilterOption.description}.</p>
          </fieldset>
        </div>
      ) : null}

      {filteredCards.length === 0 ? (
        <p className="kanban-empty-board" role="status">
          {emptyBoardMessage}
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
                        onReviewProposal={reviewHandlerForTask(card.task)}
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
                          onStartDispatcher ? (task) => openStartDialog(task) : undefined
                        }
                        onResumeDispatcher={onResumeDispatcher ? resumeDispatcher : undefined}
                        dispatcherSaving={dispatcherSaving}
                        liveCockpitSessionIds={liveCockpitSessionIds}
                        localResumeSessionPath={localResumeSessionPathForTask(card.task.path)}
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
            onResumeDispatcher={onResumeDispatcher ? (task) => resumeDispatcher(task) : undefined}
            dispatcherSaving={dispatcherSaving}
            dispatcherError={dispatcherError}
            liveCockpitSessionIds={liveCockpitSessionIds}
            localResumeSessionPath={localResumeSessionPathForTask(detailCard.task.path)}
            ciMonitorRecord={ciMonitorRecordsByTaskPath[detailCard.task.path]}
            onRemoteCiRepair={onRemoteCiRepair}
            onReviewProposal={reviewHandlerForTask(detailCard.task)}
          />
        ) : null}
        {dispatcherError && !detailCard && !startDialogCard ? (
          <p role="alert">{dispatcherError}</p>
        ) : null}
        {reviewError ? <p role="alert">{reviewError}</p> : null}
        {startDialogCard && onStartDispatcher ? (
          <StartTaskConfirmationDialog
            key={JSON.stringify([workspace.root, startDialogCard.task.path])}
            task={startDialogCard.task}
            saving={dispatcherSaving}
            error={dispatcherError}
            defaultStayInKanban={defaultStayInKanban}
            defaultQaSmokeGate={defaultQaSmokeGate}
            defaultReviewPrGate={defaultReviewPrGate}
            defaultDeployReleaseGate={defaultDeployReleaseGate}
            onCancel={() => setStartDialogTaskPath(null)}
            onStart={(gates, sessionOverrides, navigation) =>
              void startDispatcher(startDialogCard.task, gates, sessionOverrides, navigation)
            }
          />
        ) : null}
      </div>
    </div>
  );
}
