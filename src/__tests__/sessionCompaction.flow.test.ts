import { describe, expect, it, vi } from "vitest";
import {
  createSessionEventMemory,
  createSessionEventWorkflow,
} from "../features/session-events/application";
import {
  inactiveState,
  openSessionWorkflow,
  replyToProbe,
  sessionWorkflowFixture,
} from "./factories/sessionEventAdapterHarness";

describe("compaction-only context usage validity", () => {
  it.each([
    ["manual", "event-first"],
    ["manual", "response-first"],
    ["auto", "event-first"],
  ])(
    "invalidates accepted %s success (%s), not unavailable ordinary reads",
    async (reason, order) => {
      const f = await openSessionWorkflow();
      const respond = (percent: unknown, responseId?: string, success = true) =>
        f.handlers.handleResponse!({
          sessionId: "s1",
          command: "get_session_stats",
          success,
          responseId,
          data: { contextUsage: { percent } },
        });
      const pct = () => f.session().contextPct;
      respond(72);
      respond(null);
      expect(pct()).toBe(72);
      respond(undefined, undefined, false);
      expect(pct()).toBe(72);
      if (reason === "manual") f.compactionRequests.requested("manual-compact");
      f.handlers.handleCompactionStart!({ sessionId: "s1", reason, recoverySequence: 1 });
      expect(pct()).toBe(72);
      const end = {
        sessionId: "s1",
        reason,
        recoverySequence: 2,
        result: { summary: "compacted" },
      };
      const compactResponse = () =>
        f.handlers.handleResponse!({
          sessionId: "s1",
          command: "compact",
          success: true,
          responseId: "manual-compact",
          data: end.result,
        });
      if (order === "response-first") compactResponse();
      f.handlers.handleCompactionEnd!(end);
      expect(pct()).toBeNull();
      respond(null, "context-usage-3");
      respond(72);
      expect(pct()).toBeNull();
      respond(17, "context-usage-2");
      expect(pct()).toBe(17);
      if (reason === "manual") compactResponse();
      f.handlers.handleCompactionEnd!({ ...end, result: { summary: "duplicate" } });
      respond(99, "context-usage-1");
      respond(99, "context-usage-2");
      expect(pct()).toBe(17);
      respond(0, "context-usage-4");
      expect(pct()).toBe(0);
      f.workflow.dispose();
    },
  );

  it("fences actual pre-boundary requests across reconnection, then resets on real identity/disconnect", async () => {
    const f = sessionWorkflowFixture({ refreshSnapshot: vi.fn(() => 10) });
    let workflow = f.start();
    await workflow.ready;
    const pct = () => f.session().contextPct;
    const respond = (command: string, data: unknown, sequence?: number, success = true) =>
      f.handlers.handleResponse!({
        sessionId: "s1",
        command,
        data,
        success,
        responseId: sequence === undefined ? undefined : `context-usage-${sequence}`,
      });
    const identity = { sessionId: "logical-A", sessionFile: "/A" };
    respond("get_state", identity);
    respond("get_session_stats", { ...identity, contextUsage: { percent: 72 } });
    for (const outcome of [{ aborted: true }, { errorMessage: "failure" }, {}]) {
      f.handlers.handleCompactionStart!({ sessionId: "s1", reason: "manual" });
      f.handlers.handleCompactionEnd!({ sessionId: "s1", reason: "manual", ...outcome });
      expect(pct()).toBe(72);
    }
    f.handlers.handleCompactionStart!({ sessionId: "s1", reason: "manual" });
    f.handlers.handleCompactionEnd!({
      sessionId: "s1",
      reason: "manual",
      result: { summary: "ok" },
    });
    expect(pct()).toBeNull();
    workflow.dispose();
    workflow = f.start();
    await workflow.ready;
    respond("get_state", { ...identity, tokensUsed: 72, contextWindow: 100 }, 9);
    respond("get_session_stats", { ...identity, contextUsage: { percent: 72 } }, 10);
    respond("get_session_stats", {}, 11, false);
    expect(pct()).toBeNull();
    respond("get_state", identity, 12);
    respond(
      "get_session_stats",
      { sessionId: "foreign", sessionFile: "/B", contextUsage: { percent: 99 } },
      13,
    );
    expect(pct()).toBeNull();
    workflow.dispose();
    f.effects.contextUsageInvalidated = () => pct() === null;
    workflow = createSessionEventWorkflow(
      f.context,
      f.source,
      createSessionEventMemory(),
      f.ready,
      f.errors,
    );
    await workflow.ready;
    respond("get_session_stats", { ...identity, contextUsage: { percent: 72 } }, 9);
    expect(pct()).toBeNull();
    respond("get_state", identity, 12);
    respond("get_session_stats", { ...identity, contextUsage: { percent: 17 } }, 14);
    expect(pct()).toBe(17);
    respond("new_session", { cancelled: false });
    expect(pct()).toBe(0);
    respond("get_state", { sessionId: "logical-B", sessionFile: "/B" }, 15);
    respond("get_session_stats", { ...identity, contextUsage: { percent: 99 } }, 16);
    expect(pct()).toBe(0);
    respond(
      "get_session_stats",
      { sessionId: "logical-B", sessionFile: "/B", contextUsage: { percent: 0 } },
      17,
    );
    expect(pct()).toBe(0);
    f.handlers.handleStatus!({ sessionId: "s1", status: "disconnected" });
    respond("get_session_stats", { contextUsage: { percent: 99 } }, 18);
    expect(pct()).toBe(0);
    workflow.dispose();
  });
});

describe("compaction outcome reconciliation", () => {
  it.each(["event-first", "response-first", "response-only"])(
    "coalesces correlated manual outcomes and settles on fresh inactivity: %s",
    async (order) => {
      const f = await openSessionWorkflow({}, 7);
      f.compactionRequests.requested("compact-1");
      const start = { sessionId: "s1", reason: "manual", recoverySequence: 10 };
      const end = { ...start, recoverySequence: 11, result: { summary: "fixture" } };
      const response = {
        sessionId: "s1",
        command: "compact",
        responseId: "compact-1",
        success: true,
        data: end.result,
      };
      if (order !== "response-only") f.handlers.handleCompactionStart!(start);
      if (order === "event-first") f.handlers.handleCompactionEnd!(end);
      f.handlers.handleResponse!(response);
      f.handlers.handleResponse!(response);
      if (order !== "response-only") f.handlers.handleCompactionEnd!(end);
      expect(f.published.filter((e) => e.kind === "compactionEnded")).toHaveLength(1);
      expect(f.effects.probeState).toHaveBeenCalledOnce();
      replyToProbe(f, "ordinary-refresh");
      expect(f.published.some((e) => e.kind === "turnIdle")).toBe(false);
      replyToProbe(f, "probe-1");
      f.handlers.handleDone!({ sessionId: "s1" });
      expect(f.published.filter((e) => e.kind === "turnIdle")).toHaveLength(1);
      expect(f.effects.refreshStats).toHaveBeenCalledOnce();
      expect(f.effects.flushGitSync).toHaveBeenCalledOnce();
      f.workflow.dispose();
    },
  );

  it.each(["failure", "cancel", "unknown"])(
    "reconciles manual %s without claiming success",
    async (kind) => {
      const f = await openSessionWorkflow();
      f.handlers.handleCompactionStart!({ sessionId: "s1", reason: "manual" });
      f.handlers.handleCompactionEnd!({
        sessionId: "s1",
        reason: "manual",
        ...(kind === "failure"
          ? { errorMessage: "bad api_key=secret" }
          : kind === "cancel"
            ? { aborted: true }
            : {}),
      });
      const outcomes = f.published.filter((e) => e.kind === "compactionEnded");
      expect(outcomes).toHaveLength(1);
      expect(JSON.stringify(outcomes)).not.toContain("secret");
      if (kind === "unknown") expect(outcomes[0].payload).toMatchObject({ outcomeUnknown: true });
      replyToProbe(f, "probe-1");
      expect(f.published.filter((e) => e.kind === "turnIdle")).toHaveLength(1);
      f.workflow.dispose();
    },
  );

  it("rejects stale/foreign compaction receipts across back-to-back episodes", async () => {
    const f = await openSessionWorkflow();
    const start = { sessionId: "s1", reason: "manual", recoverySequence: 1 };
    const end = { ...start, recoverySequence: 2, result: { summary: "fixture" } };
    f.compactionRequests.requested("old");
    f.handlers.handleCompactionStart!(start);
    f.handlers.handleCompactionEnd!(end);
    replyToProbe(f, "probe-1");
    f.compactionRequests.requested("new");
    f.handlers.handleCompactionStart!({ ...start, recoverySequence: 3 });
    f.handlers.handleCompactionEnd!(end);
    f.handlers.handleCompactionEnd!({ ...end, sessionId: "foreign", recoverySequence: 99 });
    f.handlers.handleResponse!({
      sessionId: "s1",
      command: "compact",
      responseId: "old",
      success: false,
      data: {},
      error: "old failure",
    });
    expect(f.published.filter((e) => e.kind === "compactionEnded")).toHaveLength(1);
    f.handlers.handleCompactionEnd!({ ...end, recoverySequence: 4 });
    expect(f.published.filter((e) => e.kind === "compactionEnded")).toHaveLength(2);
    f.handlers.handleText!({ sessionId: "s1", delta: "new work" });
    replyToProbe(f, "probe-2");
    expect(f.published.filter((e) => e.kind === "turnIdle")).toHaveLength(1);
    f.handlers.handleDone!({ sessionId: "s1" });
    expect(f.published.filter((e) => e.kind === "turnIdle")).toHaveLength(2);
    f.workflow.dispose();
  });

  it.each([{ isStreaming: true }, { isCompacting: true }, { pendingMessageCount: 1 }])(
    "preserves actual activity after manual end: %j",
    async (active) => {
      const f = await openSessionWorkflow();
      f.handlers.handleCompactionStart!({ sessionId: "s1", reason: "manual" });
      f.handlers.handleCompactionEnd!({
        sessionId: "s1",
        reason: "manual",
        result: { summary: "fixture" },
      });
      replyToProbe(f, "probe-1", { ...inactiveState, ...active });
      expect(f.published.filter((e) => e.kind === "turnIdle")).toHaveLength(0);
      f.workflow.dispose();
    },
  );

  it.each(["error", "switch"])("invalidates pending manual response on %s", async (boundary) => {
    const f = await openSessionWorkflow();
    f.compactionRequests.requested("compact-1");
    if (boundary === "error")
      f.handlers.handleError!({ sessionId: "s1", message: "Terminal fixture error" });
    else {
      f.handlers.handleCompactionStart!({ sessionId: "s1", reason: "manual" });
      f.handlers.handleResponse!({
        sessionId: "s1",
        command: "switch_session",
        success: true,
        data: { cancelled: false },
      });
      expect(f.present.at(-1)).toEqual({ kind: "compactionLabel", value: null });
    }
    const before = f.published.length;
    f.handlers.handleResponse!({
      sessionId: "s1",
      command: "compact",
      responseId: "compact-1",
      success: true,
      data: { summary: "old" },
    });
    f.handlers.handleCompactionEnd!({
      sessionId: "s1",
      reason: "manual",
      result: { summary: "old" },
    });
    expect(f.published).toHaveLength(before);
    expect(f.effects.probeState).not.toHaveBeenCalled();
    f.workflow.dispose();
  });

  it.each(["disconnect", "dispose", "done"])(
    "discards request and probe correlation on %s",
    async (boundary) => {
      const f = await openSessionWorkflow();
      f.compactionRequests.requested("compact-1");
      f.handlers.handleCompactionStart!({ sessionId: "s1", reason: "manual" });
      f.handlers.handleCompactionEnd!({
        sessionId: "s1",
        reason: "manual",
        result: { summary: "fixture" },
      });
      if (boundary === "disconnect")
        f.handlers.handleStatus!({ sessionId: "s1", status: "disconnected" });
      else if (boundary === "done") f.handlers.handleDone!({ sessionId: "s1" });
      else f.workflow.dispose();
      const before = f.published.length;
      f.retained.handleResponse!({
        sessionId: "s1",
        command: "compact",
        responseId: "compact-1",
        success: false,
        data: {},
        error: "late",
      });
      f.retained.handleResponse!({
        sessionId: "s1",
        command: "get_state",
        responseId: "probe-1",
        success: true,
        data: inactiveState,
      });
      expect(f.published.length).toBe(before);
      f.workflow.dispose();
    },
  );

  it.each(["tool", "question"])(
    "keeps %s liveness across manual cancellation",
    async (boundary) => {
      const f = await openSessionWorkflow();
      f.handlers.handleCompactionStart!({ sessionId: "s1", reason: "manual" });
      if (boundary === "tool")
        f.handlers.handleToolUse!({ sessionId: "s1", id: "t", name: "bash", input: {} });
      else f.handlers.handleQuestion!({ sessionId: "s1", id: "q", method: "confirm" });
      f.handlers.handleCompactionEnd!({ sessionId: "s1", reason: "manual", aborted: true });
      expect(f.effects.probeState).not.toHaveBeenCalled();
      expect(f.published.some((e) => e.kind === "turnIdle")).toBe(false);
      f.workflow.dispose();
    },
  );

  it("retains sequenced standalone overflow exhaustion without duplicate diagnostics", async () => {
    const f = await openSessionWorkflow();
    f.handlers.handleAgentStart!({ sessionId: "s1" });
    const failure = {
      sessionId: "s1",
      reason: "overflow",
      errorMessage: "Recovery exhausted",
      recoverySequence: 10,
    };
    f.handlers.handleCompactionEnd!(failure);
    f.handlers.handleCompactionEnd!(failure);
    expect(f.published.filter((e) => e.kind === "compactionEnded")).toHaveLength(1);
    expect(f.published.some((e) => e.kind === "turnIdle")).toBe(false);
    f.workflow.dispose();
  });

  it("reconciles a correlated compact rejection before any start, never from a foreign reply", async () => {
    const f = await openSessionWorkflow();
    f.compactionRequests.requested("compact-1");
    const response = {
      sessionId: "s1",
      command: "compact",
      responseId: "compact-1",
      success: false,
      data: {},
      error: "Nothing to compact",
    };
    f.handlers.handleResponse!({ ...response, responseId: "old" });
    expect(f.effects.probeState).not.toHaveBeenCalled();
    f.handlers.handleResponse!(response);
    expect(f.published).toContainEqual({
      kind: "compactionEnded",
      payload: expect.objectContaining({ errorMessage: "Nothing to compact" }),
    });
    replyToProbe(f, "probe-1");
    expect(f.published.filter((e) => e.kind === "turnIdle")).toHaveLength(1);
    f.workflow.dispose();
  });

  it("does not settle continuing work on compaction cancellation or duplicate end", async () => {
    const f = await openSessionWorkflow({}, 7);
    f.handlers.handleCompactionStart!({ sessionId: "s1", reason: "overflow" });
    const end = { sessionId: "s1", reason: "overflow", aborted: true, willRetry: true };
    f.handlers.handleCompactionEnd!(end);
    f.handlers.handleCompactionEnd!(end);
    expect(f.published.filter((e) => e.kind === "compactionEnded")).toHaveLength(1);
    expect(f.published.filter((e) => e.kind === "agentIdle")).toHaveLength(0);
    expect(f.effects.probeState).not.toHaveBeenCalled();
    f.workflow.dispose();
  });

  it("retains compaction lifecycle and normal quiet-state settlement without false missed-settlement diagnostic", async () => {
    const f = await openSessionWorkflow();
    f.handlers.handleCompactionStart!({ sessionId: "s1", reason: "manual" });
    f.handlers.handleCompactionStart!({ sessionId: "s1", reason: "manual" });
    f.handlers.handleCompactionEnd!({ sessionId: "s1", reason: "manual" });
    expect(f.published.filter((e) => e.kind === "compactionStarted")).toHaveLength(1);
    expect(f.present).toContainEqual({ kind: "isCompacting", value: false });
    replyToProbe(f, "probe-1");
    expect(f.published.filter((e) => e.kind === "turnIdle")).toHaveLength(1);
    expect(JSON.stringify(f.published)).not.toContain("reconciling missed settlement");
    f.workflow.dispose();
  });
});
