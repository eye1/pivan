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
  localStorage.removeItem("pivan.ui-blocking-profiler");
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
      path: {
        category: "absolute",
        basename: "file.ts",
        extension: "ts",
      },
    });
  });

  it("keeps a capped chronological recent-event buffer without recording tiny timing noise", () => {
    setUiResponsivenessProfilerEnabled(true, { reset: true });

    recordUiProfilerTiming({
      sourceKind: "redux-action",
      sourceLabel: "too-small",
      durationMs: 1,
      now: 100,
    });
    for (let index = 0; index < 155; index += 1) {
      recordUiProfilerTiming({
        sourceKind: "redux-action",
        sourceLabel: `action-${index}`,
        durationMs: 8 + index,
        now: 1_000 + index,
      });
    }

    const summary = getUiResponsivenessProfilerSummary(200);
    expect(summary.recentEventLimit).toBe(150);
    expect(summary.recentEventMinDurationMs).toBe(8);
    expect(summary.recentEvents).toHaveLength(150);
    expect(summary.recentEvents[0]).toMatchObject({
      at: "1970-01-01T00:00:01.005Z",
      sourceLabel: "action-5",
      durationMs: 13,
    });
    expect(summary.recentEvents[summary.recentEvents.length - 1]).toMatchObject({
      at: "1970-01-01T00:00:01.154Z",
      sourceLabel: "action-154",
      durationMs: 162,
    });
    expect(summary.recentEvents.some((event) => event.sourceLabel === "too-small")).toBe(false);
  });

  it("clears recent events on reset and stops collecting while disabled", () => {
    setUiResponsivenessProfilerEnabled(true, { reset: true });
    recordUiProfilerTiming({
      sourceKind: "pi-rpc",
      sourceLabel: "tool-result",
      durationMs: 12,
      now: 1_000,
    });
    expect(getUiResponsivenessProfilerSummary().recentEvents).toHaveLength(1);

    resetUiResponsivenessProfiler(2_000);
    expect(getUiResponsivenessProfilerSummary().recentEvents).toEqual([]);

    setUiResponsivenessProfilerEnabled(false);
    recordUiProfilerTiming({
      sourceKind: "pi-rpc",
      sourceLabel: "tool-result",
      durationMs: 24,
      now: 3_000,
    });
    expect(getUiResponsivenessProfilerSummary().recentEvents).toEqual([]);
  });

  it("redacts sensitive recent-event metadata and summarizes path arrays", () => {
    setUiResponsivenessProfilerEnabled(true, { reset: true });

    recordUiProfilerTiming({
      sourceKind: "file-watcher-dispatch",
      sourceLabel: "markPendingGitSyncPaths",
      durationMs: 25,
      metadata: {
        prompt: "write a secret prompt",
        contentBody: "raw transcript body",
        authToken: "token-value",
        password: "password-value",
        diffText: "diff --git secret",
        userInput: "operator input",
        paths: [
          "/Users/example/work/pivan-workspace/epics/E0005-pivan/T0847-task/checklist.md",
          "/Users/example/Library/Application Support/com.pivan.app/repositories/pivan/src/App.tsx",
        ],
      },
      now: 5_000,
    });

    const recent = getUiResponsivenessProfilerSummary().recentEvents[0];
    expect(recent?.metadata).toMatchObject({
      prompt: { length: 21 },
      contentBody: { length: 19 },
      authToken: { length: 11 },
      password: { length: 14 },
      diffText: { length: 17 },
      userInput: { length: 14 },
      paths: {
        itemCount: 2,
        pathCategoryCounts: expect.arrayContaining([
          { category: "pivan-task-artifact", count: 1 },
          { category: "pivan-source-repository", count: 1 },
        ]),
        basenameSamples: ["checklist.md", "App.tsx"],
      },
    });
    expect(JSON.stringify(recent)).not.toContain("secret prompt");
    expect(JSON.stringify(recent)).not.toContain("raw transcript body");
    expect(JSON.stringify(recent)).not.toContain("token-value");
    expect(JSON.stringify(recent)).not.toContain("operator input");
    expect(JSON.stringify(recent)).not.toContain("/Users/example/work");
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
    expect(summary.recentEvents[0]).toMatchObject({
      sourceKind: "main-thread-stall",
      sourceLabel: "after pi-rpc:toolcall-update",
      durationMs: 120,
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
