import { useEffect, useRef, useState } from "react";
import {
  MEMORY_TREND_CONSTANTS,
  classifyMemoryTrend,
  emptyMemoryTrendState,
  formatMemoryKb,
  recordMemoryObservation,
  type MemoryTrendResult,
  type MemoryTrendState,
} from "../lib/memoryTrend";
import { getMemorySnapshot, type MemorySnapshot } from "../services/workspace";

function formatAge(ms: number | null): string {
  if (!Number.isFinite(ms) || ms === null || ms < 0) return "fresh";
  if (ms < 1_000) return "fresh";
  return `${Math.round(ms / 1_000)}s old`;
}

function formatWindow(ms: number): string {
  if (ms < 60_000) return `${Math.round(ms / 1_000)}s`;
  return `${(ms / 60_000).toFixed(ms % 60_000 === 0 ? 0 : 1)}m`;
}

function formatDelta(kb: number | null): string {
  if (kb === null || !Number.isFinite(kb)) return "—";
  if (kb === 0) return "0M";
  return `${kb > 0 ? "+" : "−"}${formatMemoryKb(Math.abs(kb))}`;
}

function formatRatio(ratio: number | null): string {
  if (ratio === null || !Number.isFinite(ratio)) return "—";
  const percent = Math.round(Math.abs(ratio) * 100);
  return `${ratio > 0 ? "+" : ratio < 0 ? "−" : ""}${percent}%`;
}

function rssBucketLine(label: string, bucket: MemorySnapshot["webContent"]): string {
  return `${label}: ${formatMemoryKb(bucket.totalRssKb)} RSS across ${bucket.count} process${bucket.count === 1 ? "" : "es"}; largest ${formatMemoryKb(bucket.largestRssKb)}`;
}

function footprintBucketLine(label: string, bucket: MemorySnapshot["webContentFootprint"]): string {
  return `${label}: ${formatMemoryKb(bucket.totalKb)} footprint across ${bucket.count} process${bucket.count === 1 ? "" : "es"}; largest ${formatMemoryKb(bucket.largestKb)}`;
}

function hasFootprint(snapshot: MemorySnapshot): boolean {
  return snapshot.footprintStatus === "available" && (snapshot.footprintTotalKb ?? 0) > 0;
}

function footprintStatusLine(snapshot: MemorySnapshot): string {
  if (hasFootprint(snapshot)) {
    return `Physical footprint total: ${formatMemoryKb(snapshot.footprintTotalKb)} (${formatAge(snapshot.footprintAgeMs)}, collection ${snapshot.footprintDurationMs ?? "—"} ms)`;
  }
  const reason = snapshot.footprintError ? ` — ${snapshot.footprintError}` : "";
  return `Physical footprint unavailable (${snapshot.footprintStatus || "unknown"}${reason}); primary value is RSS fallback.`;
}

function trendLines(trend: MemoryTrendResult): string[] {
  return [
    "Footprint trend signal",
    `Classification: ${trend.level}`,
    `Baseline: ${formatMemoryKb(trend.baselineKb)}`,
    `Delta: ${formatDelta(trend.deltaKb)} (${formatRatio(trend.deltaRatio)})`,
    `Evidence: ${trend.evidenceCount} fresh sample${trend.evidenceCount === 1 ? "" : "s"} over ${formatWindow(trend.windowMs)}`,
    `Bound: ${MEMORY_TREND_CONSTANTS.maxSamples} samples / ${formatWindow(MEMORY_TREND_CONSTANTS.historyWindowMs)}`,
    `Reason: ${trend.reason}`,
  ];
}

function tooltip(snapshot: MemorySnapshot, trend: MemoryTrendResult): string {
  const trendSection = hasFootprint(snapshot)
    ? trendLines(trend)
    : [
        "Footprint trend signal",
        "Unavailable for RSS fallback; RSS values are not added to footprint history.",
      ];

  return [
    "Physical footprint (macOS)",
    footprintStatusLine(snapshot),
    ...trendSection,
    `Pivan backend: ${formatMemoryKb(snapshot.appFootprintKb)} footprint (pid ${snapshot.appPid})`,
    footprintBucketLine("WebContent", snapshot.webContentFootprint),
    footprintBucketLine("WebKit GPU", snapshot.webKitGpuFootprint),
    footprintBucketLine("WebKit Networking", snapshot.webKitNetworkingFootprint),
    "",
    "RSS diagnostics",
    `Pivan backend: ${formatMemoryKb(snapshot.appRssKb)} RSS (pid ${snapshot.appPid})`,
    rssBucketLine("WebContent", snapshot.webContent),
    rssBucketLine("WebKit GPU", snapshot.webKitGpu),
    rssBucketLine("WebKit Networking", snapshot.webKitNetworking),
    `Badge-equivalent RSS fallback: backend + largest WebContent = ${formatMemoryKb(snapshot.totalRssKb)} RSS`,
    `Process-tree total: ${formatMemoryKb(snapshot.processTreeTotalRssKb)} RSS`,
    "",
    "Live child processes",
    rssBucketLine("Direct Pi children", snapshot.directPiChildren),
    `Defunct direct Pi children: ${snapshot.defunctDirectPiChildren}`,
    rssBucketLine("Other direct children", snapshot.otherDirectChildren),
  ].join("\n");
}

function accessibleLabel(snapshot: MemorySnapshot, trend: MemoryTrendResult): string {
  if (!hasFootprint(snapshot)) {
    return `Memory ${formatMemoryKb(snapshot.totalRssKb)}, RSS fallback. Physical footprint unavailable; trend signal disabled.`;
  }
  return `Memory ${formatMemoryKb(snapshot.footprintTotalKb)}, physical footprint trend ${trend.level}. ${trend.reason}`;
}

function indicatorState(
  snapshot: MemorySnapshot | null,
  trend: MemoryTrendResult,
  failed: boolean,
) {
  if (!snapshot) return failed ? "error" : "loading";
  if (!hasFootprint(snapshot)) return "fallback";
  return trend.level;
}

export function MemoryIndicator() {
  const [snapshot, setSnapshot] = useState<MemorySnapshot | null>(null);
  const [failed, setFailed] = useState(false);
  const trendStateRef = useRef<MemoryTrendState>(emptyMemoryTrendState());
  const [trend, setTrend] = useState<MemoryTrendResult>(() =>
    classifyMemoryTrend(emptyMemoryTrendState()),
  );

  useEffect(() => {
    let cancelled = false;
    let timer: number | null = null;

    const refresh = () => {
      void getMemorySnapshot()
        .then((next) => {
          if (cancelled) return;
          trendStateRef.current = recordMemoryObservation(trendStateRef.current, {
            metric: hasFootprint(next) ? "footprint" : "rss",
            valueKb: hasFootprint(next) ? next.footprintTotalKb : next.totalRssKb,
            observedAtMs: Date.now(),
            sourceAgeMs: hasFootprint(next) ? next.footprintAgeMs : null,
          });
          setTrend(classifyMemoryTrend(trendStateRef.current));
          setSnapshot(next);
          setFailed(false);
        })
        .catch(() => {
          if (!cancelled) setFailed(true);
        });
    };

    refresh();
    timer = window.setInterval(refresh, MEMORY_TREND_CONSTANTS.pollMs);
    return () => {
      cancelled = true;
      if (timer !== null) window.clearInterval(timer);
    };
  }, []);

  const state = indicatorState(snapshot, trend, failed);
  const title = snapshot
    ? tooltip(snapshot, trend)
    : failed
      ? "Memory snapshot unavailable"
      : "Loading memory snapshot…";
  const label = snapshot
    ? accessibleLabel(snapshot, trend)
    : failed
      ? "Memory snapshot unavailable"
      : "Loading memory snapshot";
  const value = snapshot
    ? formatMemoryKb(hasFootprint(snapshot) ? snapshot.footprintTotalKb : snapshot.totalRssKb)
    : "—";

  return (
    <span
      className={`memory-indicator memory-indicator--${state}`}
      data-memory-state={state}
      title={title}
      aria-label={label}
      aria-live="polite"
    >
      {value}
    </span>
  );
}
