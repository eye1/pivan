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

type Sum = { known: number | null; incomplete: boolean };

type SessionCostEntry = Sum & { type: SessionCostType; label: string; color: string };

export type SessionCostBucket = Sum & {
  key: string;
  label: string;
  detailLabel: string;
  types: SessionCostEntry[];
  pending: boolean;
};

export type SessionCostModel = Sum & {
  buckets: SessionCostBucket[];
  legend: SessionCostEntry[];
  partialBuckets: number;
};

type PeriodBucket = { key: string; label: string; detailLabel: string };

function add(sum: Sum, day: SessionCostDay) {
  if (day.knownCostUsd !== null) sum.known = (sum.known ?? 0) + day.knownCostUsd;
  sum.incomplete ||= day.incomplete;
}

function sumByType(days: SessionCostDay[]): SessionCostEntry[] {
  return SESSION_COST_TYPES.flatMap((type) => {
    const own = days.filter((day) => day.type === type.type);
    if (!own.length) return [];
    const entry: SessionCostEntry = { ...type, known: null, incomplete: false };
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
): SessionCostModel {
  const byBucket = new Map<string, SessionCostDay[]>(
    periodBuckets.map((bucket) => [bucket.key, []]),
  );
  for (const day of days) {
    byBucket.get(kanbanCompletionBucketKey(localDate(day.date), mode))?.push(day);
  }
  const buckets = periodBuckets.map(({ key, label, detailLabel }) => {
    const own = byBucket.get(key) ?? [];
    return {
      key,
      label,
      detailLabel,
      ...sumOf(own),
      types: sumByType(own),
      pending: completeFrom !== null && key < completeFrom,
    };
  });
  const shown = [...byBucket.values()].flat();
  return {
    buckets,
    legend: sumByType(shown),
    ...sumOf(shown),
    partialBuckets: buckets.filter((bucket) => bucket.incomplete).length,
  };
}

export function formatCost({ known, incomplete }: Sum): string {
  return formatMeasurement(formatSessionCost(known), incomplete);
}

export function describeSessionCostBucket(bucket: SessionCostBucket): string {
  const types = bucket.types.length
    ? bucket.types.map((entry) => `${entry.label} ${formatCost(entry)}`).join(", ")
    : "no session cost";
  const total = bucket.types.length ? `total ${formatCost(bucket)} — ` : "";
  const pending = bucket.pending ? "; older sessions are still being added" : "";
  return `${bucket.detailLabel}: ${total}${types}${pending}`;
}

export function formatCompleteFrom(key: string): string {
  return localDate(key).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}
