import type { SessionCostDay, SessionCostType } from "../../../shared/sessionCost";
import type { EpicSummary } from "../../../types";
import {
  KANBAN_EPIC_COLORS,
  kanbanCompletionBucketKey,
  kanbanEpicStyles,
  type KanbanVelocityMode,
} from "./kanbanVelocity";
import { formatMeasurement, formatSessionCost } from "./taskDetailPresentation";

const SESSION_COST_TYPES: { type: SessionCostType; label: string; color: string }[] = [
  { type: "planning", label: "Planning", color: "#f472b6" },
  { type: "implementation", label: "Implementation", color: "#60a5fa" },
  { type: "review", label: "Review", color: "#fbbf24" },
  { type: "followUp", label: "Follow-up", color: "#4ade80" },
  { type: "friction", label: "Friction", color: "#f87171" },
  { type: "epicAssistant", label: "Epic assistant", color: "#c4b5fd" },
  { type: "other", label: "Other", color: "#a8adb7" },
];

export type SessionCostBreakdown = "type" | "model" | "epic";

const TOP_NAMED = 8;
const MODEL_COLORS = [
  "#60a5fa",
  "#fb923c",
  "#4ade80",
  "#f472b6",
  "#fbbf24",
  "#c4b5fd",
  "#2dd4bf",
  "#f87171",
  "#fcf983",
  "#b961fb",
  "#9aae2f",
  "#22d3ee",
];
const OTHER_MODELS = { key: "other", label: "Other models", color: "#cbd5e1" };
const UNKNOWN_MODEL = { key: "unknown", label: "Unknown model", color: "#64748b" };
const OTHER_EPICS = { ...OTHER_MODELS, label: "Other epics" };
const NO_EPIC = { ...UNKNOWN_MODEL, key: "none", label: "No epic" };

type Sum = { known: number | null; incomplete: boolean };

type Group = { key: string; label: string; color: string };

type Grouping = { groups: Group[]; keyOf: (day: SessionCostDay) => string | null };

type SessionCostEntry = Sum & Group;

export type SessionCostBucket = Sum & {
  key: string;
  label: string;
  detailLabel: string;
  entries: SessionCostEntry[];
  pending: boolean;
};

export type SessionCostModel = Sum & {
  breakdown: SessionCostBreakdown;
  buckets: SessionCostBucket[];
  legend: SessionCostEntry[];
  partialBuckets: number;
};

type PeriodBucket = { key: string; label: string; detailLabel: string };

function add(sum: Sum, day: SessionCostDay) {
  if (day.knownCostUsd !== null) sum.known = (sum.known ?? 0) + day.knownCostUsd;
  sum.incomplete ||= day.incomplete;
}

const BY_TYPE: Grouping = {
  groups: SESSION_COST_TYPES.map(({ type, label, color }) => ({ key: type, label, color })),
  keyOf: (day) => (day.type === "duty" ? "epicAssistant" : day.type),
};

function modelName(model: string) {
  const slash = model.indexOf("/");
  return { provider: model.slice(0, Math.max(slash, 0)), id: model.slice(slash + 1) };
}

function byCost(
  days: SessionCostDay[],
  nameOf: (day: SessionCostDay) => string | null,
): [string, Sum][] {
  const totals = new Map<string, Sum>();
  for (const day of days) {
    const name = nameOf(day);
    if (name === null) continue;
    const sum = totals.get(name) ?? { known: null, incomplete: false };
    add(sum, day);
    totals.set(name, sum);
  }
  return [...totals].sort(
    ([a, costA], [b, costB]) => (costB.known ?? 0) - (costA.known ?? 0) || a.localeCompare(b),
  );
}

function hasCost({ known, incomplete }: Sum): boolean {
  return (known ?? 0) !== 0 || incomplete;
}

function colorsFromFirstCost(days: SessionCostDay[]): Map<string, string> {
  const modelsByDate = new Map<string, Set<string>>();
  for (const { date, model, knownCostUsd, incomplete } of days) {
    if (model === null || !hasCost({ known: knownCostUsd, incomplete })) continue;
    modelsByDate.set(date, (modelsByDate.get(date) ?? new Set<string>()).add(model));
  }
  const colors = new Map<string, string>();
  const lastUsed = new Map(MODEL_COLORS.map((color) => [color, ""]));
  for (const [date, models] of [...modelsByDate].sort(([a], [b]) => a.localeCompare(b))) {
    const newcomers: string[] = [];
    for (const model of models) {
      const color = colors.get(model);
      if (color) lastUsed.set(color, date);
      else newcomers.push(model);
    }
    for (const model of newcomers.sort()) {
      const [color] = [...lastUsed].reduce((oldest, next) => (next[1] < oldest[1] ? next : oldest));
      colors.set(model, color);
      lastUsed.set(color, date);
    }
  }
  return colors;
}

function assignColors(
  claims: Map<string, string>,
  shown: Set<string>,
  palette: readonly string[],
): Map<string, string> {
  const colors = new Map<string, string>();
  const available = new Set(palette);
  const clashes: string[] = [];
  for (const [name, color] of claims) {
    if (!shown.has(name)) continue;
    if (available.delete(color)) colors.set(name, color);
    else clashes.push(name);
  }
  const spareColors = [...available];
  clashes.forEach((name, index) => colors.set(name, spareColors[index]!));
  return colors;
}

type Named = {
  nameOf: (day: SessionCostDay) => string | null;
  other: Group;
  none: Group;
  labels: (top: string[]) => string[];
  colors: (shown: Set<string>) => Map<string, string>;
};

function topNamed(
  { nameOf, other, none, labels, colors }: Named,
  shown: SessionCostDay[],
): Grouping {
  const visible = byCost(shown, nameOf)
    .filter(([, sum]) => hasCost(sum))
    .map(([name]) => name);
  const top = visible.length === TOP_NAMED + 1 ? visible : visible.slice(0, TOP_NAMED);
  const named = new Set(top);
  const rest = new Set(visible.slice(top.length));
  const colorOf = colors(named);
  const texts = labels(top);
  return {
    groups: [
      ...top.map((name, index) => ({
        key: `named:${name}`,
        label: texts[index]!,
        color: colorOf.get(name)!,
      })),
      other,
      none,
    ],
    keyOf: (day) => {
      const name = nameOf(day);
      if (name === null) return none.key;
      if (named.has(name)) return `named:${name}`;
      return rest.has(name) ? other.key : null;
    },
  };
}

function modelLabels(models: string[]): string[] {
  const names = models.map(modelName);
  return names.map(({ provider, id }) => {
    const shared = names.filter((other) => other.id === id).length > 1;
    return shared ? `${id} (${provider})` : id;
  });
}

function byModel(days: SessionCostDay[]): Named {
  const nameOf = (day: SessionCostDay) => day.model;
  return {
    nameOf,
    other: OTHER_MODELS,
    none: UNKNOWN_MODEL,
    labels: modelLabels,
    colors: (shown) => assignColors(colorsFromFirstCost(days), shown, MODEL_COLORS),
  };
}

function epicClaims(
  days: SessionCostDay[],
  styles: ReturnType<typeof kanbanEpicStyles>,
): Map<string, string> {
  const firstCost = new Map<string, string>();
  for (const { date, epicId, knownCostUsd, incomplete } of days) {
    if (epicId === null || !hasCost({ known: knownCostUsd, incomplete })) continue;
    const first = firstCost.get(epicId);
    if (first === undefined || date < first) firstCost.set(epicId, date);
  }
  const removed = (epic: string) => Number(!styles.has(epic));
  const ordered = [...firstCost].sort(
    ([a, firstA], [b, firstB]) =>
      removed(a) - removed(b) || firstA.localeCompare(firstB) || a.localeCompare(b),
  );
  const byNumber = (epic: string) =>
    KANBAN_EPIC_COLORS[(Number(epic.slice(1)) - 1) % KANBAN_EPIC_COLORS.length]!;
  return new Map(ordered.map(([epic]) => [epic, styles.get(epic)?.color ?? byNumber(epic)]));
}

function byEpic(days: SessionCostDay[], epics: readonly EpicSummary[]): Named {
  const styles = kanbanEpicStyles(epics);
  return {
    nameOf: (day) => day.epicId,
    other: OTHER_EPICS,
    none: NO_EPIC,
    labels: (top) => top.map((epic) => styles.get(epic)?.label ?? epic),
    colors: (shown) => assignColors(epicClaims(days, styles), shown, KANBAN_EPIC_COLORS),
  };
}

function groupingFor(
  breakdown: SessionCostBreakdown,
  days: SessionCostDay[],
  shown: SessionCostDay[],
  epics: readonly EpicSummary[],
): Grouping {
  if (breakdown === "type") return BY_TYPE;
  return topNamed(breakdown === "model" ? byModel(days) : byEpic(days, epics), shown);
}

function sumByGroup(days: SessionCostDay[], { groups, keyOf }: Grouping): SessionCostEntry[] {
  return groups.flatMap((group) => {
    const own = days.filter((day) => keyOf(day) === group.key);
    if (!own.length) return [];
    const entry: SessionCostEntry = { ...group, known: null, incomplete: false };
    own.forEach((day) => add(entry, day));
    return [entry];
  });
}

function sumOf(days: SessionCostDay[]): Sum {
  const sum: Sum = { known: null, incomplete: false };
  days.forEach((day) => add(sum, day));
  return sum;
}

function localDate(key: string): Date {
  const [year, month, day] = key.split("-").map(Number);
  return new Date(year ?? 0, (month ?? 1) - 1, day ?? 1);
}

export function deriveSessionCost(
  days: SessionCostDay[],
  periodBuckets: PeriodBucket[],
  mode: KanbanVelocityMode,
  completeFrom: string | null,
  breakdown: SessionCostBreakdown = "type",
  epics: readonly EpicSummary[] = [],
): SessionCostModel {
  const byBucket = new Map<string, SessionCostDay[]>(
    periodBuckets.map((bucket) => [bucket.key, []]),
  );
  for (const day of days) {
    byBucket.get(kanbanCompletionBucketKey(localDate(day.date), mode))?.push(day);
  }
  const shown = [...byBucket.values()].flat();
  const grouping = groupingFor(breakdown, days, shown, epics);
  const buckets = periodBuckets.map(({ key, label, detailLabel }) => {
    const own = byBucket.get(key) ?? [];
    return {
      key,
      label,
      detailLabel,
      ...sumOf(own),
      entries: sumByGroup(own, grouping),
      pending: completeFrom !== null && key < completeFrom,
    };
  });
  return {
    breakdown,
    buckets,
    legend: sumByGroup(shown, grouping),
    ...sumOf(shown),
    partialBuckets: buckets.filter((bucket) => bucket.incomplete).length,
  };
}

export function formatCost({ known, incomplete }: Sum): string {
  return formatMeasurement(formatSessionCost(known), incomplete);
}

export function describeSessionCostBucket(bucket: SessionCostBucket): string {
  const entries = bucket.entries.length
    ? bucket.entries.map((entry) => `${entry.label} ${formatCost(entry)}`).join(", ")
    : "no session cost";
  const total = bucket.entries.length ? `total ${formatCost(bucket)} — ` : "";
  const pending = bucket.pending ? "; older sessions are still being added" : "";
  return `${bucket.detailLabel}: ${total}${entries}${pending}`;
}

export function formatCompleteFrom(key: string): string {
  return localDate(key).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}
