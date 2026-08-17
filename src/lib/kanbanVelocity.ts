import type { EpicSummary, TaskSummary, WorkspaceSummary } from "../types";

export type KanbanVelocityMode = "daily" | "weekly";

const MINUTE_MS = 60 * 1000;

export const KANBAN_LEAD_TIME_BUCKET_SAMPLE_FLOOR = 5;

type KanbanVelocitySegment = {
  epicId: string;
  epicLabel: string;
  epicSlug: string | null;
  epicDetailLabel: string;
  count: number;
  color: string;
};

export type KanbanLeadTimeStats = {
  medianMs: number | null;
  includedCount: number;
  excludedCount: number;
};

export type KanbanVelocityBucket = {
  key: string;
  label: string;
  detailLabel: string;
  total: number;
  segments: KanbanVelocitySegment[];
  leadTime: KanbanLeadTimeStats;
};

export type KanbanVelocityLegendEntry = {
  epicId: string;
  epicLabel: string;
  epicSlug: string | null;
  epicDetailLabel: string;
  color: string;
  total: number;
};

export type KanbanVelocityModel = {
  mode: KanbanVelocityMode;
  buckets: KanbanVelocityBucket[];
  legend: KanbanVelocityLegendEntry[];
  grandTotal: number;
  leadTime: KanbanLeadTimeStats;
  unbucketedDoneCount: number;
};

type BucketSeed = {
  key: string;
  start: Date;
  label: string;
  detailLabel: string;
  counts: Map<string, number>;
  leadTimeDurationsMs: number[];
  leadTimeExcludedCount: number;
};

const VELOCITY_COLORS = [
  "#7c3aed",
  "#0891b2",
  "#16a34a",
  "#f97316",
  "#dc2626",
  "#2563eb",
  "#c026d3",
  "#0f766e",
  "#ca8a04",
  "#db2777",
  "#4f46e5",
  "#65a30d",
];

export function deriveKanbanVelocity(
  workspace: WorkspaceSummary | null,
  mode: KanbanVelocityMode,
  now: Date = new Date(),
): KanbanVelocityModel {
  const safeNow = Number.isNaN(now.getTime()) ? new Date() : now;
  const buckets = mode === "weekly" ? buildWeeklyBuckets(safeNow) : buildDailyBuckets(safeNow);
  const bucketByKey = new Map(buckets.map((bucket) => [bucket.key, bucket]));
  const epicTotals = new Map<string, number>();
  const epicLabels = new Map<string, string>();
  const epicSlugs = new Map<string, string | null>();
  const epicDetailLabels = new Map<string, string>();
  const epicColors = new Map<string, string>();
  const rangeLeadTimeDurationsMs: number[] = [];
  let rangeLeadTimeExcludedCount = 0;
  let unbucketedDoneCount = 0;

  (workspace?.epics ?? []).forEach((epic, epicIndex) => {
    const epicLabel = formatEpicLabel(epic);
    const epicSlug = formatEpicSlug(epic);
    epicLabels.set(epic.id, epicLabel);
    epicSlugs.set(epic.id, epicSlug);
    epicDetailLabels.set(epic.id, formatEpicDetailLabel(epicLabel, epicSlug));
    epicColors.set(epic.id, VELOCITY_COLORS[epicIndex % VELOCITY_COLORS.length]);

    for (const task of epic.tasks) {
      if (!isVelocityEligibleTask(task)) {
        continue;
      }

      const completedAt = parseCompletionDate(task.completedAt);
      if (!completedAt) {
        unbucketedDoneCount += 1;
        continue;
      }

      if (completedAt.getTime() > safeNow.getTime()) {
        continue;
      }

      const key = mode === "weekly" ? dateKey(startOfWeek(completedAt)) : dateKey(completedAt);
      const bucket = bucketByKey.get(key);
      if (!bucket) continue;

      bucket.counts.set(epic.id, (bucket.counts.get(epic.id) ?? 0) + 1);
      epicTotals.set(epic.id, (epicTotals.get(epic.id) ?? 0) + 1);

      const leadTimeDuration = deriveLeadTimeDurationMs(task.createdDate, completedAt);
      if (leadTimeDuration === null) {
        bucket.leadTimeExcludedCount += 1;
        rangeLeadTimeExcludedCount += 1;
      } else {
        bucket.leadTimeDurationsMs.push(leadTimeDuration);
        rangeLeadTimeDurationsMs.push(leadTimeDuration);
      }
    }
  });

  const contributingEpicIds = (workspace?.epics ?? [])
    .map((epic) => epic.id)
    .filter((epicId) => (epicTotals.get(epicId) ?? 0) > 0);

  const renderBuckets: KanbanVelocityBucket[] = buckets.map((bucket) => {
    const segments = contributingEpicIds
      .map((epicId) => ({
        epicId,
        epicLabel: epicLabels.get(epicId) ?? epicId,
        epicSlug: epicSlugs.get(epicId) ?? null,
        epicDetailLabel: epicDetailLabels.get(epicId) ?? epicLabels.get(epicId) ?? epicId,
        count: bucket.counts.get(epicId) ?? 0,
        color: epicColors.get(epicId) ?? VELOCITY_COLORS[0],
      }))
      .filter((segment) => segment.count > 0);
    const total = segments.reduce((sum, segment) => sum + segment.count, 0);
    return {
      key: bucket.key,
      label: bucket.label,
      detailLabel: bucket.detailLabel,
      total,
      segments,
      leadTime: buildLeadTimeStats(bucket.leadTimeDurationsMs, bucket.leadTimeExcludedCount),
    };
  });

  const legend = contributingEpicIds.map((epicId) => ({
    epicId,
    epicLabel: epicLabels.get(epicId) ?? epicId,
    epicSlug: epicSlugs.get(epicId) ?? null,
    epicDetailLabel: epicDetailLabels.get(epicId) ?? epicLabels.get(epicId) ?? epicId,
    color: epicColors.get(epicId) ?? VELOCITY_COLORS[0],
    total: epicTotals.get(epicId) ?? 0,
  }));
  const grandTotal = renderBuckets.reduce((sum, bucket) => sum + bucket.total, 0);

  return {
    mode,
    buckets: renderBuckets,
    legend,
    grandTotal,
    leadTime: buildLeadTimeStats(rangeLeadTimeDurationsMs, rangeLeadTimeExcludedCount),
    unbucketedDoneCount,
  };
}

export function describeVelocityBucket(bucket: KanbanVelocityBucket): string {
  const breakdown = bucket.segments.length
    ? bucket.segments.map((segment) => `${segment.epicDetailLabel} ${segment.count}`).join(", ")
    : "no epic completions";
  const taskLabel = bucket.total === 1 ? "task" : "tasks";
  const leadTimeDescription = describeLeadTimeStats(bucket.leadTime);
  return `${bucket.detailLabel}: ${bucket.total} ${taskLabel} completed — ${breakdown}; ${leadTimeDescription}`;
}

export function formatLeadTimeDuration(durationMs: number | null): string | null {
  if (durationMs === null || !Number.isFinite(durationMs) || durationMs < 0) return null;
  return `${Math.round(durationMs / MINUTE_MS)} min`;
}

export function getDisplayLeadTimeMedianMs(stats: KanbanLeadTimeStats): number | null {
  if (stats.includedCount < KANBAN_LEAD_TIME_BUCKET_SAMPLE_FLOOR) return null;
  return formatLeadTimeDuration(stats.medianMs) ? stats.medianMs : null;
}

export function hasInsufficientLeadTimeSamples(stats: KanbanLeadTimeStats): boolean {
  return stats.includedCount > 0 && stats.includedCount < KANBAN_LEAD_TIME_BUCKET_SAMPLE_FLOOR;
}

function describeLeadTimeStats(stats: KanbanLeadTimeStats): string {
  const sampleLabel = stats.includedCount === 1 ? "sample" : "samples";
  const excludedLabel = stats.excludedCount === 1 ? "sample excluded" : "samples excluded";
  const displayMedian = getDisplayLeadTimeMedianMs(stats);
  const median = formatLeadTimeDuration(displayMedian);
  if (!median) {
    if (hasInsufficientLeadTimeSamples(stats)) {
      return `median lead time unavailable — fewer than ${KANBAN_LEAD_TIME_BUCKET_SAMPLE_FLOOR} samples (${stats.includedCount} ${sampleLabel}, ${stats.excludedCount} ${excludedLabel})`;
    }
    return `median lead time unavailable (${stats.includedCount} ${sampleLabel}, ${stats.excludedCount} ${excludedLabel})`;
  }
  return `median lead time ${median} (${stats.includedCount} ${sampleLabel}, ${stats.excludedCount} ${excludedLabel})`;
}

function buildLeadTimeStats(durationsMs: number[], excludedCount: number): KanbanLeadTimeStats {
  return {
    medianMs: median(durationsMs),
    includedCount: durationsMs.length,
    excludedCount,
  };
}

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[middle] ?? null;
  const lower = sorted[middle - 1];
  const upper = sorted[middle];
  if (lower === undefined || upper === undefined) return null;
  return (lower + upper) / 2;
}

function isVelocityEligibleTask(task: TaskSummary): boolean {
  return Boolean(task.statusText?.trimStart().startsWith("✅"));
}

function parseCompletionDate(value: string | null | undefined): Date | null {
  if (!value?.trim()) return null;
  const parsed = new Date(value.trim());
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function deriveLeadTimeDurationMs(
  createdValue: string | null | undefined,
  completedAt: Date,
): number | null {
  const createdAt = parseFullCreationTimestamp(createdValue);
  if (!createdAt) return null;
  const durationMs = completedAt.getTime() - createdAt.getTime();
  return Number.isFinite(durationMs) && durationMs >= 0 ? durationMs : null;
}

function parseFullCreationTimestamp(value: string | null | undefined): Date | null {
  const trimmed = value?.trim();
  if (!trimmed || /^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return null;
  if (!/[T\s]\d{1,2}:\d{2}/.test(trimmed)) return null;
  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function buildDailyBuckets(now: Date): BucketSeed[] {
  const today = startOfDay(now);
  return Array.from({ length: 30 }, (_, index) => {
    const start = addDays(today, index - 29);
    return {
      key: dateKey(start),
      start,
      label: formatShortDate(start),
      detailLabel: formatLongDate(start),
      counts: new Map<string, number>(),
      leadTimeDurationsMs: [],
      leadTimeExcludedCount: 0,
    };
  });
}

function buildWeeklyBuckets(now: Date): BucketSeed[] {
  const currentMonday = startOfWeek(now);
  return Array.from({ length: 12 }, (_, index) => {
    const start = addDays(currentMonday, (index - 11) * 7);
    const end = addDays(start, 6);
    return {
      key: dateKey(start),
      start,
      label: `${formatShortDate(start)}–${formatShortDate(end)}`,
      detailLabel: `${formatLongDate(start)} through ${formatLongDate(end)}`,
      counts: new Map<string, number>(),
      leadTimeDurationsMs: [],
      leadTimeExcludedCount: 0,
    };
  });
}

function startOfDay(value: Date): Date {
  return new Date(value.getFullYear(), value.getMonth(), value.getDate());
}

function startOfWeek(value: Date): Date {
  const day = value.getDay();
  const mondayOffset = day === 0 ? -6 : 1 - day;
  return addDays(startOfDay(value), mondayOffset);
}

function addDays(value: Date, days: number): Date {
  return new Date(value.getFullYear(), value.getMonth(), value.getDate() + days);
}

function dateKey(value: Date): string {
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, "0");
  const day = String(value.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function formatShortDate(value: Date): string {
  return value.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function formatLongDate(value: Date): string {
  return value.toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" });
}

function formatEpicLabel(epic: EpicSummary): string {
  return epic.id || formatEpicSlug(epic) || "Unlabeled epic";
}

function formatEpicSlug(epic: EpicSummary): string | null {
  const slug = epic.slug.trim();
  return slug ? slug : null;
}

function formatEpicDetailLabel(epicLabel: string, epicSlug: string | null): string {
  if (!epicSlug || epicSlug === epicLabel) return epicLabel;
  return `${epicLabel} — ${epicSlug}`;
}
