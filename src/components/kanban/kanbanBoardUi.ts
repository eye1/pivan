import type { TaskSummary, WorkspaceSummary } from "../../types";
import {
  KANBAN_LANES,
  getKanbanLaneTitle,
  type KanbanCard,
  type KanbanLaneId,
} from "../../lib/kanbanBoard";
import type { KanbanStartHitlGates, KanbanStartSessionOverrides } from "../../lib/kanbanScheduler";
import type {
  KanbanPushbackInput,
  KanbanTransitionLane,
  KanbanTransitionRequest,
} from "../../lib/kanbanTransition";

export const STATUS_OPTIONS = [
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

export type StatusFilter = (typeof STATUS_OPTIONS)[number]["id"];

const KANBAN_FILTER_PREF_KEY = "repohub-gui.kanban-filters";

export interface KanbanFilterPrefs {
  selectedEpicIds: string[];
  selectedLaneIds: KanbanLaneId[];
  selectedStatuses: StatusFilter[];
  filtersCollapsed: boolean;
  epicFilterTouched: boolean;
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

export const ALL_STATUS_IDS = STATUS_OPTIONS.map((option) => option.id);
export const ALL_LANE_IDS = KANBAN_LANES.map((lane) => lane.id);

export function allEpicIds(workspace: WorkspaceSummary | null) {
  return workspace?.epics.map((epic) => epic.id) ?? [];
}

export function loadKanbanFilterPrefs(): Partial<KanbanFilterPrefs> {
  try {
    const raw = localStorage.getItem(KANBAN_FILTER_PREF_KEY);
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

export function persistKanbanFilterPrefs(prefs: KanbanFilterPrefs) {
  try {
    localStorage.setItem(KANBAN_FILTER_PREF_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage failures; filters still work for the current session.
  }
}

export function cardMatchesStatus(card: KanbanCard, statuses: StatusFilter[]) {
  if (statuses.length === 0) return false;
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

export function metadataText(value: string | number | null | undefined, fallback = "—") {
  if (value === null || value === undefined || value === "") return fallback;
  return String(value);
}

export function currentLaneLabel(card: KanbanCard): string {
  return getKanbanLaneTitle(card.laneId);
}

export function nextLaneSuggestion(card: KanbanCard): KanbanTransitionLane {
  const currentIndex = KANBAN_LANES.findIndex((lane) => lane.id === card.laneId);
  const nextLane = KANBAN_LANES[Math.min(currentIndex + 1, KANBAN_LANES.length - 1)];
  return nextLane.title as KanbanTransitionLane;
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
