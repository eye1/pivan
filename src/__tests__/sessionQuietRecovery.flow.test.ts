import { describe, expect, it, vi } from "vitest";
import { deriveAiActivityBrowser } from "../features/cockpit/domain/aiActivityBrowser";
import { buildActivityFeedRenderPlan } from "../features/session-interaction/domain/piRpcActivityFeedPlan";
import {
  deferred,
  inactiveState,
  openSessionWorkflow,
  replyToProbe,
  sessionWorkflowFixture,
  settleWorkflowEffects,
} from "./factories/sessionEventAdapterHarness";

describe("native connection recovery notices", () => {
  it("keeps one live status and the first error in Session; moves attempts to Debug", async () => {
    const { session, ...f } = await openSessionWorkflow();
    const failure = (errorMessage: string, timestamp: number, transientConnection = true) =>
      f.handlers.handleMessageEnd?.({
        sessionId: "s1",
        data: {
          role: "assistant",
          content: [],
          stopReason: "error",
          errorMessage,
          timestamp,
          transientConnection,
        },
      });
    const notice = (reason: string, message = "") =>
      f.handlers.handleProgress?.({
        sessionId: "s1",
        eventType: "connection_recovery",
        reason,
        message,
      });
    const visible = () => {
      const log = session().activityLog;
      const plan = buildActivityFeedRenderPlan(log);
      return log.flatMap((entry, index) =>
        entry.type === "status" && !plan.hiddenStatusIndexes.has(index) ? [entry.status] : [],
      );
    };
    f.handlers.handleStatus?.({ sessionId: "s1", status: "connected" });
    f.handlers.handleAgentStart?.({ sessionId: "s1" });
    failure("getaddrinfo ENOTFOUND", 1);
    f.handlers.handleProgress?.({
      sessionId: "s1",
      eventType: "auto_retry_start",
      transientConnection: true,
      message: "getaddrinfo ENOTFOUND",
      attempt: 1,
      maxAttempts: 3,
      delayMs: 2000,
    });
    failure("stream ended before message_stop", 2);
    f.handlers.handleProgress?.({
      sessionId: "s1",
      eventType: "auto_retry_failed",
      transientConnection: true,
      message: "stream ended before message_stop",
    });
    notice("waiting", "Connection lost · waiting for network");
    f.handlers.handleDone?.({ sessionId: "s1" });
    expect(session().connectionRecovery).toBe("waiting");
    expect(session().isRunning).toBe(false);
    expect(visible()).toEqual(["error: getaddrinfo ENOTFOUND"]);
    expect(
      deriveAiActivityBrowser(session().activityLog).items.map((item) =>
        item.kind === "message" ? item.body : null,
      ),
    ).toEqual(
      expect.arrayContaining([
        "getaddrinfo ENOTFOUND · attempt 1/3 · delay 2000ms",
        "error: stream ended before message_stop",
        "stream ended before message_stop",
      ]),
    );
    await f.clock.advance(130_000);
    expect(f.effects.probeState).not.toHaveBeenCalled();
    notice("resuming", "Resuming…");
    expect(session().connectionRecovery).toBe("resuming");
    expect(session().isRunning).toBe(false);
    f.handlers.handleAgentStart?.({ sessionId: "s1" });
    failure("invalid API key", 3, false);
    f.handlers.handleDone?.({ sessionId: "s1" });
    expect(session().connectionRecovery).toBeUndefined();
    expect(session().status).toBe("error");
    expect(visible()).toEqual(["error: getaddrinfo ENOTFOUND", "error: invalid API key"]);
    notice("fallback", "Could not resume automatically.");
    expect(visible()).toContain("Could not resume automatically.");
    f.workflow.dispose();
  });

  it("does not reset quiet-run correlation or grant automatic replay authority", async () => {
    const f = await openSessionWorkflow();
    f.handlers.handleAgentStart?.({ sessionId: "s1" });
    await f.clock.advance(21_000);
    f.handlers.handleProgress?.({
      sessionId: "s1",
      eventType: "connection_recovery",
      reason: "resuming",
      message: "Resuming…",
    });
    await f.clock.advance(9_000);
    expect(f.effects.probeState).toHaveBeenCalledOnce();
    expect(f.published.filter((entry) => entry.kind === "sessionDiagnostic")).toEqual([]);
    f.workflow.dispose();
  });
});

describe("quiet reconciliation", () => {
  it("recovers from a dropped reply via a correlated retry exactly once", async () => {
    const f = await openSessionWorkflow();
    f.handlers.handleAgentStart!({ sessionId: "s1" });
    await f.clock.advance(60_000);
    expect(f.effects.probeState).toHaveBeenCalledTimes(2);
    replyToProbe(f, "probe-1");
    replyToProbe(f, undefined);
    replyToProbe(f, "unrelated");
    expect(f.published.some((e) => e.kind === "turnIdle")).toBe(false);
    replyToProbe(f, "probe-2");
    replyToProbe(f, "probe-2");
    f.handlers.handleDone!({ sessionId: "s1" });
    expect(f.published.filter((e) => e.kind === "turnIdle")).toHaveLength(1);
    expect(f.effects.flushGitSync).toHaveBeenCalledTimes(1);
    await f.clock.advance(150);
    expect(f.effects.flushGitSync).toHaveBeenCalledTimes(2);
    await f.clock.advance(120_000);
    expect(f.effects.probeState).toHaveBeenCalledTimes(2);
    f.workflow.dispose();
    expect(f.clock.jobs.size).toBe(0);
  });

  it("exhausts unanswered checks once, ignores metadata chatter, and re-arms on real activity", async () => {
    const f = await openSessionWorkflow();
    f.handlers.handleAgentStart!({ sessionId: "s1" });
    for (let i = 0; i < 20; i++) {
      await f.clock.advance(10_000);
      replyToProbe(f, undefined);
      f.handlers.handleResponse!({ sessionId: "s1", command: "get_session_stats", data: {} });
      f.handlers.handleStatus!({ sessionId: "s1", status: "idle" });
      f.handlers.handleProgress!({ sessionId: "s1", eventType: "response_measurement" });
    }
    expect(f.effects.probeState).toHaveBeenCalledTimes(3);
    expect(f.published.filter((e) => e.kind === "sessionDiagnostic")).toEqual([
      {
        kind: "sessionDiagnostic",
        payload: { sessionId: "s1", message: expect.stringContaining("use Stop or Escape") },
      },
    ]);
    expect(f.published.some((e) => e.kind === "turnIdle")).toBe(false);
    replyToProbe(f, "probe-3");
    expect(f.published.some((e) => e.kind === "turnIdle")).toBe(false);
    f.handlers.handleText!({ sessionId: "s1", delta: "continuing" });
    await f.clock.advance(30_000);
    expect(f.effects.probeState).toHaveBeenCalledTimes(4);
    replyToProbe(f, "probe-4");
    expect(f.published.filter((e) => e.kind === "turnIdle")).toHaveLength(1);
    f.workflow.dispose();
  });

  it.each(["reject", "throw", "failed-response"])(
    "bounds %s failures without settling",
    async (failure) => {
      const probeState = vi.fn(() => {
        if (failure === "throw") throw new Error("send unavailable");
        return {
          requestId: "failed-probe",
          sent:
            failure === "reject"
              ? Promise.reject(new Error("send unavailable"))
              : Promise.resolve(),
        };
      });
      const f = await openSessionWorkflow({ probeState });
      f.handlers.handleAgentStart!({ sessionId: "s1" });
      for (let i = 0; i < 3; i++) {
        await f.clock.advance(i === 0 ? 30_000 : 15_000);
        if (failure === "failed-response")
          f.handlers.handleResponse!({
            sessionId: "s1",
            command: "get_state",
            responseId: "failed-probe",
            success: false,
            data: null,
            error: "unavailable",
          });
      }
      await f.clock.advance(120_000);
      expect(probeState).toHaveBeenCalledTimes(3);
      expect(
        f.published.filter(
          (e) =>
            e.kind === "sessionDiagnostic" && JSON.stringify(e.payload).includes("after 3 checks"),
        ),
      ).toHaveLength(1);
      expect(f.published.some((e) => e.kind === "turnIdle")).toBe(false);
      f.workflow.dispose();
    },
  );

  it("keeps long quiet active work running and retries incomplete evidence", async () => {
    const data = { ...inactiveState, isStreaming: true };
    const f = await openSessionWorkflow();
    f.handlers.handleAgentStart!({ sessionId: "s1" });
    for (let i = 1; i <= 5; i++) {
      await f.clock.advance(30_000);
      replyToProbe(f, `probe-${i}`, data);
    }
    expect(f.effects.probeState).toHaveBeenCalledTimes(5);
    expect(f.published.some((e) => e.kind === "turnIdle" || e.kind === "sessionDiagnostic")).toBe(
      false,
    );
    await f.clock.advance(30_000);
    replyToProbe(f, "probe-6", { isStreaming: false });
    expect(f.published.some((e) => e.kind === "turnIdle")).toBe(false);
    await f.clock.advance(15_000);
    replyToProbe(f, "probe-7");
    expect(f.published.filter((e) => e.kind === "turnIdle")).toHaveLength(1);
    f.workflow.dispose();
  });

  it.each(["question", "tool", "compaction"])(
    "does not settle an outstanding %s from a contradictory idle snapshot",
    async (boundary) => {
      const f = await openSessionWorkflow();
      f.handlers.handleAgentStart!({ sessionId: "s1" });
      if (boundary === "question")
        f.handlers.handleQuestion!({
          sessionId: "s1",
          id: "q",
          method: "confirm",
          title: "Continue?",
        });
      if (boundary === "tool")
        f.handlers.handleToolUse!({ sessionId: "s1", id: "tool", name: "bash", input: {} });
      if (boundary === "compaction")
        f.handlers.handleCompactionStart!({ sessionId: "s1", reason: "manual" });
      await f.clock.advance(30_000);
      replyToProbe(f, "probe-1");
      expect(f.published.some((e) => e.kind === "turnIdle")).toBe(false);
      if (boundary === "question")
        f.handlers.handleProgress!({ sessionId: "s1", eventType: "ui_prompt_end" });
      if (boundary === "tool")
        f.handlers.handleToolResult!({
          sessionId: "s1",
          toolUseId: "tool",
          content: "done",
          isError: false,
        });
      if (boundary === "compaction")
        f.handlers.handleCompactionEnd!({ sessionId: "s1", reason: "manual" });
      expect(f.published.some((e) => e.kind === "turnIdle")).toBe(false);
      if (boundary !== "compaction") await f.clock.advance(30_000);
      replyToProbe(f, "probe-2");
      expect(f.published.filter((e) => e.kind === "turnIdle")).toHaveLength(1);
      f.workflow.dispose();
    },
  );

  it.each(["question", "ui-prompt"])(
    "keeps a pending %s exclusion across unrelated output",
    async (boundary) => {
      const f = await openSessionWorkflow();
      f.handlers.handleAgentStart!({ sessionId: "s1" });
      if (boundary === "question")
        f.handlers.handleQuestion!({
          sessionId: "s1",
          id: "q",
          method: "confirm",
          title: "Continue?",
        });
      else f.handlers.handleProgress!({ sessionId: "s1", eventType: "ui_prompt_start" });
      f.handlers.handleText!({
        sessionId: "s1",
        delta: "Other output does not answer the question",
      });
      await f.clock.advance(30_000);
      replyToProbe(f, "probe-1");
      expect(f.published.some((e) => e.kind === "turnIdle")).toBe(false);
      f.handlers.handleProgress!({ sessionId: "s1", eventType: "ui_prompt_end" });
      await f.clock.advance(30_000);
      replyToProbe(f, "probe-2");
      expect(f.published.filter((e) => e.kind === "turnIdle")).toHaveLength(1);
      f.workflow.dispose();
    },
  );

  it.each(["done", "disconnect", "abort", "error"])(
    "cleans probes after %s and rejects replies in a new manual run",
    async (boundary) => {
      const pending = deferred<void>();
      const f = await openSessionWorkflow({
        probeState: vi
          .fn()
          .mockReturnValueOnce({ requestId: "old", sent: pending.promise })
          .mockReturnValue({ requestId: "new", sent: Promise.resolve() }),
      });
      f.handlers.handleAgentStart!({ sessionId: "s1" });
      await f.clock.advance(30_000);
      if (boundary === "done") f.handlers.handleDone!({ sessionId: "s1" });
      if (boundary === "disconnect")
        f.handlers.handleStatus!({ sessionId: "s1", status: "disconnected" });
      if (boundary === "abort")
        f.handlers.handleResponse!({ sessionId: "s1", command: "abort", success: true, data: {} });
      if (boundary === "error")
        f.handlers.handleError!({ sessionId: "s1", message: "terminal failure" });
      await f.clock.advance(150);
      const idleCount = f.published.filter((e) => e.kind === "turnIdle").length;
      f.handlers.handleAgentStart!({ sessionId: "s1" });
      await f.clock.advance(30_000);
      pending.reject(new Error("late send failure"));
      await settleWorkflowEffects();
      replyToProbe(f, "old");
      f.handlers.handleResponse!({
        sessionId: "foreign",
        command: "get_state",
        responseId: "new",
        success: true,
        data: inactiveState,
      });
      expect(f.published.filter((e) => e.kind === "turnIdle")).toHaveLength(idleCount);
      replyToProbe(f, "new");
      expect(f.published.filter((e) => e.kind === "turnIdle")).toHaveLength(idleCount + 1);
      f.workflow.dispose();
    },
  );

  it("rejects late send failure/reply after disposal and uses new correlation after reconnect", async () => {
    const pending = deferred<void>();
    const f = sessionWorkflowFixture({
      probeState: vi
        .fn()
        .mockReturnValueOnce({ requestId: "old", sent: pending.promise })
        .mockReturnValue({ requestId: "new", sent: Promise.resolve() }),
    });
    const first = f.start();
    await first.ready;
    f.handlers.handleAgentStart!({ sessionId: "s1" });
    await f.clock.advance(30_000);
    first.dispose();
    const before = [...f.published];
    pending.reject(new Error("late send failure"));
    await settleWorkflowEffects();
    f.retained.handleResponse!({
      sessionId: "s1",
      command: "get_state",
      responseId: "old",
      success: true,
      data: inactiveState,
    });
    expect(f.published).toEqual(before);
    expect(f.clock.jobs.size).toBe(0);
    const second = f.start();
    await second.ready;
    f.handlers.handleAgentStart!({ sessionId: "s1" });
    await f.clock.advance(30_000);
    replyToProbe(f, "old");
    expect(f.published.some((e) => e.kind === "turnIdle")).toBe(false);
    replyToProbe(f, "new");
    expect(f.published.filter((e) => e.kind === "turnIdle")).toHaveLength(1);
    second.dispose();
  });

  it("keeps newer progress authoritative over a delayed quiet-state response", async () => {
    const f = await openSessionWorkflow();
    f.handlers.handleText!({ sessionId: "s1", delta: "start" });
    await f.clock.advance(30_000);
    expect(f.effects.probeState).toHaveBeenCalledTimes(1);
    f.handlers.handleText!({ sessionId: "s1", delta: "new" });
    replyToProbe(f, "probe-1");
    expect(f.published.some((e) => e.kind === "turnIdle")).toBe(false);
    await f.clock.advance(30_000);
    replyToProbe(f, "probe-2");
    expect(f.published.filter((e) => e.kind === "turnIdle")).toHaveLength(1);
    f.workflow.dispose();
  });

  it("does not settle on active liveness or failed metadata; keeps diagnostics", async () => {
    const f = await openSessionWorkflow();
    f.handlers.handleAgentStart!({ sessionId: "s1" });
    await f.clock.advance(30_000);
    f.handlers.handleResponse!({
      sessionId: "s1",
      command: "get_state",
      responseId: "probe-1",
      success: true,
      data: { isStreaming: false, isCompacting: true, pendingMessageCount: 0 },
    });
    await f.clock.advance(30_000);
    f.handlers.handleResponse!({
      sessionId: "s1",
      command: "get_state",
      success: false,
      responseId: "probe-2",
      error: "unavailable",
      data: null,
    });
    expect(f.published.some((e) => e.kind === "turnIdle")).toBe(false);
    expect(f.published).toContainEqual({
      kind: "sessionDiagnostic",
      payload: { sessionId: "s1", message: "get_state: unavailable" },
    });
    f.workflow.dispose();
  });

  it("records quiet probe result only on a correlated valid response, not send acceptance", async () => {
    const f = await openSessionWorkflow();
    f.handlers.handleAgentStart!({ sessionId: "s1" });
    await f.clock.advance(30_000);
    const liveness = () =>
      f.observations.snapshot().find((cell) => cell.jobId === "session-liveness")!;
    expect(liveness().current).not.toBeNull();
    expect(liveness().latest).toBeNull();
    replyToProbe(f, "unrelated");
    expect(liveness().latest).toBeNull();
    replyToProbe(f, "probe-1", { ...inactiveState, isStreaming: true });
    expect(liveness().latest?.outcome).toBe("success");
    expect(f.published.some((event) => event.kind === "turnIdle")).toBe(false);
    f.workflow.dispose();
  });
});
