import { invoke } from "@tauri-apps/api/core";

const PERF_TRACE_STORAGE_KEY = "repohub-gui.perf-trace";
const MAIN_THREAD_STALL_INTERVAL_MS = 100;
const MAIN_THREAD_STALL_THRESHOLD_MS = 80;

let workspaceRoot: string | null = null;
let stallMonitorStarted = false;
let stallMonitorTimer: ReturnType<typeof setInterval> | null = null;

function isBrowserStorageAvailable(): boolean {
  return typeof globalThis.localStorage !== "undefined";
}

export function isPerformanceTraceEnabled(): boolean {
  if (!isBrowserStorageAvailable()) return false;
  const value = globalThis.localStorage.getItem(PERF_TRACE_STORAGE_KEY);
  return value === "on" || value === "force-on" || value === "1" || value === "true";
}

export function setPerformanceTraceWorkspaceRoot(root: string | null | undefined) {
  workspaceRoot = root ?? null;
}

function timestamp(): string {
  return new Date().toISOString();
}

export function tracePerformance(type: string, payload: Record<string, unknown> = {}) {
  if (!workspaceRoot || !isPerformanceTraceEnabled()) return;
  const line = JSON.stringify({
    ts: timestamp(),
    type: `perf/${type}`,
    payload,
  });
  void invoke("append_state_log_line", {
    workspaceRoot,
    line,
    force: true,
  }).catch(() => {
    // Diagnostics must never affect runtime behavior.
  });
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
      tracePerformance("mainThreadStall", {
        driftMs: Math.round(driftMs),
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
