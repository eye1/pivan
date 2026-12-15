import { describe, expect, it, vi } from "vitest";
import {
  createSessionEventMemory,
  createSessionEventWorkflow,
} from "../features/session-events/application";
import {
  deferred,
  openSessionWorkflow,
  sessionEventKeys,
  sessionWorkflowFixture,
  settleWorkflowEffects,
} from "./factories/sessionEventAdapterHarness";

describe("receipt and subscription lifecycle", () => {
  it("waits for every listener and attachment before receipt effects, with retained baseline exclusions", async () => {
    const f = sessionWorkflowFixture(
      { reconcileReceipts: vi.fn(async () => ({ capable: true, outstanding: false })) },
      24,
    );
    const seed = {
      running: true,
      compacting: false,
      questionPending: true,
      executingTools: [],
      receiptFence: { publications: ["old-publication"], ready: ["old-handoff"] },
      release: vi.fn(),
    };
    const hydration = deferred<typeof seed>();
    const recover = vi.fn(() => hydration.promise);
    const workflow = createSessionEventWorkflow(
      f.context,
      f.source,
      createSessionEventMemory(),
      f.ready,
      f.errors,
      recover,
    );
    for (let index = 0; index < sessionEventKeys.length + 2; index += 1)
      await settleWorkflowEffects();
    expect(Object.keys(f.handlers)).toHaveLength(sessionEventKeys.length);
    expect(recover).toHaveBeenCalledOnce();
    await f.clock.advance(1_000);
    expect(f.effects.reconcileReceipts).not.toHaveBeenCalled();
    hydration.resolve(seed);
    await workflow.ready;
    expect(seed.release).toHaveBeenCalledOnce();
    expect(f.effects.startGitSync).not.toHaveBeenCalled();
    expect(f.effects.flushGitSync).not.toHaveBeenCalled();
    await f.clock.advance(1_000);
    expect(f.effects.reconcileReceipts).toHaveBeenCalledWith(24, "s1", ["old-publication"]);
    expect(f.effects.reconcileReady).toHaveBeenCalledWith("s1", ["old-handoff"], false);
    workflow.dispose();
  });

  it("keeps receipt effects closed on failed recovery inspection even after a panel remount", async () => {
    const f = sessionWorkflowFixture(
      { reconcileReceipts: vi.fn(async () => ({ capable: true, outstanding: false })) },
      24,
    );
    const workflow = createSessionEventWorkflow(
      f.context,
      f.source,
      createSessionEventMemory(),
      f.ready,
      f.errors,
      undefined,
      { publications: [], ready: [], unavailable: true },
    );
    await workflow.ready;
    await f.clock.advance(2_000);
    expect(f.effects.reconcileReceipts).not.toHaveBeenCalled();
    expect(f.effects.reconcileReady).not.toHaveBeenCalled();
    workflow.dispose();
  });

  it("does not attach or run receipt effects after partial listener setup fails", async () => {
    const f = sessionWorkflowFixture(
      { reconcileReceipts: vi.fn(async () => ({ capable: true, outstanding: false })) },
      24,
    );
    const recover = vi.fn();
    const source = {
      ...f.source,
      handleQuestion: async () => {
        throw new Error("listener unavailable");
      },
    };
    const workflow = createSessionEventWorkflow(
      f.context,
      source,
      createSessionEventMemory(),
      f.ready,
      f.errors,
      recover,
    );
    await workflow.ready;
    expect(recover).not.toHaveBeenCalled();
    expect(f.errors).toHaveBeenCalledOnce();
    expect(Object.keys(f.handlers)).toHaveLength(0);
    await f.clock.advance(2_000);
    expect(f.effects.reconcileReceipts).not.toHaveBeenCalled();
    workflow.dispose();
  });

  it("measures three settled idle origins over a 60 second deterministic window", async () => {
    const fixtures = Array.from({ length: 3 }, () =>
      sessionWorkflowFixture(
        { reconcileReceipts: vi.fn(async () => ({ capable: true, outstanding: false })) },
        7,
      ),
    );
    const workflows = fixtures.map((f) => f.start());
    await Promise.all(workflows.map((workflow) => workflow.ready));
    for (const f of fixtures) await f.clock.advance(60_000);
    const calls = fixtures.map((f) => vi.mocked(f.effects.reconcileReceipts).mock.calls.length);
    expect(calls).toEqual([1, 1, 1]);
    workflows.forEach((workflow) => workflow.dispose());
  });

  it("bounds receipt backpressure and stops after 30 failures", async () => {
    const pending = deferred<{ capable: boolean; outstanding: boolean }>();
    const reconcileReceipts = vi
      .fn()
      .mockReturnValueOnce(pending.promise)
      .mockRejectedValue(new Error("offline"));
    const f = await openSessionWorkflow({ reconcileReceipts }, 7);
    await f.clock.advance(5_000);
    expect(reconcileReceipts).toHaveBeenCalledTimes(1);
    pending.reject(new Error("offline"));
    await settleWorkflowEffects();
    await f.clock.advance(60_000);
    expect(reconcileReceipts).toHaveBeenCalledTimes(30);
    expect(f.effects.receiptUnavailable).toHaveBeenCalledWith(7);
    expect(f.effects.reconcileReady).not.toHaveBeenCalled();
    f.workflow.dispose();
  });

  it("retains unsupported receipt behavior and readiness after supported receipt reconciliation", async () => {
    const reconcileReceipts = vi
      .fn()
      .mockResolvedValueOnce({ capable: true, outstanding: true })
      .mockResolvedValue({ capable: false, outstanding: false });
    const f = await openSessionWorkflow({ reconcileReceipts }, 7);
    await f.clock.advance(5_000);
    expect(reconcileReceipts).toHaveBeenCalledTimes(2);
    expect(f.effects.reconcileReady).toHaveBeenCalledTimes(1);
    f.workflow.dispose();
  });

  it("does not start readiness reconciliation after a disposed receipt request completes", async () => {
    const pending = deferred<{ capable: boolean; outstanding: boolean }>();
    const f = await openSessionWorkflow({ reconcileReceipts: () => pending.promise }, 7);
    f.workflow.dispose();
    pending.resolve({ capable: true, outstanding: false });
    await settleWorkflowEffects();
    expect(f.effects.reconcileReady).not.toHaveBeenCalled();
    expect(f.clock.jobs.size).toBe(0);
  });

  it("cleans a late listener registration and never announces readiness after disposal", async () => {
    const f = sessionWorkflowFixture();
    const pending = deferred<() => void>();
    const unlisten = vi.fn();
    f.source.handleResponse = () => pending.promise;
    const workflow = f.start();
    workflow.dispose();
    pending.resolve(unlisten);
    await workflow.ready;
    expect(unlisten).toHaveBeenCalledTimes(1);
    expect(f.ready).not.toHaveBeenCalled();
    expect(f.effects.refreshSnapshot).not.toHaveBeenCalled();
    expect(f.clock.jobs.size).toBe(0);
  });

  it("cannot let failed instrumentation change receipt results, timers or event delivery", async () => {
    const f = sessionWorkflowFixture(
      { reconcileReceipts: vi.fn(async () => ({ capable: true, outstanding: false })) },
      7,
    );
    const fail = () => {
      throw new Error("observation failure");
    };
    f.context.observations = {
      liveness: { start: fail, finish: fail, active: fail, dispose: fail },
    };
    const workflow = f.start();
    await workflow.ready;
    await f.clock.advance(1000);
    expect(f.effects.reconcileReady).toHaveBeenCalledTimes(1);
    f.handlers.handleAgentStart!({ sessionId: "s1" });
    await f.clock.advance(30_000);
    expect(f.effects.probeState).toHaveBeenCalledTimes(1);
    workflow.dispose();
    expect(f.clock.jobs.size).toBe(0);
    expect(f.errors).not.toHaveBeenCalled();
  });

  it("coalesces notification bursts during a drain and rejects foreign/disposed hints", async () => {
    const pending = deferred<{ capable: boolean; outstanding: boolean }>();
    const reconcileReceipts = vi
      .fn()
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValue({ capable: true, outstanding: false });
    const f = await openSessionWorkflow({ reconcileReceipts }, 7);
    for (let i = 0; i < 1000; i++)
      f.handlers.handlePublicationAvailable!({ sessionId: "s1", available: true });
    expect(reconcileReceipts).toHaveBeenCalledTimes(1);
    pending.resolve({ capable: true, outstanding: false });
    await settleWorkflowEffects();
    await f.clock.advance(0);
    expect(reconcileReceipts).toHaveBeenCalledTimes(2);
    await f.clock.advance(60_000);
    expect(reconcileReceipts).toHaveBeenCalledTimes(2);
    f.handlers.handlePublicationAvailable!({ sessionId: "foreign", available: true });
    expect(reconcileReceipts).toHaveBeenCalledTimes(2);
    f.workflow.dispose();
    f.retained.handlePublicationAvailable!({ sessionId: "s1", available: true });
    expect(reconcileReceipts).toHaveBeenCalledTimes(2);
    expect(f.clock.jobs.size).toBe(0);
    expect(f.observations.snapshot().some((cell) => cell.jobId === "session-receipts")).toBe(false);
  });

  it("coalesces idle during a drain without losing permission to produce on the next pass", async () => {
    const pending = deferred<{ capable: boolean; outstanding: boolean }>();
    const reconcileReceipts = vi
      .fn()
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValue({ capable: true, outstanding: false });
    const f = await openSessionWorkflow({ reconcileReceipts }, 7);
    f.handlers.handleAgentStart!({ sessionId: "s1" });
    f.handlers.handleProgress!({ sessionId: "s1", eventType: "ui_prompt_start" });
    f.handlers.handleDone!({ sessionId: "s1" });
    f.handlers.handleStatus!({ sessionId: "s1", status: "idle" });
    expect(reconcileReceipts).toHaveBeenCalledOnce();
    pending.resolve({ capable: true, outstanding: false });
    await settleWorkflowEffects();
    await f.clock.advance(0);
    expect(reconcileReceipts).toHaveBeenCalledTimes(2);
    expect(f.effects.reconcileReady).toHaveBeenNthCalledWith(1, "s1", undefined, false);
    expect(f.effects.reconcileReady).toHaveBeenNthCalledWith(2, "s1", undefined, true);
    await f.clock.advance(5_000);
    expect(reconcileReceipts).toHaveBeenCalledTimes(2);
    f.workflow.dispose();
  });

  it("bounds outstanding recovery and rearms on idle or a new publication hint", async () => {
    const f = await openSessionWorkflow(
      { reconcileReceipts: vi.fn(async () => ({ capable: true, outstanding: true })) },
      7,
    );
    await f.clock.advance(120_000);
    expect(f.effects.reconcileReceipts).toHaveBeenCalledTimes(30);
    expect(f.effects.receiptUnavailable).toHaveBeenCalledTimes(1);
    f.handlers.handleDone!({ sessionId: "s1" });
    await f.clock.advance(60_000);
    expect(f.effects.reconcileReceipts).toHaveBeenCalledTimes(60);
    expect(f.effects.reconcileReady).toHaveBeenNthCalledWith(31, "s1", undefined, true);
    f.handlers.handlePublicationAvailable!({ sessionId: "s1", available: true });
    await settleWorkflowEffects();
    expect(f.effects.reconcileReceipts).toHaveBeenCalledTimes(61);
    expect(f.effects.reconcileReady).toHaveBeenLastCalledWith("s1", undefined, false);
    f.workflow.dispose();
  });

  it("reports subscription failure and releases earlier subscriptions", async () => {
    const f = sessionWorkflowFixture();
    f.source.handleText = async () => {
      throw new Error("registration");
    };
    const workflow = f.start();
    await workflow.ready;
    expect(f.errors).toHaveBeenCalledWith(new Error("registration"));
    expect(Object.keys(f.handlers)).toEqual([]);
    expect(f.effects.refreshSnapshot).not.toHaveBeenCalled();
    workflow.dispose();
  });
});
