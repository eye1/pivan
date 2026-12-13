import { beforeEach, describe, expect, it, vi } from "vitest";
import { previewStore as store } from "./factories/toolLogPreview";
import { origin, router } from "./factories/toolLogEvents";
const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
beforeEach(() => invoke.mockReset().mockResolvedValue(undefined));
describe("tool origin facts", () => {
  it("publishes origin-only facts without inventing output rows or replacing real output", () => {
    const result = store(),
      events = router(result);
    events.handleToolUse({
      sessionId: "rpc",
      id: "call",
      name: "bash",
      input: { command: 'command > "$PIVAN_TASK_SCRATCH/log"' },
    });
    const metadata = { content: [], details: { pivanOrigin: origin, pivanOriginOnly: true } };
    events.handleToolOutputUpdate({ sessionId: "rpc", toolUseId: "call", partialResult: metadata });
    expect(result.getState().piRpc.sessions.rpc.activityLog).toHaveLength(1);
    expect(result.getState().piRpc.sessions.rpc.activityLog[0]).toMatchObject({ origin });
    events.handleToolOutputUpdate({
      sessionId: "rpc",
      toolUseId: "call",
      partialResult: { content: [{ type: "text", text: "real output" }] },
    });
    events.handleToolOutputUpdate({ sessionId: "rpc", toolUseId: "call", partialResult: metadata });
    expect(result.getState().piRpc.sessions.rpc.activityLog).toHaveLength(2);
    expect(result.getState().piRpc.sessions.rpc.activityLog[1]).toMatchObject({
      content: "real output",
      origin,
    });
    events.handleToolOutputUpdate({
      sessionId: "rpc",
      toolUseId: "call",
      partialResult: { content: [] },
    });
    expect(result.getState().piRpc.sessions.rpc.activityLog[1]).toMatchObject({
      content: JSON.stringify({ content: [] }, null, 2),
      sessionContent: "real output",
      origin,
    });
  });
  it.each(["origin-only", "final"] as const)(
    "keeps %s origins bound to their exact calls",
    (delivery) => {
      const result = store(),
        events = router(result);
      const otherOrigin = {
        ...origin,
        toolCallId: "call-b",
        values: { PIVAN_TASK_SCRATCH: "/ws/scratch.noindex/E0005/T1267" },
      };
      const command = 'tail "$PIVAN_TASK_SCRATCH/input.log"';
      const facts = () => result.getState().piRpc.sessions.rpc.activityLog;
      for (const id of ["call", "call-b"])
        events.handleToolUse({ sessionId: "rpc", id, name: "bash", input: { command } });
      const originOnly = (id: string, value: typeof origin) =>
        events.handleToolOutputUpdate({
          sessionId: "rpc",
          toolUseId: id,
          partialResult: { content: [], details: { pivanOrigin: value, pivanOriginOnly: true } },
        });
      originOnly("call-b", origin);
      expect(facts()).toHaveLength(2);
      expect(facts().every((entry) => entry.type === "tool-use" && !entry.origin)).toBe(true);
      for (const value of [origin, otherOrigin]) {
        if (delivery === "origin-only") originOnly(value.toolCallId, value);
        else
          events.handleToolResult({
            sessionId: "rpc",
            toolUseId: value.toolCallId,
            content: "finished",
            isError: false,
            origin: value,
          });
      }
      expect(facts().filter((entry) => entry.type === "tool-use")).toMatchObject([
        { origin },
        { origin: otherOrigin },
      ]);
      expect(facts().filter((entry) => entry.type === "tool-result")).toMatchObject(
        delivery === "final" ? [{ origin }, { origin: otherOrigin }] : [],
      );
      expect(invoke.mock.calls.every(([command]) => command === "pi_rpc_send_raw")).toBe(true);
      expect(result.getState().tabs.order).toEqual([]);
    },
  );
});
