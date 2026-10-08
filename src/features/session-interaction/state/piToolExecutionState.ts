import type { PiRpcSessionState } from "./piRpcSlice";

/** Only confirmed execution starts may populate these live receipts. */
export function recordToolExecution(session: PiRpcSessionState, id: string, name: string) {
  const live = session.liveResponse;
  if (!live || live.tools[id] === "completed") return;
  live.tools[id] = "executing";
  live.executions ??= {};
  live.executions[id] ??= { toolId: id, name, startedAt: Date.now() };
}

export function completeToolExecution(session: PiRpcSessionState, id: string) {
  const live = session.liveResponse;
  if (!session.isRunning || !live) return;
  const wasExecuting = live.tools[id] === "executing";
  // Even an unmatched result protects this ID from a reordered late start.
  live.tools[id] = "completed";
  if (live.executions) delete live.executions[id];
  if (wasExecuting && live.phase !== "paused" && !Object.values(live.tools).includes("executing")) {
    live.phase = "waiting";
  }
}
