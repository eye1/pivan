import type { EpicSummary, TaskSummary, WorkspaceSummary } from "../../../types";

import { parseImplementationTimestamp } from "./kanbanImplementationTimestamp";

export type KanbanVelocityMode = "daily" | "weekly" | "monthly";

const MINUTE_MS = 60 * 1000;
const DAILY_ROLLING_WINDOW_DAYS = 7;
const KANBAN_VELOCITY_MAX_PERIOD_OFFSET = 1000;

export const KANBAN_EXECUTION_TIME_BUCKET_SAMPLE_FLOOR = 5;

type KanbanVelocitySegment = {
  epicId: string;
  epicLabel: string;
  epicSlug: string | null;
  epicDetailLabel: string;
  count: number;
  color: string;
};

export type KanbanExecutionTimeStats = {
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
  executionTime: KanbanExecutionTimeStats;
  /**
   * Daily only: pooled median over completions on this local date and the six
   * preceding local dates (including dates before the visible period).
   */
  rollingExecutionTime?: KanbanExecutionTimeStats;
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
  executionTime: KanbanExecutionTimeStats;
  period: {
    offset: number;
    maxOffset: number;
    startKey: string;
    endKey: string;
    detailLabel: string;
  };
  unbucketedDoneCount: number;
};

type RollingSample = { key: string; durationMs: number | null };

type BucketSeed = {
  key: string;
  start: Date;
  end: Date;
  label: string;
  detailLabel: string;
  counts: Map<string, number>;
  executionTimeDurationsMs: number[];
  executionTimeExcludedCount: number;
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
  periodOffset = 0,
): KanbanVelocityModel {
  const safeNow = Number.isNaN(now.getTime()) ? new Date() : now;
  const maxOffset = historyMaxOffset(workspace, mode, safeNow);
  const offset = Number.isFinite(periodOffset)
    ? Math.min(maxOffset, Math.max(0, Math.floor(periodOffset)))
    : 0;
  const anchor =
    mode === "monthly"
      ? addMonths(safeNow, -offset * 12)
      : addDays(safeNow, -offset * (mode === "weekly" ? 84 : 30));
  const buckets =
    mode === "monthly"
      ? buildMonthlyBuckets(anchor)
      : mode === "weekly"
        ? buildWeeklyBuckets(anchor)
        : buildDailyBuckets(anchor);
  const first = buckets[0];
  const last = buckets[buckets.length - 1];
  const bucketByKey = new Map(buckets.map((bucket) => [bucket.key, bucket]));
  const rollingLookbackStartKey = dateKey(addDays(first.start, 1 - DAILY_ROLLING_WINDOW_DAYS));
  const rollingSamples: RollingSample[] = [];
  const epicTotals = new Map<string, number>();
  const epicLabels = new Map<string, string>();
  const epicSlugs = new Map<string, string | null>();
  const epicDetailLabels = new Map<string, string>();
  const epicColors = new Map<string, string>();
  const rangeExecutionTimeDurationsMs: number[] = [];
  let rangeExecutionTimeExcludedCount = 0;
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

      const key =
        mode === "monthly"
          ? dateKey(addMonths(completedAt, 0))
          : mode === "weekly"
            ? dateKey(startOfWeek(completedAt))
            : dateKey(completedAt);
      if (mode === "daily" && key >= rollingLookbackStartKey && key <= last.key) {
        rollingSamples.push({
          key,
          durationMs: deriveExecutionTimeDurationMs(task, completedAt),
        });
      }
      const bucket = bucketByKey.get(key);
      if (!bucket) continue;

      bucket.counts.set(epic.id, (bucket.counts.get(epic.id) ?? 0) + 1);
      epicTotals.set(epic.id, (epicTotals.get(epic.id) ?? 0) + 1);

      const executionTimeDuration = deriveExecutionTimeDurationMs(task, completedAt);
      if (executionTimeDuration === null) {
        bucket.executionTimeExcludedCount += 1;
        rangeExecutionTimeExcludedCount += 1;
      } else {
        bucket.executionTimeDurationsMs.push(executionTimeDuration);
        rangeExecutionTimeDurationsMs.push(executionTimeDuration);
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
      executionTime: buildExecutionTimeStats(
        bucket.executionTimeDurationsMs,
        bucket.executionTimeExcludedCount,
      ),
      ...(mode === "daily"
        ? { rollingExecutionTime: buildRollingExecutionTimeStats(bucket.start, rollingSamples) }
        : {}),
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
    executionTime: buildExecutionTimeStats(
      rangeExecutionTimeDurationsMs,
      rangeExecutionTimeExcludedCount,
    ),
    period: {
      offset,
      maxOffset,
      startKey: dateKey(first.start),
      endKey: dateKey(last.end),
      detailLabel: `${formatLongDate(first.start)} – ${formatLongDate(last.end)}`,
    },
    unbucketedDoneCount,
  };
}

export function describeVelocityBucket(bucket: KanbanVelocityBucket): string {
  const breakdown = bucket.segments.length
    ? bucket.segments.map((segment) => `${segment.epicDetailLabel} ${segment.count}`).join(", ")
    : "no epic completions";
  const taskLabel = bucket.total === 1 ? "task" : "tasks";
  const executionTimeDescription = bucket.rollingExecutionTime
    ? describeRollingExecutionTimeStats(bucket.rollingExecutionTime)
    : describeExecutionTimeStats(bucket.executionTime);
  return `${bucket.detailLabel}: ${bucket.total} ${taskLabel} completed — ${breakdown}; ${executionTimeDescription}`;
}

export function deriveTaskExecutionTimeDurationMs(
  task: TaskSummary,
  now: Date = new Date(),
): number | null {
  if (!isVelocityEligibleTask(task) || !Number.isFinite(now.getTime())) return null;
  const completedAt = parseCompletionDate(task.completedAt);
  if (!completedAt || completedAt.getTime() > now.getTime()) return null;
  return deriveExecutionTimeDurationMs(task, completedAt);
}

export function formatTaskDetailsExecutionTime(durationMs: number | null): string | null {
  if (durationMs === null || !Number.isFinite(durationMs) || durationMs < 0) return null;

  const totalMinutes = Math.round(durationMs / MINUTE_MS);
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  return (
    [days ? `${days} d` : null, hours ? `${hours} h` : null, minutes ? `${minutes} min` : null]
      .filter(Boolean)
      .join(" ") || "0 min"
  );
}

export function formatExecutionTimeDuration(durationMs: number | null): string | null {
  if (durationMs === null || !Number.isFinite(durationMs) || durationMs < 0) return null;
  return `${Math.round(durationMs / MINUTE_MS)} min`;
}

export function getDisplayExecutionTimeMedianMs(stats: KanbanExecutionTimeStats): number | null {
  if (stats.includedCount < KANBAN_EXECUTION_TIME_BUCKET_SAMPLE_FLOOR) return null;
  return formatExecutionTimeDuration(stats.medianMs) ? stats.medianMs : null;
}

export function hasInsufficientExecutionTimeSamples(stats: KanbanExecutionTimeStats): boolean {
  return stats.includedCount > 0 && stats.includedCount < KANBAN_EXECUTION_TIME_BUCKET_SAMPLE_FLOOR;
}

function describeRollingExecutionTimeStats(stats: KanbanExecutionTimeStats): string {
  const sampleLabel = stats.includedCount === 1 ? "ticket" : "tickets";
  const counts = `${stats.includedCount} ${sampleLabel}, ${stats.excludedCount} excluded`;
  const median = formatExecutionTimeDuration(getRollingExecutionTimeMedianMs(stats));
  const window = "7-day rolling median execution time (this day and the six before)";
  return median ? `${window} ${median} (${counts})` : `${window} unavailable (${counts})`;
}

function describeExecutionTimeStats(stats: KanbanExecutionTimeStats): string {
  const sampleLabel = stats.includedCount === 1 ? "ticket" : "tickets";
  const excludedLabel = stats.excludedCount === 1 ? "ticket excluded" : "tickets excluded";
  const displayMedian = getDisplayExecutionTimeMedianMs(stats);
  const median = formatExecutionTimeDuration(displayMedian);
  if (!median) {
    if (hasInsufficientExecutionTimeSamples(stats)) {
      return `median execution time unavailable — fewer than ${KANBAN_EXECUTION_TIME_BUCKET_SAMPLE_FLOOR} tickets (${stats.includedCount} ${sampleLabel}, ${stats.excludedCount} ${excludedLabel})`;
    }
    return `median execution time unavailable (${stats.includedCount} ${sampleLabel}, ${stats.excludedCount} ${excludedLabel})`;
  }
  return `median execution time ${median} (${stats.includedCount} ${sampleLabel}, ${stats.excludedCount} ${excludedLabel})`;
}

function buildExecutionTimeStats(
  durationsMs: number[],
  excludedCount: number,
): KanbanExecutionTimeStats {
  return {
    medianMs: median(durationsMs),
    includedCount: durationsMs.length,
    excludedCount,
  };
}

function buildRollingExecutionTimeStats(
  endDate: Date,
  samples: RollingSample[],
): KanbanExecutionTimeStats {
  const startKey = dateKey(addDays(endDate, 1 - DAILY_ROLLING_WINDOW_DAYS));
  const endKey = dateKey(endDate);
  const durations: number[] = [];
  let excluded = 0;
  for (const sample of samples) {
    if (sample.key < startKey || sample.key > endKey) continue;
    if (sample.durationMs === null) excluded += 1;
    else durations.push(sample.durationMs);
  }
  return buildExecutionTimeStats(durations, excluded);
}

/** Rolling stats have no sample floor: any nonempty valid population plots. */
export function getRollingExecutionTimeMedianMs(stats: KanbanExecutionTimeStats): number | null {
  return formatExecutionTimeDuration(stats.medianMs) ? stats.medianMs : null;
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

function deriveExecutionTimeDurationMs(task: TaskSummary, completedAt: Date): number | null {
  // Recovery belongs to approved backfill/start writers, never rendering.
  const start = parseImplementationTimestamp(task.kanban?.implementationStartedAt);
  if (start === null) return null;
  const durationMs = completedAt.getTime() - start;
  return Number.isFinite(durationMs) && durationMs >= 0 ? durationMs : null;
}

function historyMaxOffset(
  workspace: WorkspaceSummary | null,
  mode: KanbanVelocityMode,
  now: Date,
): number {
  let oldest: Date | null = null;
  for (const epic of workspace?.epics ?? []) {
    for (const task of epic.tasks) {
      if (!isVelocityEligibleTask(task)) continue;
      const date = parseCompletionDate(task.completedAt);
      if (date && date <= now && (!oldest || date < oldest)) oldest = date;
    }
  }
  if (!oldest) return 0;

  if (mode === "monthly") {
    const firstMonth = addMonths(now, -11);
    const monthsBeforeStart =
      (firstMonth.getFullYear() - oldest.getFullYear()) * 12 +
      firstMonth.getMonth() -
      oldest.getMonth();
    return Math.max(0, Math.ceil(monthsBeforeStart / 12));
  }

  const days = mode === "weekly" ? 84 : 30;
  const start = mode === "weekly" ? addDays(startOfWeek(now), -77) : addDays(startOfDay(now), -29);
  const target = startOfDay(oldest).getTime();
  const reachesHistory = (offset: number) => {
    const candidate = addDays(start, -offset * days).getTime();
    return !Number.isFinite(candidate) || candidate <= target;
  };
  if (reachesHistory(0)) return 0;
  let high = KANBAN_VELOCITY_MAX_PERIOD_OFFSET;
  while (!reachesHistory(high)) high *= 2;
  let low = 0;
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (reachesHistory(middle)) high = middle;
    else low = middle;
  }
  return high;
}

function buildDailyBuckets(now: Date): BucketSeed[] {
  const today = startOfDay(now);
  return Array.from({ length: 30 }, (_, index) => {
    const start = addDays(today, index - 29);
    return {
      key: dateKey(start),
      start,
      end: start,
      label: formatShortDate(start),
      detailLabel: formatLongDate(start),
      counts: new Map<string, number>(),
      executionTimeDurationsMs: [],
      executionTimeExcludedCount: 0,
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
      end,
      label: `${formatShortDate(start)}–${formatShortDate(end)}`,
      detailLabel: `${formatLongDate(start)} through ${formatLongDate(end)}`,
      counts: new Map<string, number>(),
      executionTimeDurationsMs: [],
      executionTimeExcludedCount: 0,
    };
  });
}

function buildMonthlyBuckets(now: Date): BucketSeed[] {
  return Array.from({ length: 12 }, (_, index) => {
    const start = addMonths(now, index - 11);
    const end = addDays(addMonths(start, 1), -1);
    return {
      key: dateKey(start),
      start,
      end,
      label: start.toLocaleDateString(undefined, { month: "short", year: "numeric" }),
      detailLabel: `${formatLongDate(start)} through ${formatLongDate(end)}`,
      counts: new Map<string, number>(),
      executionTimeDurationsMs: [],
      executionTimeExcludedCount: 0,
    };
  });
}

/** Anchor at local month start before shifting, including for month-end dates. */
function addMonths(value: Date, months: number): Date {
  const month = startOfDay(value);
  month.setDate(1);
  month.setMonth(month.getMonth() + months);
  return month;
}

function startOfDay(value: Date): Date {
  const day = new Date(value);
  day.setHours(0, 0, 0, 0);
  return day;
}

function startOfWeek(value: Date): Date {
  const day = value.getDay();
  const mondayOffset = day === 0 ? -6 : 1 - day;
  return addDays(startOfDay(value), mondayOffset);
}

function addDays(value: Date, days: number): Date {
  const day = startOfDay(value);
  day.setDate(day.getDate() + days);
  return day;
}

function dateKey(value: Date): string {
  const year = String(value.getFullYear()).padStart(4, "0");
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
