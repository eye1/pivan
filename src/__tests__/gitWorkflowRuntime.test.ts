import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createGitStatusRuntime,
  type GitClock,
  type StatusFacts,
} from "../features/git/application/statusRuntime";
import { createGitSyncRuntime, type SyncFacts } from "../features/git/application/syncRuntime";
import {
  createHarnessCleanupScheduler,
  createHarnessRefreshScheduler,
} from "../features/git/application/cleanupScheduling";
import type { GitSyncDiagnostic, MultiRepoGitStatus } from "../shared/git";

// Real runtime + real failure policy. Only native IO, time and outward fact
// publication are replaced. No React, Redux, service mock or module reset needed.
const clock: GitClock = {
  now: () => Date.now(),
  elapsed: () => Date.now(),
  schedule: (callback, delay) => {
    const timer = setTimeout(callback, delay);
    return () => clearTimeout(timer);
  },
};
const deferred = <T>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
};
function statusSetup() {
  let generation = 0;
  let inventory: MultiRepoGitStatus | null = null;
  const list = vi.fn<() => Promise<MultiRepoGitStatus>>().mockResolvedValue([]);
  const runtime = createGitStatusRuntime({ clock, trace: vi.fn(), list });
  const facts: StatusFacts = {
    generation: () => generation,
    inventoryLoading: vi.fn(),
    loading: vi.fn(),
    loaded: vi.fn((value) => {
      inventory = value;
    }),
    failed: vi.fn(),
    request: (request) => {
      void runtime.refresh(request, facts);
    },
  };
  return {
    runtime,
    facts,
    list,
    inventory: () => inventory,
    switchWorkspace: () => {
      generation += 1;
    },
  };
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(100_000);
});
afterEach(() => {
  vi.useRealTimers();
});

describe("Git status runtime", () => {
  it("coalesces a burst into one background rerun without extending caller completion", async () => {
    const s = statusSetup();
    const first = deferred<MultiRepoGitStatus>();
    s.list.mockReturnValueOnce(first.promise);
    const admitted = s.runtime.refresh(undefined, s.facts);
    await s.runtime.refresh({ background: true }, s.facts);
    await s.runtime.refresh(undefined, s.facts);
    expect(s.list).toHaveBeenCalledTimes(1);
    first.resolve([]);
    await admitted;
    expect(s.list).toHaveBeenCalledTimes(2);
    expect(s.facts.loading).toHaveBeenCalledTimes(1);
    expect(s.facts.loaded).toHaveBeenNthCalledWith(1, [], false);
    expect(s.facts.loaded).toHaveBeenNthCalledWith(2, [], true);
    expect(s.inventory()).toEqual([]);
  });
  it("manual refresh cancels the queued throttle, while bursts share its original deadline", async () => {
    const s = statusSetup();
    await s.runtime.refresh({ background: true, throttle: true }, s.facts);
    await s.runtime.refresh({ background: true, throttle: true }, s.facts);
    await vi.advanceTimersByTimeAsync(5_000);
    await s.runtime.refresh({ background: true, throttle: true }, s.facts);
    await vi.advanceTimersByTimeAsync(4_999);
    expect(s.list).toHaveBeenCalledTimes(1);
    await s.runtime.refresh(undefined, s.facts);
    await vi.advanceTimersByTimeAsync(1);
    expect(s.list).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });
  it("rejects stale workspace completion and reruns against current generation", async () => {
    const s = statusSetup();
    const first = deferred<MultiRepoGitStatus>();
    s.list.mockReturnValueOnce(first.promise);
    const request = s.runtime.refresh({ background: true }, s.facts);
    s.switchWorkspace();
    s.switchWorkspace();
    first.resolve([]);
    await request;
    expect(s.list).toHaveBeenCalledTimes(2);
    expect(s.facts.loaded).toHaveBeenCalledExactlyOnceWith([], true);
    expect(s.facts.failed).not.toHaveBeenCalled();
  });
  it("suppresses stale failures, and honors a coalesced request after a current failure", async () => {
    const s = statusSetup();
    const first = deferred<MultiRepoGitStatus>();
    s.list.mockReturnValueOnce(first.promise);
    const request = s.runtime.refresh(undefined, s.facts);
    await s.runtime.refresh({ background: true }, s.facts);
    first.reject("permission denied");
    await request;
    await Promise.resolve();
    expect(s.facts.failed).toHaveBeenCalledExactlyOnceWith("permission denied");
    expect(s.inventory()).toEqual([]);
    const stale = deferred<MultiRepoGitStatus>();
    s.list.mockReturnValueOnce(stale.promise);
    const pending = s.runtime.refresh({ background: true }, s.facts);
    s.switchWorkspace();
    stale.reject("old workspace failure");
    await pending;
    expect(s.facts.failed).toHaveBeenCalledTimes(1);
  });
  it("does not couple independent runtime instances", async () => {
    const a = statusSetup();
    const b = statusSetup();
    await a.runtime.refresh({ throttle: true }, a.facts);
    await b.runtime.refresh({ throttle: true }, b.facts);
    expect(a.inventory()).toEqual([]);
    expect(b.inventory()).toEqual([]);
    expect(b.facts.loading).toHaveBeenCalledTimes(1);
  });
});

function syncSetup() {
  const state = {
    lastAttemptAt: null as number | null,
    running: false,
    pendingPaths: ["/fixture/README.md"],
  };
  const diagnostics: GitSyncDiagnostic[] = [];
  const native = {
    enabled: () => true,
    clock,
    trace: vi.fn(),
    markAttempt: vi.fn(),
    turnDone: vi.fn<(paths: string[]) => Promise<string>>().mockResolvedValue("ok"),
    cleanup: vi.fn<() => Promise<string>>().mockResolvedValue("ok"),
    pull: vi.fn<() => Promise<string>>().mockResolvedValue("ok"),
  };
  const request = { workspaceRoot: "/fixture", enabled: true, revision: 0 };
  const facts: SyncFacts = {
    admission: () => request,
    snapshot: () => state,
    started: (at) => {
      state.running = true;
      state.lastAttemptAt = at;
    },
    succeeded: (paths) => {
      state.running = false;
      state.pendingPaths = state.pendingPaths.filter((p) => !paths.includes(p));
      diagnostics.length = 0;
    },
    failed: () => {
      state.running = false;
    },
    diagnostic: (value) => {
      diagnostics.push(value);
    },
    fallback: vi.fn(),
    refreshStatus: vi.fn(async () => {}),
    refreshWorkspace: vi.fn(async () => {}),
  };
  return { runtime: createGitSyncRuntime(native), native, facts, state, diagnostics };
}
describe("Git sync capabilities with real failure episodes", () => {
  it("retains failed paths, emits once per episode and resets after recovery", async () => {
    const s = syncSetup();
    s.native.turnDone.mockRejectedValue(
      new Error("Unable to create '/fixture/.git/index.lock': File exists"),
    );
    await s.runtime.flush("one", s.facts);
    expect(s.diagnostics).toEqual([]);
    await s.runtime.flush("one", s.facts);
    await s.runtime.flush("one", s.facts);
    expect(s.diagnostics).toHaveLength(1);
    expect(s.diagnostics[0]).toMatchObject({
      source: "pi-turn-done",
      severity: "info",
      retryable: true,
      updatedAt: 100_000,
    });
    expect(s.state.pendingPaths).toEqual(["/fixture/README.md"]);
    s.native.turnDone.mockResolvedValue("ok");
    await s.runtime.flush("one", s.facts);
    expect(s.state.pendingPaths).toEqual([]);
    expect(s.diagnostics).toEqual([]);
    expect(s.facts.refreshStatus).toHaveBeenCalledTimes(4);
  });
  it("does not admit a second sync while native IO is unresolved", async () => {
    const s = syncSetup();
    const io = deferred<string>();
    s.native.turnDone.mockReturnValue(io.promise);
    const request = s.runtime.flush("one", s.facts);
    await s.runtime.cleanup("scheduled-refresh", s.facts);
    expect(s.native.cleanup).not.toHaveBeenCalled();
    io.resolve("ok");
    await request;
    expect(s.state.running).toBe(false);
  });
  it("preserves cleanup-before-pull and first-warning precedence, tolerating workspace refresh failure", async () => {
    const s = syncSetup();
    const order: string[] = [];
    s.native.cleanup.mockImplementation(async () => {
      order.push("cleanup");
      return "⚠️ Cleanup warning";
    });
    s.native.pull.mockImplementation(async () => {
      order.push("pull");
      return "⚠️ Pull warning";
    });
    s.facts.refreshWorkspace = async () => {
      order.push("workspace");
      throw new Error("scan failed");
    };
    s.facts.refreshStatus = async () => {
      order.push("status");
    };
    await s.runtime.cleanup("scheduled-refresh", s.facts);
    expect(order).toEqual(["cleanup", "pull", "workspace", "status"]);
    expect(s.diagnostics[0]).toMatchObject({
      source: "harness-cleanup",
      message: "⚠️ Cleanup warning",
    });
    expect(s.state.pendingPaths).toEqual(["/fixture/README.md"]);
  });
});

describe("clock-driven cleanup scheduling", () => {
  it("keeps latest reason, cooldown boundary, bypass cancellation and teardown", async () => {
    const scheduler = createHarnessCleanupScheduler(clock, vi.fn());
    const run = vi.fn();
    scheduler.request(run, "first");
    scheduler.request(run, "queued");
    await vi.advanceTimersByTimeAsync(1000);
    scheduler.request(run, "latest");
    await vi.advanceTimersByTimeAsync(299_000);
    expect(run.mock.calls).toEqual([["first"], ["latest"]]);
    scheduler.request(run, "queued-again");
    scheduler.request(run, "manual", true);
    await vi.advanceTimersByTimeAsync(300_000);
    expect(run.mock.calls).toEqual([["first"], ["latest"], ["manual"]]);
    scheduler.schedule(run, "startup", 1000);
    scheduler.reset();
    await vi.advanceTimersByTimeAsync(1000);
    expect(run).toHaveBeenCalledTimes(3);
  });
  it("skips recent attempts, then resumes at an interval boundary and stops cleanly", async () => {
    const tick = vi.fn();
    const scheduler = createHarnessRefreshScheduler({
      now: clock.now,
      trace: vi.fn(),
      every: (cb, delay) => {
        const id = setInterval(cb, delay);
        return () => clearInterval(id);
      },
    });
    scheduler.start(true, () => ({ workspaceRoot: "/fixture", running: false }), tick);
    await vi.advanceTimersByTimeAsync(50_000);
    scheduler.markAttempt();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(tick).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(tick).toHaveBeenCalledExactlyOnceWith("/fixture", "scheduled-refresh");
    scheduler.stop();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(tick).toHaveBeenCalledTimes(1);
  });
});
