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
import { CopyableStatusTooltip } from "./CopyableStatusTooltip";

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

function primaryFootprintStatus(snapshot: MemorySnapshot): string {
  return snapshot.primaryFootprintStatus ?? snapshot.footprintStatus;
}

function primaryFootprintError(snapshot: MemorySnapshot): string | null {
  return snapshot.primaryFootprintError ?? snapshot.footprintError;
}

function diagnosticFootprintStatus(snapshot: MemorySnapshot): string {
  return snapshot.diagnosticFootprintStatus ?? snapshot.footprintStatus;
}

function primaryFootprintKb(snapshot: MemorySnapshot): number | null {
  if (primaryFootprintStatus(snapshot) !== "available") return null;
  const appKb = snapshot.appFootprintKb ?? 0;
  const frontendKb = snapshot.webContentFootprint.totalKb;
  const totalKb = appKb + frontendKb;
  return totalKb > 0 ? totalKb : null;
}

function hasPrimaryFootprint(snapshot: MemorySnapshot): boolean {
  return primaryFootprintKb(snapshot) !== null;
}

function footprintStatusLine(snapshot: MemorySnapshot): string {
  const primaryKb = primaryFootprintKb(snapshot);
  if (primaryKb !== null) {
    return `Primary: ${formatMemoryKb(primaryKb)} backend + frontend physical footprint (backend ${formatMemoryKb(snapshot.appFootprintKb)} + frontend ${formatMemoryKb(snapshot.webContentFootprint.totalKb)}; ${formatAge(snapshot.footprintAgeMs)}, collection ${snapshot.primaryFootprintDurationMs ?? snapshot.footprintDurationMs ?? "—"} ms).`;
  }
  const reason = primaryFootprintError(snapshot) ? ` — ${primaryFootprintError(snapshot)}` : "";
  return `Primary physical footprint unavailable (${primaryFootprintStatus(snapshot) || "unknown"}${reason}); compact memory value is unknown and RSS diagnostics remain available below.`;
}

function diagnosticLine(snapshot: MemorySnapshot): string {
  const status = diagnosticFootprintStatus(snapshot);
  const error = snapshot.diagnosticFootprintError ? ` — ${snapshot.diagnosticFootprintError}` : "";
  const duration = snapshot.diagnosticFootprintDurationMs ?? "—";
  const helperStatus =
    status === "available"
      ? `helper footprint available (collection ${duration} ms)`
      : status === "not_applicable"
        ? "helper footprint not present"
        : `helper footprint partial/unavailable (${status || "unknown"}${error})`;
  return `Diagnostics: RSS fallback ${formatMemoryKb(snapshot.totalRssKb)} (backend + largest frontend); process-tree RSS ${formatMemoryKb(snapshot.processTreeTotalRssKb)}; ${helperStatus}; helper footprint GPU ${formatMemoryKb(snapshot.webKitGpuFootprint.totalKb)}, Networking ${formatMemoryKb(snapshot.webKitNetworkingFootprint.totalKb)}; live Pi children ${formatMemoryKb(snapshot.directPiChildren.totalRssKb)} RSS (${snapshot.directPiChildren.count} live, ${snapshot.defunctDirectPiChildren} defunct).`;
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
  const trendSection = hasPrimaryFootprint(snapshot)
    ? trendLines(trend)
    : [
        "Footprint trend signal",
        "Unavailable while physical footprint is unknown; RSS values are not added to footprint history.",
      ];

  return [
    "Backend + frontend physical footprint (macOS best effort)",
    footprintStatusLine(snapshot),
    "Excludes WebKit GPU/Networking helpers and spawned Pi sessions from the primary number.",
    ...trendSection,
    diagnosticLine(snapshot),
  ].join("\n");
}

function accessibleLabel(snapshot: MemorySnapshot, trend: MemoryTrendResult): string {
  const primaryKb = primaryFootprintKb(snapshot);
  if (primaryKb === null) {
    return "Memory unknown, physical footprint unavailable; RSS diagnostics available in tooltip; trend signal disabled.";
  }
  return `Memory ${formatMemoryKb(primaryKb)}, backend plus frontend physical footprint, trend ${trend.level}. Excludes WebKit helpers and Pi sessions. ${trend.reason}`;
}

function indicatorState(
  snapshot: MemorySnapshot | null,
  trend: MemoryTrendResult,
  failed: boolean,
) {
  if (!snapshot) return failed ? "unknown" : "loading";
  if (!hasPrimaryFootprint(snapshot)) return "unknown";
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
          const primaryKb = primaryFootprintKb(next);
          trendStateRef.current = recordMemoryObservation(trendStateRef.current, {
            metric: primaryKb !== null ? "footprint" : "rss",
            valueKb: primaryKb ?? next.totalRssKb,
            observedAtMs: Date.now(),
            sourceAgeMs: primaryKb !== null ? next.footprintAgeMs : null,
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
      ? "Memory unknown; snapshot unavailable"
      : "Loading memory snapshot";
  const compactPrimaryKb = snapshot ? primaryFootprintKb(snapshot) : null;
  const value = snapshot
    ? compactPrimaryKb === null
      ? "?"
      : formatMemoryKb(compactPrimaryKb)
    : failed
      ? "?"
      : "—";

  return (
    <CopyableStatusTooltip tooltip={title}>
      <span
        className={`memory-indicator memory-indicator--${state}`}
        data-memory-state={state}
        aria-label={label}
        aria-live="polite"
      >
        {value}
      </span>
    </CopyableStatusTooltip>
  );
}
