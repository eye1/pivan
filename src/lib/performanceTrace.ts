import { appendStateLogLine } from "../services/stateLog";
import { recordUiMainThreadStall, recordUiProfilerTiming } from "./uiResponsivenessProfiler";
import { getPivanStorageItem } from "./pivanStorage";

const PERF_TRACE_STORAGE_KEY = "perf-trace";
const MAIN_THREAD_STALL_INTERVAL_MS = 100;
const MAIN_THREAD_STALL_THRESHOLD_MS = 80;

let workspaceRoot: string | null = null;
let stallMonitorStarted = false;
let stallMonitorTimer: ReturnType<typeof setInterval> | null = null;

function isBrowserStorageAvailable(): boolean {
  return typeof globalThis.localStorage !== "undefined";
}

function isPerformanceTraceEnabled(): boolean {
  if (!isBrowserStorageAvailable()) return false;
  const value = getPivanStorageItem(PERF_TRACE_STORAGE_KEY);
  return value === "on" || value === "force-on" || value === "1" || value === "true";
}

export function setPerformanceTraceWorkspaceRoot(root: string | null | undefined) {
  workspaceRoot = root ?? null;
}

function timestamp(): string {
  return new Date().toISOString();
}

const dropUnwrittenPerformanceSample = () => undefined;

export function tracePerformance(type: string, payload: Record<string, unknown> = {}) {
  const duration = payload.durationMs ?? payload.reducerDurationMs ?? payload.driftMs;
  if (typeof duration === "number") {
    recordUiProfilerTiming({
      sourceKind: "perf-trace",
      sourceLabel: type,
      durationMs: duration,
      metadata: payload,
    });
  }
  if (!workspaceRoot || !isPerformanceTraceEnabled()) return;
  const line = JSON.stringify({
    ts: timestamp(),
    type: `perf/${type}`,
    payload,
  });
  void appendStateLogLine({
    workspaceRoot,
    line,
    force: true,
  }).catch(dropUnwrittenPerformanceSample);
}

export function startMainThreadStallMonitor(): () => void {
  if (!isPerformanceTraceEnabled()) {
    return () => {};
  }
  if (stallMonitorStarted) {
    return () => {};
  }
  stallMonitorStarted = true;

  let expected = performance.now() + MAIN_THREAD_STALL_INTERVAL_MS;
  stallMonitorTimer = setInterval(() => {
    const now = performance.now();
    const driftMs = now - expected;
    if (driftMs >= MAIN_THREAD_STALL_THRESHOLD_MS) {
      const roundedDriftMs = Math.round(driftMs);
      recordUiMainThreadStall(roundedDriftMs, MAIN_THREAD_STALL_INTERVAL_MS);
      tracePerformance("mainThreadStall", {
        driftMs: roundedDriftMs,
        intervalMs: MAIN_THREAD_STALL_INTERVAL_MS,
        thresholdMs: MAIN_THREAD_STALL_THRESHOLD_MS,
      });
    }
    expected = now + MAIN_THREAD_STALL_INTERVAL_MS;
  }, MAIN_THREAD_STALL_INTERVAL_MS);

  return () => {
    if (stallMonitorTimer !== null) {
      clearInterval(stallMonitorTimer);
      stallMonitorTimer = null;
    }
    stallMonitorStarted = false;
  };
}
