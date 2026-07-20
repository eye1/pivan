import type { TaskSummary, WorkspaceSummary } from "../../types";
import {
  KANBAN_LANES,
  getKanbanLaneCanonicalValue,
  getKanbanLaneTitle,
  type KanbanCard,
  type KanbanLaneId,
  type KanbanTaskAgeFilterValue,
} from "../../lib/kanbanBoard";
import type { KanbanStartHitlGates, KanbanStartSessionOverrides } from "../../lib/kanbanScheduler";
import type {
  KanbanPushbackInput,
  KanbanTransitionLane,
  KanbanTransitionRequest,
} from "../../lib/kanbanTransition";
import { getPivanStorageItem, setPivanStorageItem } from "../../lib/pivanStorage";

const KANBAN_FILTER_PREF_KEY = "kanban-filters";

export interface KanbanFilterPrefs {
  selectedEpicIds: string[];
  selectedLaneIds: KanbanLaneId[];
  filtersCollapsed: boolean;
  epicFilterTouched: boolean;
  myTasksOnly: boolean;
  taskAgeFilter: KanbanTaskAgeFilterValue;
}

export type ApplyTransitionHandler = (
  task: TaskSummary,
  request: KanbanTransitionRequest,
) => Promise<void>;

export type StartDispatcherHandler = (task: TaskSummary) => void;

export type ConfirmedStartDispatcherHandler = (
  task: TaskSummary,
  hitlGates: KanbanStartHitlGates,
  sessionOverrides?: KanbanStartSessionOverrides,
) => Promise<void>;

export type ResumeDispatcherHandler = (task: TaskSummary) => Promise<void>;

export interface KanbanFilterToolbarState {
  filtersCollapsed: boolean;
  toggleFilters: () => void;
}

export type KanbanTransitionDraft = Partial<KanbanTransitionRequest> & {
  pushback?: Partial<KanbanPushbackInput>;
};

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
  { value: "1d", label: "Last 1 day", description: "Show tasks created in the last 1 day" },
  { value: "2d", label: "Last 2 days", description: "Show tasks created in the last 2 days" },
  { value: "3d", label: "Last 3 days", description: "Show tasks created in the last 3 days" },
  { value: "7d", label: "Last 7 days", description: "Show tasks created in the last 7 days" },
  { value: "14d", label: "Last 14 days", description: "Show tasks created in the last 14 days" },
  { value: "30d", label: "Last 30 days", description: "Show tasks created in the last 30 days" },
  { value: "all", label: "Show all", description: "Include older and undated tasks" },
];

export function allEpicIds(workspace: WorkspaceSummary | null) {
  return workspace?.epics.map((epic) => epic.id) ?? [];
}

export function loadKanbanFilterPrefs(): Partial<KanbanFilterPrefs> {
  try {
    const raw = getPivanStorageItem(KANBAN_FILTER_PREF_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as Partial<KanbanFilterPrefs>;
  } catch {
    return {};
  }
}

export function normalizePersistedLaneIds(value: unknown): KanbanLaneId[] | null {
  if (!Array.isArray(value)) return null;
  const supported = value.filter((lane): lane is KanbanLaneId =>
    ALL_LANE_IDS.includes(lane as KanbanLaneId),
  );
  return supported.length > 0 ? supported : ALL_LANE_IDS;
}

export function normalizePersistedTaskAgeFilter(value: unknown): KanbanTaskAgeFilterValue | null {
  return KANBAN_TASK_AGE_FILTER_OPTIONS.some((option) => option.value === value)
    ? (value as KanbanTaskAgeFilterValue)
    : null;
}

export function persistKanbanFilterPrefs(prefs: KanbanFilterPrefs) {
  try {
    setPivanStorageItem(KANBAN_FILTER_PREF_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage failures; filters still work for the current session.
  }
}

export function metadataText(value: string | number | null | undefined, fallback = "—") {
  if (value === null || value === undefined || value === "") return fallback;
  return String(value);
}

export function currentLaneLabel(card: KanbanCard): string {
  return getKanbanLaneTitle(card.laneId);
}

export function currentLaneCanonicalValue(card: KanbanCard): KanbanTransitionLane {
  return getKanbanLaneCanonicalValue(card.laneId) as KanbanTransitionLane;
}

export function nextLaneSuggestion(card: KanbanCard): KanbanTransitionLane {
  const currentIndex = KANBAN_LANES.findIndex((lane) => lane.id === card.laneId);
  const nextLane = KANBAN_LANES[Math.min(currentIndex + 1, KANBAN_LANES.length - 1)];
  return nextLane.canonicalValue as KanbanTransitionLane;
}

export function emptyPushback(): KanbanPushbackInput {
  return {
    failedCheck: "",
    observed: "",
    expected: "",
    repro: "",
    evidence: "",
    returnCriteria: "",
  };
}
