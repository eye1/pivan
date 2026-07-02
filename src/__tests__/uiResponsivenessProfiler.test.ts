import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getUiResponsivenessProfilerSummary,
  profileUiEventHandler,
  recordUiMainThreadStall,
  recordUiProfilerContext,
  recordUiProfilerTiming,
  resetUiResponsivenessProfiler,
  setUiResponsivenessProfilerEnabled,
} from "../lib/uiResponsivenessProfiler";

afterEach(() => {
  setUiResponsivenessProfilerEnabled(false);
  resetUiResponsivenessProfiler(0);
  localStorage.removeItem("repohub-gui.ui-blocking-profiler");
});

describe("uiResponsivenessProfiler", () => {
  it("is quiet by default", () => {
    recordUiProfilerTiming({
      sourceKind: "redux-action",
      sourceLabel: "tabs/tabContentSaved",
      durationMs: 42,
    });

    expect(getUiResponsivenessProfilerSummary().totalEventCount).toBe(0);
    expect(getUiResponsivenessProfilerSummary().enabled).toBe(false);
  });

  it("aggregates ranked totals and frequency when enabled", () => {
    setUiResponsivenessProfilerEnabled(true, { reset: true });

    recordUiProfilerTiming({ sourceKind: "redux-action", sourceLabel: "a", durationMs: 10 });
    recordUiProfilerTiming({ sourceKind: "redux-action", sourceLabel: "a", durationMs: 30 });
    recordUiProfilerTiming({ sourceKind: "pi-rpc", sourceLabel: "text", durationMs: 5 });

    const summary = getUiResponsivenessProfilerSummary();
    expect(summary.enabled).toBe(true);
    expect(summary.totalEventCount).toBe(3);
    expect(summary.topByTotalDuration[0]).toMatchObject({
      sourceKind: "redux-action",
      sourceLabel: "a",
      count: 2,
      totalDurationMs: 40,
      maxDurationMs: 30,
    });
    expect(summary.topByFrequency[0]?.sourceLabel).toBe("a");
  });

  it("redacts sensitive metadata and bounds bucket growth", () => {
    setUiResponsivenessProfilerEnabled(true, { reset: true });

    for (let index = 0; index < 205; index += 1) {
      recordUiProfilerTiming({
        sourceKind: "file-watcher",
        sourceLabel: `event-${index}`,
        durationMs: 1,
        metadata: {
          promptText: "secret prompt body",
          path: "/Users/example/private/repo/file.ts",
        },
      });
    }

    const summary = getUiResponsivenessProfilerSummary(250);
    expect(summary.bucketCount).toBe(200);
    expect(summary.droppedBucketCount).toBe(5);
    expect(summary.topByFrequency[0]?.metadata).toMatchObject({
      promptText: { length: 18 },
      path: "~/private/repo/file.ts",
    });
  });

  it("attributes stalls to recent event context and keeps unattributed honest", () => {
    setUiResponsivenessProfilerEnabled(true, { reset: true });
    const nowSpy = vi.spyOn(performance, "now");
    nowSpy.mockReturnValue(1_000);
    recordUiProfilerContext("pi-rpc", "toolcall-update");
    nowSpy.mockReturnValue(1_100);
    recordUiMainThreadStall(120);
    nowSpy.mockReturnValue(3_000);
    recordUiMainThreadStall(90);
    nowSpy.mockRestore();

    const summary = getUiResponsivenessProfilerSummary(10);
    expect(summary.topByTotalDuration[0]).toMatchObject({
      sourceKind: "main-thread-stall",
      sourceLabel: "after pi-rpc:toolcall-update",
      totalDurationMs: 120,
    });
    expect(summary.topByFrequency.some((row) => row.sourceLabel === "unattributed")).toBe(true);
  });

  it("profiles handler duration without changing the return value", () => {
    setUiResponsivenessProfilerEnabled(true, { reset: true });

    const result = profileUiEventHandler("file-watcher", "file-changed", () => "ok");

    expect(result).toBe("ok");
    expect(getUiResponsivenessProfilerSummary().topByFrequency[0]).toMatchObject({
      sourceKind: "file-watcher",
      sourceLabel: "file-changed",
      count: 1,
    });
  });
});
