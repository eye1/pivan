import type { EpicSummary } from "../../../types";
import {
  kanbanCompletionBucketKey,
  readKanbanCompletion,
  type KanbanVelocityModel,
} from "./kanbanVelocity";

type Category = string | null;
type Counts = Map<Category, number>;
type Field = "workType" | "area";
type CompletionColors = Record<Field, ReadonlyMap<string, string>>;

type CategoryCount = { label: string; count: number };
export type BreakdownSegment = CategoryCount & {
  id: string;
  color: string;
  members?: CategoryCount[];
};

type BreakdownBucket = {
  key: string;
  label: string;
  detailLabel: string;
  total: number;
  segments: BreakdownSegment[];
};

export type KanbanCompletionBreakdown = {
  buckets: BreakdownBucket[];
  legend: BreakdownSegment[];
  total: number;
};

const TOP_CATEGORY_COUNT = 8;
const CATEGORY_COLORS = [
  "#58b9f4",
  "#f6c349",
  "#53cc8a",
  "#e587c0",
  "#bda3ff",
  "#fa905a",
  "#52d3ce",
  "#f1737e",
  "#b3d75c",
  "#8eacfa",
  "#e6b492",
  "#d68de8",
];

export function buildCompletionColors(epics: readonly EpicSummary[]): CompletionColors {
  const values = { workType: new Map<string, number>(), area: new Map<string, number>() };
  for (const epic of epics) {
    for (const task of epic.tasks) {
      const classification = task.kanban?.classification;
      for (const field of ["workType", "area"] as const) {
        const value = classification?.[field]?.trim();
        if (value) values[field].set(value, (values[field].get(value) ?? 0) + 1);
      }
    }
  }
  function palette(counts: Map<string, number>): ReadonlyMap<string, string> {
    const ranked = [...counts].sort(
      ([a, aCount], [b, bCount]) => bCount - aCount || a.localeCompare(b),
    );
    return new Map(
      ranked
        .slice(0, CATEGORY_COLORS.length)
        .map(([label], index) => [label, CATEGORY_COLORS[index]]),
    );
  }
  return { workType: palette(values.workType), area: palette(values.area) };
}

export function selectBreakdownEpic(
  epics: readonly EpicSummary[],
  velocity: KanbanVelocityModel,
  selectedEpicId: string | null,
): EpicSummary | undefined {
  const selected = epics.find((epic) => epic.id === selectedEpicId);
  if (selected) return selected;

  const mostCompleted = velocity.legend.reduce<(typeof velocity.legend)[number] | undefined>(
    (best, entry) => (!best || entry.total > best.total ? entry : best),
    undefined,
  );
  return epics.find((epic) => epic.id === mostCompleted?.epicId) ?? epics[0];
}

export function deriveAreaBreakdown(
  epic: EpicSummary | undefined,
  velocity: KanbanVelocityModel,
  now: Date,
  colors: CompletionColors,
): KanbanCompletionBreakdown {
  return deriveCompletionBreakdown(epic ? [epic] : [], "area", velocity, now, colors.area);
}

export function deriveTypeBreakdown(
  epics: readonly EpicSummary[],
  velocity: KanbanVelocityModel,
  now: Date,
  colors: CompletionColors,
): KanbanCompletionBreakdown {
  return deriveCompletionBreakdown(epics, "workType", velocity, now, colors.workType);
}

function deriveCompletionBreakdown(
  epics: readonly EpicSummary[],
  field: Field,
  velocity: KanbanVelocityModel,
  now: Date,
  colors: ReadonlyMap<string, string>,
): KanbanCompletionBreakdown {
  const countsByBucket = new Map(
    velocity.buckets.map(({ key }) => [key, new Map<Category, number>()]),
  );
  const counts = new Map<Category, number>();
  for (const epic of epics) {
    for (const task of epic.tasks) {
      const completedAt = readKanbanCompletion(task, now);
      if (!(completedAt instanceof Date)) continue;
      const bucket = countsByBucket.get(kanbanCompletionBucketKey(completedAt, velocity.mode));
      if (!bucket) continue;
      const value = task.kanban?.classification?.[field]?.trim() || null;
      increment(bucket, value);
      increment(counts, value);
    }
  }

  const ranked = [...counts.keys()].sort(
    (a, b) => (counts.get(b) ?? 0) - (counts.get(a) ?? 0) || (a ?? "").localeCompare(b ?? ""),
  );
  const categoryLabel = (value: Category) =>
    value ?? (counts.has("Unclassified") ? "Unclassified (missing)" : "Unclassified");
  const groups = ranked.slice(0, TOP_CATEGORY_COUNT).map((value) => ({
    id: value === null ? "missing" : `value:${value}`,
    label: categoryLabel(value),
    color: value === null ? "#ccd3db" : (colors.get(value) ?? overflowColor(value)),
    values: [value],
  }));
  const otherValues = ranked.slice(TOP_CATEGORY_COUNT);
  if (otherValues.length) {
    groups.push({
      id: "other",
      label: groups.some(({ label }) => label === "Other") ? "Other (grouped)" : "Other",
      color: "#8792a2",
      values: otherValues,
    });
  }

  function segments(source: Counts): BreakdownSegment[] {
    return groups.flatMap(({ id, label, color, values }) => {
      const members = values.flatMap((value) => {
        const count = source.get(value) ?? 0;
        return count ? [{ label: categoryLabel(value), count }] : [];
      });
      if (!members.length) return [];
      return [
        { id, label, color, count: sumCounts(members), ...(id === "other" ? { members } : {}) },
      ];
    });
  }

  const legend = segments(counts);
  return {
    legend,
    total: sumCounts(legend),
    buckets: velocity.buckets.map(({ key, label, detailLabel }) => {
      const breakdown = segments(countsByBucket.get(key) ?? new Map());
      return { key, label, detailLabel, total: sumCounts(breakdown), segments: breakdown };
    }),
  };
}

function increment(counts: Counts, category: Category) {
  counts.set(category, (counts.get(category) ?? 0) + 1);
}

function sumCounts(entries: CategoryCount[]): number {
  return entries.reduce((sum, entry) => sum + entry.count, 0);
}

function overflowColor(value: string): string {
  let hash = 2166136261;
  for (const character of value) hash = Math.imul(hash ^ character.codePointAt(0)!, 16777619);
  const hue = (hash >>> 0) % 360;
  return `hsl(${hue}, 65%, 70%)`;
}
