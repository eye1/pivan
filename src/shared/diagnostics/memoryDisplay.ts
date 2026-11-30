import type {
  MemoryHistory,
  MemorySnapshot,
  PiMemoryObservation,
  PiMemoryUnavailableReason,
} from "../diagnostics";
import {
  MEMORY_TREND_CONSTANTS,
  emptyMemoryTrendState,
  recordMemoryObservation,
  pruneMemoryHistory,
  validMemoryComponents,
  type MemoryTrendState,
} from "./memoryTrend";

interface MemoryDisplay {
  metric: "footprint";
  backendKb: number;
  frontendKb: number;
  totalKb: number;
}

/** A total is valid only for a complete, verified backend + WebContent cohort. */
export function selectMemoryDisplay(snapshot: MemorySnapshot): MemoryDisplay | null {
  const backendKb = snapshot.appFootprintKb;
  const frontendKb = snapshot.webContentFootprint.totalKb;
  if (
    snapshot.attributionStatus !== "verified" ||
    !snapshot.appIdentity ||
    (snapshot.primaryFootprintStatus ?? snapshot.footprintStatus) !== "available" ||
    snapshot.webContentFootprint.count !== snapshot.webContentCount ||
    !Number.isSafeInteger(snapshot.webContentCount) ||
    snapshot.webContentCount < 0 ||
    backendKb == null ||
    !Number.isSafeInteger(backendKb) ||
    backendKb < 0 ||
    frontendKb == null ||
    !Number.isSafeInteger(frontendKb) ||
    frontendKb < 0
  )
    return null;
  const totalKb = backendKb + frontendKb;
  return Number.isSafeInteger(totalKb) && totalKb > 0
    ? { metric: "footprint", backendKb, frontendKb, totalKb }
    : null;
}

type PiMemoryDisplay =
  | {
      status: "available";
      scope: PiMemoryObservation["scope"];
      totalKb: number;
      skippedCount: number;
      measuredAtMs: number;
    }
  | { status: "unavailable"; reason: PiMemoryUnavailableReason };

function selectPiMemory(
  snapshot: MemorySnapshot | null,
  previous: PiMemoryDisplay | null,
  now: number,
): PiMemoryDisplay | null {
  const pi = snapshot?.piMemory;
  if (!pi || !["pi-and-tools", "pi-only"].includes(pi.scope)) return null;
  if (pi.status === "unavailable") {
    switch (pi.reason) {
      case "process-limit":
      case "process-table":
      case "app-identity":
      case "overflow":
        return { status: "unavailable", reason: pi.reason };
      default:
        return null;
    }
  }
  const skippedCount = pi.skippedCount === undefined ? 0 : pi.skippedCount;
  if (
    !snapshot?.appIdentity ||
    pi.appIdentity !== snapshot.appIdentity ||
    pi.status !== "available" ||
    pi.totalKb == null ||
    !Number.isSafeInteger(pi.totalKb) ||
    pi.totalKb < 0 ||
    !Number.isSafeInteger(pi.processCount) ||
    pi.processCount < 0 ||
    pi.processCount > 128 ||
    (pi.processCount === 0 && pi.totalKb !== 0) ||
    !Number.isSafeInteger(skippedCount) ||
    skippedCount < 0 ||
    skippedCount > 256 ||
    pi.measuredAtMs == null ||
    !Number.isSafeInteger(pi.measuredAtMs) ||
    pi.measuredAtMs < 0 ||
    pi.measuredAtMs > now + 1500 ||
    (previous?.status === "available" && pi.measuredAtMs < previous.measuredAtMs)
  )
    return null;
  return {
    status: "available",
    scope: pi.scope,
    totalKb: pi.totalKb,
    skippedCount,
    measuredAtMs: pi.measuredAtMs,
  };
}

export interface MemoryDisplayState {
  appIdentity: string | null;
  piMemory: PiMemoryDisplay | null;
  lastGood: { display: MemoryDisplay; measuredAtMs: number; sampleId: string } | null;
  failure: string | null;
  settled: boolean;
  pending: boolean;
  trend: MemoryTrendState;
  historyRevision: number;
  reloads: MemoryHistory["reloads"];
}
export function emptyMemoryDisplayState(): MemoryDisplayState {
  return {
    appIdentity: null,
    piMemory: null,
    lastGood: null,
    failure: null,
    settled: false,
    pending: true,
    trend: emptyMemoryTrendState(),
    historyRevision: -1,
    reloads: [],
  };
}

export function pruneMemoryDisplay(state: MemoryDisplayState, now: number): MemoryDisplayState {
  const trend = pruneMemoryHistory(state.trend, now);
  const reloads = state.reloads.filter(
    ({ atMs }) => atMs >= now - MEMORY_TREND_CONSTANTS.historyWindowMs && atMs <= now,
  );
  return trend === state.trend && reloads.length === state.reloads.length
    ? state
    : { ...state, trend, reloads };
}

/** Native cut arrives with the existing single-flight poll: no separate hydration race.
 * Retained numbers only seed chart geometry, never last-good values or sample publication.
 */
function hydrateHistory(
  state: MemoryDisplayState,
  snapshot: MemorySnapshot | null,
  now: number,
): MemoryDisplayState {
  const history = snapshot?.history;
  const safeTime = (time: number) => Number.isSafeInteger(time) && time >= 0;
  if (
    !history ||
    !history.appIdentity ||
    history.appIdentity !== state.appIdentity ||
    history.appIdentity !== snapshot?.appIdentity ||
    !Number.isSafeInteger(history.revision) ||
    history.revision < 0 ||
    history.revision < state.historyRevision ||
    !Array.isArray(history.samples) ||
    history.samples.length > MEMORY_TREND_CONSTANTS.maxSamples ||
    !Array.isArray(history.reloads) ||
    history.reloads.length > 2048 ||
    history.samples.some(
      (point, index, points) =>
        !point ||
        typeof point.sampleId !== "string" ||
        !point.sampleId ||
        point.sampleId.length > 128 ||
        !Number.isSafeInteger(point.valueKb) ||
        point.valueKb <= 0 ||
        !validMemoryComponents(point.valueKb, point.backendKb, point.frontendKb) ||
        !safeTime(point.collectedAtMs) ||
        (index > 0 &&
          (point.collectedAtMs <= points[index - 1].collectedAtMs + 1500 ||
            point.sampleId === points[index - 1].sampleId)),
    ) ||
    history.reloads.some(
      (event, index, events) =>
        !event ||
        !safeTime(event.atMs) ||
        !Number.isSafeInteger(event.sequence) ||
        event.sequence <= 0 ||
        (index > 0 && event.sequence <= events[index - 1].sequence),
    )
  )
    return state;
  return pruneMemoryDisplay(
    {
      ...state,
      historyRevision: history.revision,
      trend: {
        metric: "footprint",
        samples: history.samples.map(({ valueKb, backendKb, frontendKb, collectedAtMs }) => ({
          valueKb,
          collectedAtMs,
          ...(backendKb !== undefined ? { backendKb, frontendKb } : {}),
        })),
      },
      reloads: history.reloads,
    },
    now,
  );
}

export function acceptMemoryAttempt(
  previous: MemoryDisplayState,
  snapshot: MemorySnapshot | null,
  now: number,
): MemoryDisplayState {
  const base =
    snapshot?.appIdentity && snapshot.appIdentity !== previous.appIdentity
      ? { ...emptyMemoryDisplayState(), appIdentity: snapshot.appIdentity }
      : pruneMemoryDisplay(previous, now);
  // Secondary admission is independent of primary cache replay, freshness and failure.
  const state = {
    ...hydrateHistory(base, snapshot, now),
    piMemory: selectPiMemory(snapshot, base.piMemory, now),
  };
  const display = snapshot ? selectMemoryDisplay(snapshot) : null;
  const measuredAtMs = snapshot?.measuredAtMs;
  if (
    !display ||
    !snapshot?.sampleId ||
    measuredAtMs == null ||
    !Number.isFinite(measuredAtMs) ||
    measuredAtMs < 0 ||
    measuredAtMs > now + 1500
  ) {
    return {
      ...state,
      settled: true,
      pending: false,
      failure:
        snapshot?.primaryFootprintError ??
        snapshot?.footprintError ??
        "Verified physical footprint unavailable",
    };
  }
  // Replayed or out-of-order cached successes do not change provenance/history.
  if (
    state.lastGood &&
    (snapshot.sampleId === state.lastGood.sampleId || measuredAtMs <= state.lastGood.measuredAtMs)
  ) {
    return { ...state, settled: true, pending: false, failure: null };
  }
  return {
    ...state,
    settled: true,
    pending: false,
    failure: null,
    lastGood: { display, measuredAtMs, sampleId: snapshot.sampleId },
    trend: recordMemoryObservation(state.trend, {
      metric: "footprint",
      valueKb: display.totalKb,
      backendKb: display.backendKb,
      frontendKb: display.frontendKb,
      observedAtMs: now,
      sourceAgeMs: Math.max(0, now - measuredAtMs),
    }),
  };
}

export function formatMeasurementAge(ageMs: number): string {
  const seconds = Math.max(0, Math.floor(ageMs / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  return minutes < 60
    ? `${minutes}m ${seconds % 60}s`
    : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}
