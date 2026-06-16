import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const invokeMock = vi.hoisted(() => vi.fn(() => Promise.resolve(undefined)));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: invokeMock,
}));

async function importTraceModule() {
  vi.resetModules();
  return import("../lib/performanceTrace");
}

describe("performanceTrace", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    invokeMock.mockResolvedValue(undefined);
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-16T08:00:00.000Z"));
    localStorage.clear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("does not trace when browser storage is unavailable", async () => {
    vi.stubGlobal("localStorage", undefined);
    const { setPerformanceTraceWorkspaceRoot, tracePerformance } = await importTraceModule();

    setPerformanceTraceWorkspaceRoot("/ws");
    tracePerformance("render", { count: 1 });

    expect(invokeMock).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it.each(["on", "force-on", "1", "true"])(
    "traces enabled localStorage value %s to append_state_log_line",
    async (value) => {
      const { setPerformanceTraceWorkspaceRoot, tracePerformance } = await importTraceModule();
      localStorage.setItem("repohub-gui.perf-trace", value);

      setPerformanceTraceWorkspaceRoot("/workspace");
      tracePerformance("render", { phase: "paint" });

      expect(invokeMock).toHaveBeenCalledWith("append_state_log_line", {
        workspaceRoot: "/workspace",
        line: JSON.stringify({
          ts: "2026-06-16T08:00:00.000Z",
          type: "perf/render",
          payload: { phase: "paint" },
        }),
        force: true,
      });
    },
  );

  it("gates tracing on a configured workspace root and swallows invoke failures", async () => {
    const { setPerformanceTraceWorkspaceRoot, tracePerformance } = await importTraceModule();
    localStorage.setItem("repohub-gui.perf-trace", "on");
    invokeMock.mockRejectedValueOnce(new Error("state log unavailable"));

    setPerformanceTraceWorkspaceRoot(null);
    tracePerformance("withoutRoot");
    expect(invokeMock).not.toHaveBeenCalled();

    setPerformanceTraceWorkspaceRoot("/workspace");
    expect(() => tracePerformance("withRoot")).not.toThrow();
    await Promise.resolve();

    expect(invokeMock).toHaveBeenCalledTimes(1);
  });

  it("keeps the stall monitor disabled when tracing is disabled", async () => {
    const { startMainThreadStallMonitor } = await importTraceModule();

    const cleanup = startMainThreadStallMonitor();
    vi.advanceTimersByTime(500);
    cleanup();

    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("ignores duplicate stall-monitor starts until cleanup", async () => {
    localStorage.setItem("repohub-gui.perf-trace", "on");
    const perfNow = vi.spyOn(performance, "now");
    let now = 0;
    perfNow.mockImplementation(() => now);
    const { setPerformanceTraceWorkspaceRoot, startMainThreadStallMonitor } =
      await importTraceModule();

    setPerformanceTraceWorkspaceRoot("/workspace");
    const cleanup = startMainThreadStallMonitor();
    const duplicateCleanup = startMainThreadStallMonitor();
    now = 205;
    vi.advanceTimersByTime(100);
    duplicateCleanup();
    cleanup();

    expect(invokeMock).toHaveBeenCalledTimes(1);
  });

  it("records rounded stall drift payloads and stops after cleanup", async () => {
    localStorage.setItem("repohub-gui.perf-trace", "on");
    const perfNow = vi.spyOn(performance, "now");
    let now = 0;
    perfNow.mockImplementation(() => now);
    const { setPerformanceTraceWorkspaceRoot, startMainThreadStallMonitor } =
      await importTraceModule();

    setPerformanceTraceWorkspaceRoot("/workspace");
    const cleanup = startMainThreadStallMonitor();
    now = 180.6;
    vi.advanceTimersByTime(100);
    cleanup();
    now = 400;
    vi.advanceTimersByTime(500);

    expect(invokeMock).toHaveBeenCalledTimes(1);
    const [, args] = invokeMock.mock.calls[0] as unknown as [string, { line: string }];
    expect(JSON.parse(args.line)).toMatchObject({
      type: "perf/mainThreadStall",
      payload: {
        driftMs: 81,
        intervalMs: 100,
        thresholdMs: 80,
      },
    });
  });
});
