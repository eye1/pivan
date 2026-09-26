import type { MemorySnapshot } from "../diagnostics";
import {
  emptyMemoryTrendState,
  recordMemoryObservation,
  pruneMemoryHistory,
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
    !Number.isFinite(backendKb) ||
    backendKb < 0 ||
    frontendKb == null ||
    !Number.isFinite(frontendKb) ||
    frontendKb < 0
  )
    return null;
  const totalKb = backendKb + frontendKb;
  return Number.isFinite(totalKb) && totalKb > 0
    ? { metric: "footprint", backendKb, frontendKb, totalKb }
    : null;
}

export interface MemoryDisplayState {
  appIdentity: string | null;
  lastGood: { display: MemoryDisplay; measuredAtMs: number; sampleId: string } | null;
  failure: string | null;
  settled: boolean;
  pending: boolean;
  trend: MemoryTrendState;
}
export function emptyMemoryDisplayState(): MemoryDisplayState {
  return {
    appIdentity: null,
    lastGood: null,
    failure: null,
    settled: false,
    pending: true,
    trend: emptyMemoryTrendState(),
  };
}

export function acceptMemoryAttempt(
  previous: MemoryDisplayState,
  snapshot: MemorySnapshot | null,
  now: number,
): MemoryDisplayState {
  const state =
    snapshot?.appIdentity && snapshot.appIdentity !== previous.appIdentity
      ? { ...emptyMemoryDisplayState(), appIdentity: snapshot.appIdentity }
      : { ...previous, trend: pruneMemoryHistory(previous.trend, now) };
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
