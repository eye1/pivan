import { getPivanStorageItem, removePivanStorageItem, setPivanStorageItem } from "./pivanStorage";

const STORAGE_KEY = "ui-blocking-profiler";
const MAX_BUCKETS = 200;
const MAX_SAMPLES_PER_BUCKET = 24;
const RECENT_CONTEXT_TTL_MS = 1_000;
const STALL_MONITOR_INTERVAL_MS = 100;
const STALL_THRESHOLD_MS = 80;
const RECENT_EVENT_LIMIT = 150;
const RECENT_EVENT_MIN_DURATION_MS = 8;

export type UiProfilerSourceKind =
  | "dom-event"
  | "redux-action"
  | "pi-rpc"
  | "file-watcher"
  | "file-watcher-dispatch"
  | "perf-trace"
  | "main-thread-stall";

export interface UiProfilerRecordInput {
  sourceKind: UiProfilerSourceKind;
  sourceLabel: string;
  durationMs: number;
  metadata?: Record<string, unknown>;
  now?: number;
}

interface UiProfilerBucketSummary {
  sourceKind: UiProfilerSourceKind;
  sourceLabel: string;
  count: number;
  totalDurationMs: number;
  maxDurationMs: number;
  avgDurationMs: number;
  p95DurationMs: number;
  firstSeen: string;
  lastSeen: string;
  metadata: Record<string, unknown>;
}

interface UiProfilerRecentEvent {
  at: string;
  sourceKind: UiProfilerSourceKind;
  sourceLabel: string;
  durationMs: number;
  metadata: Record<string, unknown>;
}

export interface UiProfilerSummary {
  enabled: boolean;
  startedAt: string | null;
  updatedAt: string | null;
  bucketCount: number;
  droppedBucketCount: number;
  totalEventCount: number;
  totalDurationMs: number;
  topByTotalDuration: UiProfilerBucketSummary[];
  topByFrequency: UiProfilerBucketSummary[];
  recentEvents: UiProfilerRecentEvent[];
  recentEventLimit: number;
  recentEventMinDurationMs: number;
}

type Bucket = {
  sourceKind: UiProfilerSourceKind;
  sourceLabel: string;
  count: number;
  totalDurationMs: number;
  maxDurationMs: number;
  samples: number[];
  firstSeenMs: number;
  lastSeenMs: number;
  metadata: Record<string, unknown>;
};

type RecentEvent = UiProfilerRecentEvent & { atMs: number };

type RecentContext = {
  sourceKind: UiProfilerSourceKind;
  sourceLabel: string;
  atMs: number;
};

const buckets = new Map<string, Bucket>();
let droppedBucketCount = 0;
let totalEventCount = 0;
let totalDurationMs = 0;
let startedAtMs: number | null = null;
let updatedAtMs: number | null = null;
let enabledOverride: boolean | null = null;
let recentContext: RecentContext | null = null;
const recentEvents: RecentEvent[] = [];
let stallMonitorTimer: ReturnType<typeof setInterval> | null = null;
let nextExpectedStallTick = 0;

function storageValue(): string | null {
  return getPivanStorageItem(STORAGE_KEY);
}

function isUiResponsivenessProfilerEnabled(): boolean {
  if (enabledOverride !== null) return enabledOverride;
  return ["1", "true", "on", "force-on"].includes(storageValue() ?? "");
}

function persistEnabled(enabled: boolean) {
  enabledOverride = enabled;
  if (enabled) {
    setPivanStorageItem(STORAGE_KEY, "on");
  } else {
    removePivanStorageItem(STORAGE_KEY);
  }
}

function nowIso(ms: number): string {
  return new Date(ms).toISOString();
}

function sanitizeString(value: string, maxLength = 120): string {
  return value
    .replace(/\/Users\/[^/]+/g, "~")
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email]")
    .replace(/[A-Fa-f0-9]{32,}/g, "[hex]")
    .slice(0, maxLength);
}

function basenameOf(path: string): string {
  const normalized = path.replace(/\\/g, "/").replace(/\/$/, "");
  return sanitizeString(normalized.split("/").pop() || "", 80);
}

function extensionOf(basename: string): string | null {
  const match = /\.([A-Za-z0-9]{1,10})$/.exec(basename);
  return match ? match[1].toLowerCase() : null;
}

function pathCategory(path: string): string {
  const normalized = path.replace(/\\/g, "/");
  if (normalized.includes("/.git/")) return "git-metadata";
  if (normalized.includes("/.pi/")) return "pi-state";
  if (normalized.includes("/Library/Application Support/com.pivan.app/worktrees/")) {
    return "pivan-task-worktree";
  }
  if (normalized.includes("/Library/Application Support/com.pivan.app/repositories/")) {
    return "pivan-source-repository";
  }
  if (/\/epics\/E\d{4}[^/]*\/T\d{3}/.test(normalized)) return "pivan-task-artifact";
  if (normalized.includes("/epics/")) return "pivan-epic-artifact";
  if (normalized.startsWith("~/")) return "home-relative";
  if (normalized.startsWith("/")) return "absolute";
  if (normalized.includes("/")) return "relative";
  return "name";
}

function pathDepth(path: string): number {
  return path.replace(/\\/g, "/").split("/").filter(Boolean).length;
}

function sanitizePathMetadata(value: unknown): unknown {
  if (typeof value === "string") {
    const basename = basenameOf(value);
    return {
      category: pathCategory(value),
      basename,
      extension: extensionOf(basename),
      segmentCount: pathDepth(value),
      hiddenSegmentCount: value.split(/[\\/]/).filter((segment) => segment.startsWith(".")).length,
    };
  }
  if (Array.isArray(value)) {
    const categories = new Map<string, number>();
    const basenameSamples: string[] = [];
    for (const item of value) {
      if (typeof item !== "string") continue;
      const category = pathCategory(item);
      categories.set(category, (categories.get(category) ?? 0) + 1);
      if (basenameSamples.length < 4) basenameSamples.push(basenameOf(item));
    }
    return {
      itemCount: value.length,
      pathCategoryCounts: Array.from(categories.entries()).map(([category, count]) => ({
        category,
        count,
      })),
      basenameSamples,
    };
  }
  return sanitizeValue(value, 1);
}

function sanitizeSourceLabel(value: string): string {
  const sanitized = sanitizeString(value, 160);
  return sanitized.replace(/(^|:)(~?\/[^:\s]+)/g, (_match, prefix: string, path: string) => {
    const basename = basenameOf(path);
    return `${prefix}${pathCategory(path)}:${basename || "path"}`;
  });
}

function sanitizeValue(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === "number")
    return Number.isFinite(value) ? Math.round(value * 100) / 100 : null;
  if (typeof value === "boolean") return value;
  if (typeof value === "string") return sanitizeString(value, 160);
  if (Array.isArray(value)) {
    return {
      itemCount: value.length,
      sample: value.slice(0, 4).map((item) => sanitizeValue(item, depth + 1)),
    };
  }
  if (typeof value === "object") {
    if (depth >= 2) return { valueType: "object" };
    const safe: Record<string, unknown> = {};
    for (const [key, nested] of Object.entries(value as Record<string, unknown>).slice(0, 12)) {
      if (/prompt|content|text|body|secret|token|password|diff|input/i.test(key)) {
        safe[key] = typeof nested === "string" ? { length: nested.length } : "[redacted]";
      } else if (/paths?$/i.test(key) || /path/i.test(key)) {
        safe[key] = sanitizePathMetadata(nested);
      } else if (/targetName|sourceLabel/i.test(key) && typeof nested === "string") {
        safe[key] = sanitizeSourceLabel(nested);
      } else {
        safe[key] = sanitizeValue(nested, depth + 1);
      }
    }
    return safe;
  }
  return String(value);
}

function sanitizeMetadata(metadata: Record<string, unknown> | undefined): Record<string, unknown> {
  return (sanitizeValue(metadata ?? {}) as Record<string, unknown>) ?? {};
}

function bucketKey(sourceKind: UiProfilerSourceKind, sourceLabel: string): string {
  return `${sourceKind}\u0000${sanitizeSourceLabel(sourceLabel)}`;
}

function percentile(samples: number[], pct: number): number {
  if (samples.length === 0) return 0;
  const sorted = [...samples].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.ceil((pct / 100) * sorted.length) - 1);
  return sorted[index] ?? 0;
}

function summarizeBucket(bucket: Bucket): UiProfilerBucketSummary {
  return {
    sourceKind: bucket.sourceKind,
    sourceLabel: bucket.sourceLabel,
    count: bucket.count,
    totalDurationMs: Math.round(bucket.totalDurationMs),
    maxDurationMs: Math.round(bucket.maxDurationMs),
    avgDurationMs: Math.round(bucket.totalDurationMs / Math.max(1, bucket.count)),
    p95DurationMs: Math.round(percentile(bucket.samples, 95)),
    firstSeen: nowIso(bucket.firstSeenMs),
    lastSeen: nowIso(bucket.lastSeenMs),
    metadata: bucket.metadata,
  };
}

function shouldRecordRecentEvent(sourceKind: UiProfilerSourceKind, durationMs: number): boolean {
  return sourceKind === "main-thread-stall" || durationMs >= RECENT_EVENT_MIN_DURATION_MS;
}

function appendRecentEvent(input: {
  sourceKind: UiProfilerSourceKind;
  sourceLabel: string;
  durationMs: number;
  metadata: Record<string, unknown>;
  now: number;
}) {
  if (!shouldRecordRecentEvent(input.sourceKind, input.durationMs)) return;
  recentEvents.push({
    atMs: input.now,
    at: nowIso(input.now),
    sourceKind: input.sourceKind,
    sourceLabel: input.sourceLabel,
    durationMs: input.durationMs,
    metadata: input.metadata,
  });
  while (recentEvents.length > RECENT_EVENT_LIMIT) recentEvents.shift();
}

function summarizeRecentEvents(): UiProfilerRecentEvent[] {
  return recentEvents.map(({ atMs: _atMs, ...event }) => event);
}

export function resetUiResponsivenessProfiler(now = Date.now()) {
  buckets.clear();
  droppedBucketCount = 0;
  totalEventCount = 0;
  totalDurationMs = 0;
  recentContext = null;
  recentEvents.length = 0;
  startedAtMs = now;
  updatedAtMs = null;
}

export function setUiResponsivenessProfilerEnabled(
  enabled: boolean,
  options: { reset?: boolean } = {},
) {
  persistEnabled(enabled);
  if (enabled) {
    if (options.reset || startedAtMs === null) resetUiResponsivenessProfiler();
    startUiResponsivenessProfilerStallMonitor();
  } else {
    stopUiResponsivenessProfilerStallMonitor();
  }
}

export function recordUiProfilerContext(
  sourceKind: UiProfilerSourceKind,
  sourceLabel: string,
  now = performance.now(),
) {
  if (!isUiResponsivenessProfilerEnabled()) return;
  recentContext = { sourceKind, sourceLabel: sanitizeSourceLabel(sourceLabel), atMs: now };
}

export function recordUiProfilerTiming(input: UiProfilerRecordInput) {
  if (!isUiResponsivenessProfilerEnabled()) return;
  const durationMs = Math.max(0, Math.round(input.durationMs));
  const now = input.now ?? Date.now();
  const sourceLabel = sanitizeSourceLabel(input.sourceLabel);
  const metadata = sanitizeMetadata(input.metadata);
  appendRecentEvent({
    sourceKind: input.sourceKind,
    sourceLabel,
    durationMs,
    metadata,
    now,
  });
  const key = bucketKey(input.sourceKind, sourceLabel);
  let bucket = buckets.get(key);
  if (!bucket) {
    if (buckets.size >= MAX_BUCKETS) {
      droppedBucketCount += 1;
      return;
    }
    bucket = {
      sourceKind: input.sourceKind,
      sourceLabel,
      count: 0,
      totalDurationMs: 0,
      maxDurationMs: 0,
      samples: [],
      firstSeenMs: now,
      lastSeenMs: now,
      metadata,
    };
    buckets.set(key, bucket);
  }
  bucket.count += 1;
  bucket.totalDurationMs += durationMs;
  bucket.maxDurationMs = Math.max(bucket.maxDurationMs, durationMs);
  bucket.lastSeenMs = now;
  bucket.metadata = { ...bucket.metadata, ...metadata };
  bucket.samples.push(durationMs);
  if (bucket.samples.length > MAX_SAMPLES_PER_BUCKET) bucket.samples.shift();
  totalEventCount += 1;
  totalDurationMs += durationMs;
  updatedAtMs = now;
}

export function profileUiEventHandler<T>(
  sourceKind: UiProfilerSourceKind,
  sourceLabel: string,
  fn: () => T,
  metadata?: Record<string, unknown>,
): T {
  if (!isUiResponsivenessProfilerEnabled()) return fn();
  recordUiProfilerContext(sourceKind, sourceLabel);
  const started = performance.now();
  try {
    return fn();
  } finally {
    recordUiProfilerTiming({
      sourceKind,
      sourceLabel,
      durationMs: performance.now() - started,
      metadata,
    });
  }
}

export function recordUiMainThreadStall(driftMs: number, intervalMs = STALL_MONITOR_INTERVAL_MS) {
  if (!isUiResponsivenessProfilerEnabled()) return;
  const now = performance.now();
  const contextAgeMs = recentContext ? now - recentContext.atMs : Number.POSITIVE_INFINITY;
  const attributed = recentContext && contextAgeMs <= RECENT_CONTEXT_TTL_MS ? recentContext : null;
  const sourceLabel = attributed
    ? `after ${attributed.sourceKind}:${attributed.sourceLabel}`
    : "unattributed";
  recordUiProfilerTiming({
    sourceKind: "main-thread-stall",
    sourceLabel,
    durationMs: driftMs,
    metadata: {
      intervalMs,
      attribution: attributed
        ? {
            sourceKind: attributed.sourceKind,
            sourceLabel: attributed.sourceLabel,
            ageMs: Math.round(contextAgeMs),
          }
        : "unattributed",
    },
  });
}

export function getUiResponsivenessProfilerSummary(limit = 12): UiProfilerSummary {
  const summaries = [...buckets.values()].map(summarizeBucket);
  return {
    enabled: isUiResponsivenessProfilerEnabled(),
    startedAt: startedAtMs === null ? null : nowIso(startedAtMs),
    updatedAt: updatedAtMs === null ? null : nowIso(updatedAtMs),
    bucketCount: buckets.size,
    droppedBucketCount,
    totalEventCount,
    totalDurationMs: Math.round(totalDurationMs),
    topByTotalDuration: [...summaries]
      .sort((left, right) => right.totalDurationMs - left.totalDurationMs)
      .slice(0, limit),
    topByFrequency: [...summaries].sort((left, right) => right.count - left.count).slice(0, limit),
    recentEvents: summarizeRecentEvents().slice(-limit),
    recentEventLimit: RECENT_EVENT_LIMIT,
    recentEventMinDurationMs: RECENT_EVENT_MIN_DURATION_MS,
  };
}

function startUiResponsivenessProfilerStallMonitor(): () => void {
  if (stallMonitorTimer !== null) return stopUiResponsivenessProfilerStallMonitor;
  nextExpectedStallTick = performance.now() + STALL_MONITOR_INTERVAL_MS;
  stallMonitorTimer = setInterval(() => {
    if (!isUiResponsivenessProfilerEnabled()) {
      nextExpectedStallTick = performance.now() + STALL_MONITOR_INTERVAL_MS;
      return;
    }
    const now = performance.now();
    const driftMs = now - nextExpectedStallTick;
    if (driftMs >= STALL_THRESHOLD_MS) {
      recordUiMainThreadStall(Math.round(driftMs), STALL_MONITOR_INTERVAL_MS);
    }
    nextExpectedStallTick = now + STALL_MONITOR_INTERVAL_MS;
  }, STALL_MONITOR_INTERVAL_MS);
  return stopUiResponsivenessProfilerStallMonitor;
}

function stopUiResponsivenessProfilerStallMonitor() {
  if (stallMonitorTimer !== null) {
    clearInterval(stallMonitorTimer);
    stallMonitorTimer = null;
  }
}
