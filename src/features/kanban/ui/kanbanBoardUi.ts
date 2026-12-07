import type { TaskSummary, WorkspaceSummary } from "../../../types";

import {
  KANBAN_LANES,
  getKanbanLaneTitle,
  type KanbanCard,
  type KanbanLaneId,
  type KanbanTaskAgeFilterValue,
} from "../model/kanbanBoard";
import type {
  KanbanStartHitlGates,
  KanbanStartSessionOverrides,
  KanbanStartNavigationOptions,
} from "../domain/startIntent";
import { getPivanStorageItem, setPivanStorageItem } from "../../../lib/pivanStorage";
import { deriveSingleCardDispatcherEligibility } from "../index";
import { deriveStartWorkflowEligibility } from "../model/kanbanWorkflow";
import type { KanbanSessionTraceability } from "../model/kanbanScheduler";

export function canShowKanbanCardStart(
  task: TaskSummary,
  traceability: Pick<KanbanSessionTraceability, "liveLinkedSession" | "resumeAvailable">,
): boolean {
  if (traceability.liveLinkedSession || traceability.resumeAvailable) return false;
  if (!task.kanban) return deriveStartWorkflowEligibility(task).eligible;
  return (
    task.kanban.modeType === "Dispatcher-managed" &&
    deriveSingleCardDispatcherEligibility(task).eligible
  );
}

const KANBAN_FILTER_PREF_KEY = "kanban-filters";

export interface KanbanFilterPrefs {
  selectedEpicIds: string[];
  selectedLaneIds: KanbanLaneId[];
  filtersCollapsed: boolean;
  epicFilterTouched: boolean;
  myTasksOnly: boolean;
  taskAgeFilter: KanbanTaskAgeFilterValue;
}

export type StartDispatcherHandler = (task: TaskSummary) => void;

export type ConfirmedStartDispatcherHandler = (
  task: TaskSummary,
  hitlGates?: KanbanStartHitlGates,
  sessionOverrides?: KanbanStartSessionOverrides,
  navigation?: KanbanStartNavigationOptions,
) => Promise<void>;

export type ResumeDispatcherHandler = (task: TaskSummary) => Promise<void>;

export interface KanbanFilterToolbarState {
  filtersCollapsed: boolean;
  toggleFilters: () => void;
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

function serializeKanbanFilterPrefs(prefs: KanbanFilterPrefs): string | null {
  try {
    return JSON.stringify(prefs);
  } catch {
    return null;
  }
}

export function persistKanbanFilterPrefs(prefs: KanbanFilterPrefs) {
  const serialized = serializeKanbanFilterPrefs(prefs);
  if (serialized !== null) setPivanStorageItem(KANBAN_FILTER_PREF_KEY, serialized);
}

export function metadataText(value: string | number | null | undefined, fallback = "—") {
  if (value === null || value === undefined || value === "") return fallback;
  return String(value);
}

export function currentLaneLabel(card: KanbanCard): string {
  return getKanbanLaneTitle(card.laneId);
}
