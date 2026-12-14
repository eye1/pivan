import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockInvoke, mockListen } = vi.hoisted(() => ({
  mockInvoke: vi.fn(),
  mockListen: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => mockInvoke(...args),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: (...args: unknown[]) => mockListen(...args),
}));

import {
  onCiMonitorSnapshot,
  recordLocalCiHistoryError,
  requestCiMonitorRun,
  startCiMonitorScheduler,
  stopCiMonitorScheduler,
} from "../services/ciMonitor";
import type { CiMonitorSnapshot } from "../shared/monitoring";

describe("ciMonitor service wrappers", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("startCiMonitorScheduler invokes start_ci_monitor_scheduler with the request payload", async () => {
    mockInvoke.mockResolvedValueOnce(undefined);

    const trackedPrTasks = [
      {
        taskPath: "/ws/epics/E0007/T0312-ci",
        prRef: "https://github.com/acme/repo/pull/7",
        repoPath: "/ws/repos/repohub-gui",
      },
    ];

    await startCiMonitorScheduler({
      workspaceRoot: "/ws",
      trackedPrTasks,
      intervalMs: 60_000,
    });

    expect(mockInvoke).toHaveBeenCalledWith("start_ci_monitor_scheduler", {
      request: {
        workspaceRoot: "/ws",
        trackedPrTasks,
        intervalMs: 60_000,
      },
    });
  });

  it("startCiMonitorScheduler forwards an undefined intervalMs when omitted", async () => {
    mockInvoke.mockResolvedValueOnce(undefined);

    await startCiMonitorScheduler({
      workspaceRoot: "/ws",
      trackedPrTasks: [],
    });

    expect(mockInvoke).toHaveBeenCalledWith("start_ci_monitor_scheduler", {
      request: { workspaceRoot: "/ws", trackedPrTasks: [], intervalMs: undefined },
    });
  });

  it("requestCiMonitorRun invokes request_ci_monitor_run with no payload", async () => {
    mockInvoke.mockResolvedValueOnce(undefined);

    await requestCiMonitorRun();

    expect(mockInvoke).toHaveBeenCalledWith("request_ci_monitor_run");
  });

  it("records bounded local orchestration errors through the dedicated command", async () => {
    mockInvoke.mockResolvedValueOnce(undefined);
    const request = {
      workspaceRoot: "/ws",
      monitorStage: "scheduler-request" as const,
      summary: "Local harness check scheduler request failed",
      error: "scheduler is not running",
    };

    await recordLocalCiHistoryError(request);

    expect(mockInvoke).toHaveBeenCalledWith("record_local_ci_history_error", { request });
  });

  it("stopCiMonitorScheduler invokes stop_ci_monitor_scheduler with no payload", async () => {
    mockInvoke.mockResolvedValueOnce(undefined);

    await stopCiMonitorScheduler();

    expect(mockInvoke).toHaveBeenCalledWith("stop_ci_monitor_scheduler");
  });

  it("onCiMonitorSnapshot subscribes to ci-monitor:snapshot and forwards event payloads", async () => {
    const unlisten = vi.fn();
    let captured: ((event: { payload: CiMonitorSnapshot }) => void) | null = null;
    mockListen.mockImplementationOnce(
      (_event: string, callback: (event: { payload: CiMonitorSnapshot }) => void) => {
        captured = callback;
        return Promise.resolve(unlisten);
      },
    );

    const callback = vi.fn();
    const result = await onCiMonitorSnapshot(callback);

    expect(result).toBe(unlisten);
    expect(mockListen).toHaveBeenCalledWith("ci-monitor:snapshot", expect.any(Function));

    const snapshot: CiMonitorSnapshot = {
      workspaceRoot: "/ws",
      checkedAt: "2026-06-19T00:00:00Z",
      prRecords: [],
      workspaceHealth: {
        source: "harness-control",
        repository: "acme/pivan-workspace",
        branch: "main",
        state: "passed",
        summary: "ok",
        checkedAt: "2026-06-19T00:00:00Z",
        runId: 1,
        runName: "CI",
        runUrl: "https://example.test/run/1",
        headSha: "abc",
        failingChecks: [],
        pendingChecks: [],
        error: null,
      },
    };
    captured!({ payload: snapshot });

    expect(callback).toHaveBeenCalledWith(snapshot);
    expect(callback).toHaveBeenCalledTimes(1);
  });
});
