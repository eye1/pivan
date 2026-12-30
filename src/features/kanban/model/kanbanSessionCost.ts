import type { SessionCostDay, SessionCostType } from "../../../shared/sessionCost";
import { kanbanCompletionBucketKey, type KanbanVelocityMode } from "./kanbanVelocity";
import { formatMeasurement, formatSessionCost } from "./taskDetailPresentation";

const SESSION_COST_TYPES: { type: SessionCostType; label: string; color: string }[] = [
  { type: "planning", label: "Planning", color: "#f472b6" },
  { type: "implementation", label: "Implementation", color: "#60a5fa" },
  { type: "review", label: "Review", color: "#fbbf24" },
  { type: "followUp", label: "Follow-up", color: "#4ade80" },
  { type: "friction", label: "Friction", color: "#f87171" },
  { type: "epicAssistant", label: "Epic assistant", color: "#c4b5fd" },
  { type: "duty", label: "Duty", color: "#2dd4bf" },
  { type: "other", label: "Other", color: "#a8adb7" },
];

export type SessionCostBreakdown = "type" | "model";

const TOP_MODELS = 8;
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
  keyOf: (day) => day.type,
};

function modelName(model: string) {
  const slash = model.indexOf("/");
  return { provider: model.slice(0, Math.max(slash, 0)), id: model.slice(slash + 1) };
}

function modelsByCost(days: SessionCostDay[]): [string, Sum][] {
  const totals = new Map<string, Sum>();
  for (const day of days) {
    if (day.model === null) continue;
    const sum = totals.get(day.model) ?? { known: null, incomplete: false };
    add(sum, day);
    totals.set(day.model, sum);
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

function assignModelColors(
  byFirstCost: Map<string, string>,
  shown: Set<string>,
): Map<string, string> {
  const colors = new Map<string, string>();
  const available = new Set(MODEL_COLORS);
  const clashes: string[] = [];
  for (const [model, color] of byFirstCost) {
    if (!shown.has(model)) continue;
    if (available.delete(color)) colors.set(model, color);
    else clashes.push(model);
  }
  const spareColors = [...available];
  clashes.forEach((model, index) => colors.set(model, spareColors[index]!));
  return colors;
}

function byModel(days: SessionCostDay[], shown: SessionCostDay[]): Grouping {
  const visible = modelsByCost(shown)
    .filter(([, sum]) => hasCost(sum))
    .map(([model]) => model);
  const top = visible.slice(0, TOP_MODELS);
  const named = new Set(top);
  const other = new Set(visible.slice(TOP_MODELS));
  const colors = assignModelColors(colorsFromFirstCost(days), named);
  const ids = top.map((model) => modelName(model).id);
  const groups = top.map((model) => {
    const { provider, id } = modelName(model);
    const shared = ids.indexOf(id) !== ids.lastIndexOf(id);
    return {
      key: `model:${model}`,
      label: shared ? `${id} (${provider})` : id,
      color: colors.get(model)!,
    };
  });
  return {
    groups: [...groups, OTHER_MODELS, UNKNOWN_MODEL],
    keyOf: ({ model }) => {
      if (model === null) return UNKNOWN_MODEL.key;
      if (named.has(model)) return `model:${model}`;
      return other.has(model) ? OTHER_MODELS.key : null;
    },
  };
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
): SessionCostModel {
  const byBucket = new Map<string, SessionCostDay[]>(
    periodBuckets.map((bucket) => [bucket.key, []]),
  );
  for (const day of days) {
    byBucket.get(kanbanCompletionBucketKey(localDate(day.date), mode))?.push(day);
  }
  const shown = [...byBucket.values()].flat();
  const grouping = breakdown === "model" ? byModel(days, shown) : BY_TYPE;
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
