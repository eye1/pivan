import {
  formatMeasurementAge,
  type MemoryDisplayState,
} from "../../../shared/diagnostics/memoryDisplay";
import { MEMORY_TREND_CONSTANTS, formatMemoryKb } from "../../../shared/diagnostics/memoryTrend";
import type { PiMemoryUnavailableReason } from "../../../shared/diagnostics";

const PI_UNAVAILABLE_COPY: Record<PiMemoryUnavailableReason, string> = {
  "process-limit": "too many processes",
  "process-table": "process list unreadable",
  "app-identity": "app identity not verified",
  overflow: "value too large",
};

function formatPart(kb: number | undefined) {
  return kb === 0 ? "0M" : formatMemoryKb(kb);
}

export function projectMemoryIndicator(memory: MemoryDisplayState, now: number) {
  const display = memory.lastGood?.display;
  const ageMs = memory.lastGood ? Math.max(0, now - memory.lastGood.measuredAtMs) : 0;
  const stale = Boolean(
    display &&
    (memory.failure ||
      memory.pending ||
      ageMs > MEMORY_TREND_CONSTANTS.pollMs + MEMORY_TREND_CONSTANTS.footprintCacheMs),
  );
  const loading = !memory.settled && !display;
  const state = display ? (stale ? "stale" : "neutral") : loading ? "loading" : "unknown";
  const backend = formatPart(display?.backendKb);
  const frontend = formatPart(display?.frontendKb);
  const age = formatMeasurementAge(ageMs);
  const metricText = display
    ? stale
      ? `Stale physical footprint — measured ${age} ago; ${memory.failure ?? (memory.pending ? "collection pending" : "awaiting a fresh sample")}.`
      : `Physical footprint — measured ${age} ago.`
    : loading
      ? "Loading memory snapshot"
      : `Memory unknown; ${memory.failure ?? "verified footprint unavailable"}.`;
  const pi = memory.piMemory?.status === "available" ? memory.piMemory : null;
  const piReason = memory.piMemory?.status === "unavailable" ? memory.piMemory.reason : null;
  const piAge = pi ? Math.max(0, now - pi.measuredAtMs) : 0;
  const piStale = piAge > MEMORY_TREND_CONSTANTS.pollMs;
  const piValue = pi
    ? `${formatPart(pi.totalKb)}${memory.pending ? "; collection pending" : piStale ? "; stale" : ""}`
    : memory.settled
      ? "unavailable"
      : "loading";
  const piQualification = [
    piReason ? PI_UNAVAILABLE_COPY[piReason] : null,
    pi?.scope === "pi-only" ? "not included in total; tools excluded" : "not included in total",
    pi && pi.skippedCount > 0 ? `${pi.skippedCount} skipped` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const piText = `CLI processes ${piValue} · ${piQualification}`;
  const copyText = `${metricText}\nBackend ${backend}\nFrontend ${frontend}\n${piText}`;
  const value = display ? formatMemoryKb(display.totalKb) : loading ? "—" : "?";

  return {
    state,
    value,
    age,
    metricText,
    backend,
    frontend,
    piValue,
    piQualification,
    copyText,
    accessibleName: `Memory ${value}. ${copyText}`,
    samples: stale ? [] : memory.trend.samples,
  };
}
