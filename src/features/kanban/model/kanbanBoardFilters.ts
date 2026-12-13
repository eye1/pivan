import type { WorkspaceSummary } from "../../../types";
import {
  KANBAN_LANES,
  groupKanbanCardsByLane,
  isKanbanCardAssociatedWithCurrentUser,
  isKanbanCardVisibleForTaskAge,
  type KanbanCard,
  type KanbanLaneId,
  type KanbanTaskAgeFilterValue,
} from "./kanbanBoard";

export interface KanbanFilterPrefs {
  selectedEpicIds: string[];
  selectedLaneIds: KanbanLaneId[];
  filtersCollapsed: boolean;
  epicFilterTouched: boolean;
  myTasksOnly: boolean;
  taskAgeFilter: KanbanTaskAgeFilterValue;
}

export function toggleValue<T>(values: T[], value: T) {
  return values.includes(value)
    ? values.filter((candidate) => candidate !== value)
    : [...values, value];
}

export const ALL_LANE_IDS = KANBAN_LANES.map((lane) => lane.id);
export const DEFAULT_KANBAN_TASK_AGE_FILTER: KanbanTaskAgeFilterValue = "7d";
export const KANBAN_TASK_AGE_FILTER_OPTIONS: Array<{
  value: KanbanTaskAgeFilterValue;
  label: string;
  description: string;
}> = [
  {
    value: "1d",
    label: "Last 1 day",
    description:
      "Limit completed/cancelled tasks to the last 1 day; use trace date as fallback. Unfinished tasks are unaffected",
  },
  {
    value: "2d",
    label: "Last 2 days",
    description:
      "Limit completed/cancelled tasks to the last 2 days; use trace date as fallback. Unfinished tasks are unaffected",
  },
  {
    value: "3d",
    label: "Last 3 days",
    description:
      "Limit completed/cancelled tasks to the last 3 days; use trace date as fallback. Unfinished tasks are unaffected",
  },
  {
    value: "7d",
    label: "Last 7 days",
    description:
      "Limit completed/cancelled tasks to the last 7 days; use trace date as fallback. Unfinished tasks are unaffected",
  },
  {
    value: "14d",
    label: "Last 14 days",
    description:
      "Limit completed/cancelled tasks to the last 14 days; use trace date as fallback. Unfinished tasks are unaffected",
  },
  {
    value: "30d",
    label: "Last 30 days",
    description:
      "Limit completed/cancelled tasks to the last 30 days; use trace date as fallback. Unfinished tasks are unaffected",
  },
  {
    value: "all",
    label: "Show all",
    description: "Include older and undated completed/cancelled tasks too",
  },
];

export function allEpicIds(workspace: WorkspaceSummary | null) {
  return workspace?.epics.map((epic) => epic.id) ?? [];
}

function normalizePersistedLaneIds(value: unknown): KanbanLaneId[] | null {
  if (!Array.isArray(value)) return null;
  const supported = [
    ...new Set(value.map((lane) => (lane === "integrate" ? "review-pr" : lane))),
  ].filter((lane): lane is KanbanLaneId => ALL_LANE_IDS.includes(lane as KanbanLaneId));
  return supported.length > 0 ? supported : ALL_LANE_IDS;
}

export function normalizePersistedTaskAgeFilter(value: unknown): KanbanTaskAgeFilterValue | null {
  return KANBAN_TASK_AGE_FILTER_OPTIONS.some((option) => option.value === value)
    ? (value as KanbanTaskAgeFilterValue)
    : null;
}

export function initialKanbanFilters(
  saved: Partial<Omit<KanbanFilterPrefs, "selectedLaneIds" | "taskAgeFilter">> & {
    selectedLaneIds?: unknown;
    taskAgeFilter?: unknown;
  },
): Omit<KanbanFilterPrefs, "filtersCollapsed"> {
  return {
    selectedEpicIds: saved.selectedEpicIds ?? [],
    selectedLaneIds: normalizePersistedLaneIds(saved.selectedLaneIds) ?? ALL_LANE_IDS,
    epicFilterTouched: saved.epicFilterTouched ?? false,
    myTasksOnly: saved.myTasksOnly ?? false,
    taskAgeFilter:
      normalizePersistedTaskAgeFilter(saved.taskAgeFilter) ?? DEFAULT_KANBAN_TASK_AGE_FILTER,
  };
}

export function selectedKanbanEpicIds(
  workspace: WorkspaceSummary | null,
  filters: Pick<KanbanFilterPrefs, "epicFilterTouched" | "selectedEpicIds">,
) {
  return !filters.epicFilterTouched && filters.selectedEpicIds.length === 0
    ? allEpicIds(workspace)
    : filters.selectedEpicIds;
}

export function contextualKanbanEpicId(
  workspace: WorkspaceSummary | null,
  selectedTaskPath: string | null,
) {
  if (!workspace || !selectedTaskPath) return null;
  return (
    workspace.epics.find((epic) => epic.tasks.some((task) => task.path === selectedTaskPath))?.id ??
    null
  );
}

export function deriveKanbanBoardFilterView(
  cards: KanbanCard[],
  workspace: WorkspaceSummary | null,
  filters: Pick<
    KanbanFilterPrefs,
    "epicFilterTouched" | "selectedEpicIds" | "selectedLaneIds" | "myTasksOnly" | "taskAgeFilter"
  >,
) {
  const effectiveSelectedEpicIds = selectedKanbanEpicIds(workspace, filters);
  const currentUserName = workspace?.currentUser?.name?.trim() || null;
  const currentUserError = workspace?.currentUser?.error?.trim() || null;
  const myTasksUnavailable = !currentUserName;
  const myTasksActive = filters.myTasksOnly && !myTasksUnavailable;
  const preAgeCards = cards.filter(
    (card) =>
      effectiveSelectedEpicIds.includes(card.epicId) &&
      filters.selectedLaneIds.includes(card.laneId) &&
      (!myTasksActive || isKanbanCardAssociatedWithCurrentUser(card, currentUserName)),
  );
  const filteredCards = preAgeCards.filter((card) =>
    isKanbanCardVisibleForTaskAge(card, filters.taskAgeFilter),
  );
  const selectedAgeFilterOption =
    KANBAN_TASK_AGE_FILTER_OPTIONS.find((option) => option.value === filters.taskAgeFilter) ??
    KANBAN_TASK_AGE_FILTER_OPTIONS[0];
  const ageLabel = selectedAgeFilterOption.label;
  const ageFilterHidesAllCards = filters.taskAgeFilter !== "all" && preAgeCards.length > 0;
  const emptyBoardMessage = ageFilterHidesAllCards
    ? myTasksActive
      ? `No completed/cancelled cards match My tasks, the current Epic/Lane filters, and ${ageLabel}. Choose Show all to include older or undated completed/cancelled tasks.`
      : `No completed/cancelled cards match the current filters. Terminal age is limited to ${ageLabel}; choose Show all to include older or undated completed/cancelled tasks.`
    : myTasksActive
      ? "No Kanban cards match My tasks and the current Epic/Lane filters."
      : "No Kanban cards match the current filters. Clear filters to bring cards back.";

  return {
    effectiveSelectedEpicIds,
    currentUserError,
    myTasksUnavailable,
    myTasksActive,
    selectedAgeFilterOption,
    filteredCards,
    groupedCards: groupKanbanCardsByLane(filteredCards),
    visibleLanes: KANBAN_LANES.filter((lane) => filters.selectedLaneIds.includes(lane.id)),
    emptyBoardMessage,
  };
}
