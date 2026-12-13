import type { TaskSummary } from "../../../types";
import { getKanbanLaneTitle, type KanbanCard } from "../model/kanbanBoard";
import type { KanbanFilterPrefs } from "../model/kanbanBoardFilters";
import { getPivanStorageItem, setPivanStorageItem } from "../../../lib/pivanStorage";
const KANBAN_FILTER_PREF_KEY = "kanban-filters";

export type StartDispatcherHandler = (task: TaskSummary) => void;

export type { ResumeDispatcherHandler } from "../state/kanbanBoardActions";

export interface KanbanFilterToolbarState {
  filtersCollapsed: boolean;
  toggleFilters: () => void;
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
