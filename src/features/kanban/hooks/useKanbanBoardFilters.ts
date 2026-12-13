import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import type { WorkspaceSummary } from "../../../types";
import type { KanbanCard, KanbanLaneId } from "../model/kanbanBoard";
import {
  allEpicIds,
  contextualKanbanEpicId,
  DEFAULT_KANBAN_TASK_AGE_FILTER,
  deriveKanbanBoardFilterView,
  initialKanbanFilters,
  normalizePersistedTaskAgeFilter,
  selectedKanbanEpicIds,
  toggleValue,
} from "../model/kanbanBoardFilters";
import {
  loadKanbanFilterPrefs,
  persistKanbanFilterPrefs,
  type KanbanFilterToolbarState,
} from "../ui/kanbanBoardUi";

function useFilterToggle(setFiltersCollapsed: Dispatch<SetStateAction<boolean>>) {
  return useCallback(() => {
    setFiltersCollapsed((collapsed) => !collapsed);
  }, [setFiltersCollapsed]);
}

export function useKanbanBoardFilters(
  workspace: WorkspaceSummary | null,
  cards: KanbanCard[],
  selectedTaskPath: string | null,
  onToolbarStateChange?: (state: KanbanFilterToolbarState | null) => void,
) {
  const saved = useMemo(() => loadKanbanFilterPrefs(), []);
  const [filters, setFilters] = useState(() => initialKanbanFilters(saved));
  const [filtersCollapsed, setFiltersCollapsed] = useState(() => saved.filtersCollapsed ?? true);
  const { selectedEpicIds, selectedLaneIds, epicFilterTouched, myTasksOnly, taskAgeFilter } =
    filters;
  const toggleFilters = useFilterToggle(setFiltersCollapsed);
  useEffect(
    () => persistKanbanFilterPrefs({ ...filters, filtersCollapsed }),
    [filters, filtersCollapsed],
  );
  useEffect(() => {
    if (!onToolbarStateChange) return;
    onToolbarStateChange({ filtersCollapsed, toggleFilters });
    return () => onToolbarStateChange(null);
  }, [filtersCollapsed, onToolbarStateChange, toggleFilters]);

  const filterView = useMemo(
    () =>
      deriveKanbanBoardFilterView(cards, workspace, {
        selectedEpicIds,
        selectedLaneIds,
        epicFilterTouched,
        myTasksOnly,
        taskAgeFilter,
      }),
    [
      cards,
      workspace,
      selectedEpicIds,
      selectedLaneIds,
      epicFilterTouched,
      myTasksOnly,
      taskAgeFilter,
    ],
  );
  const contextualEpicId = useMemo(
    () => contextualKanbanEpicId(workspace, selectedTaskPath),
    [workspace, selectedTaskPath],
  );

  return {
    ...filterView,
    contextualEpicId,
    filtersCollapsed,
    selectedLaneIds,
    taskAgeFilter,
    allEpicIds: () => allEpicIds(workspace),
    selectEpics: (ids: string[]) =>
      setFilters((state) => ({ ...state, epicFilterTouched: true, selectedEpicIds: ids })),
    toggleEpic: (id: string) =>
      setFilters((state) => ({
        ...state,
        epicFilterTouched: true,
        selectedEpicIds: toggleValue(
          selectedKanbanEpicIds(workspace, {
            epicFilterTouched,
            selectedEpicIds: state.selectedEpicIds,
          }),
          id,
        ),
      })),
    selectLanes: (ids: KanbanLaneId[]) =>
      setFilters((state) => ({ ...state, selectedLaneIds: ids })),
    toggleLane: (id: KanbanLaneId) =>
      setFilters((state) => ({
        ...state,
        selectedLaneIds: toggleValue(state.selectedLaneIds, id),
      })),
    toggleMyTasks: () => setFilters((state) => ({ ...state, myTasksOnly: !state.myTasksOnly })),
    selectAge: (value: string) =>
      setFilters((state) => ({
        ...state,
        taskAgeFilter: normalizePersistedTaskAgeFilter(value) ?? DEFAULT_KANBAN_TASK_AGE_FILTER,
      })),
  };
}
