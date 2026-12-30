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
  { type: "duty", label: "Duty", color: "#2dd4bf" },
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
  keyOf: (day) => day.type,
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

function assignModelColors(historyOrder: string[], shown: Set<string>): Map<string, string> {
  const colors = new Map<string, string>();
  const available = new Set(MODEL_COLORS);
  const clashes: string[] = [];
  historyOrder.forEach((model, rank) => {
    if (!shown.has(model)) return;
    const preferred = MODEL_COLORS[rank % MODEL_COLORS.length]!;
    if (available.delete(preferred)) colors.set(model, preferred);
    else clashes.push(model);
  });
  const spareColors = [...available];
  clashes.forEach((model, index) => colors.set(model, spareColors[index]!));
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
    .filter(([, { known, incomplete }]) => (known ?? 0) !== 0 || incomplete)
    .map(([name]) => name);
  const top = visible.slice(0, TOP_NAMED);
  const named = new Set(top);
  const rest = new Set(visible.slice(TOP_NAMED));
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
    colors: (shown) =>
      assignModelColors(
        byCost(days, nameOf).map(([model]) => model),
        shown,
      ),
  };
}

function assignEpicColors(
  styles: ReturnType<typeof kanbanEpicStyles>,
  shown: Set<string>,
): Map<string, string> {
  const colors = new Map<string, string>();
  const available = new Set(KANBAN_EPIC_COLORS);
  const without: string[] = [];
  for (const epic of [...shown].sort()) {
    const preferred = styles.get(epic)?.color;
    if (preferred && available.delete(preferred)) colors.set(epic, preferred);
    else without.push(epic);
  }
  const spare = [...available];
  without.forEach((epic, index) => colors.set(epic, spare[index]!));
  return colors;
}

function byEpic(epics: readonly EpicSummary[]): Named {
  const styles = kanbanEpicStyles(epics);
  return {
    nameOf: (day) => day.epicId,
    other: OTHER_EPICS,
    none: NO_EPIC,
    labels: (top) => top.map((epic) => styles.get(epic)?.label ?? epic),
    colors: (shown) => assignEpicColors(styles, shown),
  };
}

function groupingFor(
  breakdown: SessionCostBreakdown,
  days: SessionCostDay[],
  shown: SessionCostDay[],
  epics: readonly EpicSummary[],
): Grouping {
  if (breakdown === "type") return BY_TYPE;
  return topNamed(breakdown === "model" ? byModel(days) : byEpic(epics), shown);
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
