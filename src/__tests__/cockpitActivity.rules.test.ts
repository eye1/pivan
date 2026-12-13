import { describe, expect, it } from "vitest";
import {
  compactIdsForAiInspection,
  deriveAiActivityBrowser,
} from "../features/cockpit/domain/aiActivityBrowser";
import { selectCockpitActivity } from "../features/cockpit/state/cockpitActivitySelectors";
import { smokeContentState } from "../features/cockpit/domain/taskCockpitShell";
import {
  sessionConnecting,
  sessionPathUpdated,
  toolUseEnded,
  toolUseStarted,
  turnRunning,
} from "../features/session-interaction/state/piRpcSlice";
import type { PiRpcActivityEntry } from "../shared/piActivity";
import { piRpcSessionRegistered, userLiveSessionChanged } from "../store/slices/harnessSlice";
import { createTestStore } from "./factories";

function liveStore() {
  const store = createTestStore();
  store.dispatch(sessionConnecting("live"));
  store.dispatch(sessionConnecting("other"));
  store.dispatch(piRpcSessionRegistered({ cockpitSessionId: 1, rpcSessionId: "live" }));
  store.dispatch(piRpcSessionRegistered({ cockpitSessionId: 2, rpcSessionId: "other" }));
  store.dispatch(userLiveSessionChanged(1));
  return store;
}

it("selects only the live RPC mapping, retaining absent-session defaults and the raw log", () => {
  const store = liveStore();
  store.dispatch(sessionPathUpdated({ sessionId: "live", sessionPath: "/saved/live.jsonl" }));
  store.dispatch(turnRunning("live"));
  const current = selectCockpitActivity(store.getState());
  expect(current).toMatchObject({
    livePiRpcSessionId: "live",
    inspectionSessionPath: "/saved/live.jsonl",
    activityAvailable: true,
    isLivePiRpcRunning: true,
  });
  expect(current.piRpcActivityLog).toBe(store.getState().piRpc.sessions.live.activityLog);
  expect(current.timing).toBe(store.getState().piRpc.sessions.live.sessionTiming ?? null);
  store.dispatch(turnRunning("other"));
  expect(selectCockpitActivity(store.getState())).toEqual(current);
  store.dispatch(userLiveSessionChanged(2));
  expect(selectCockpitActivity(store.getState()).inspectionSessionPath).toBeNull();
  expect(selectCockpitActivity(store.getState()).timingIdentity).not.toBe(current.timingIdentity);
  store.dispatch(userLiveSessionChanged(null));
  expect(selectCockpitActivity(store.getState())).toMatchObject({
    livePiRpcSessionId: null,
    inspectionSessionPath: null,
    inspectionActivityGeneration: 0,
    activityAvailable: false,
    activityRange: null,
    timing: null,
    responseMeasurement: null,
    piRpcActivityLog: [],
    isLivePiRpcRunning: false,
  });
});

it("samples timing on a completed tool boundary or identity change, not on tool start", () => {
  const store = liveStore();
  store.dispatch(turnRunning("live"));
  const before = selectCockpitActivity(store.getState());
  store.dispatch(toolUseStarted({ sessionId: "live", id: "tool", name: "bash", input: {} }));
  expect(selectCockpitActivity(store.getState()).timingBoundary).toBe(before.timingBoundary);
  store.dispatch(
    toolUseEnded({ sessionId: "live", toolUseId: "tool", content: "no", isError: true }),
  );
  const after = selectCockpitActivity(store.getState());
  expect(after.timingIdentity).toBe(before.timingIdentity);
  expect(after.timingBoundary).not.toBe(before.timingBoundary);
  store.dispatch(sessionPathUpdated({ sessionId: "live", sessionPath: "/saved/b.jsonl" }));
  expect(selectCockpitActivity(store.getState()).timingIdentity).not.toBe(after.timingIdentity);
});

it.each([
  { name: "listing unavailable", known: false, count: 0, expected: "unknown" },
  { name: "listing unknown despite retained count", known: false, count: 1, expected: "unknown" },
  { name: "known empty", known: true, count: 0, expected: "empty" },
  { name: "listed evidence", known: true, count: 1, expected: "has-content" },
])("distinguishes Smoke content state: $name", ({ known, count, expected }) => {
  expect(smokeContentState(known, count)).toBe(expected);
});

describe("Debug original selection", () => {
  const source: PiRpcActivityEntry[] = [
    { type: "compact", id: "assistant", originalType: "text", title: "Assistant", ts: 1 },
    {
      type: "compact",
      id: "input",
      originalType: "tool-use",
      title: "Tool: bash",
      toolName: "bash",
      toolUseId: "paired",
      ts: 2,
    },
    {
      type: "compact",
      id: "result",
      originalType: "tool-result",
      title: "Result: bash",
      toolName: "bash",
      toolUseId: "paired",
      ts: 3,
    },
    {
      type: "compact",
      id: "lone-result",
      originalType: "tool-result",
      title: "Result: bash",
      toolName: "bash",
      toolUseId: "lone",
      ts: 4,
    },
    { type: "text", delta: "Not compact", ts: 5 },
  ];
  const { items, toolCalls } = deriveAiActivityBrowser(source);
  const assistant = items.find(
    (item) => item.kind === "message" && item.compactId === "assistant",
  )!;
  const plain = items.find((item) => item.kind === "message" && !item.compactId)!;
  const paired = toolCalls.find((item) => item.id === "tool:paired")!;
  const lone = toolCalls.find((item) => item.id === "tool:lone")!;
  it.each([
    { name: "selected compact message", active: true, item: assistant, ids: ["assistant"] },
    { name: "selected paired tool", active: true, item: paired, ids: ["input", "result"] },
    { name: "selected result-only tool", active: true, item: lone, ids: ["lone-result"] },
    { name: "outside Debug", active: false, item: paired, ids: [] },
    { name: "ordinary message", active: true, item: plain, ids: [] },
    { name: "nothing selected", active: true, item: null, ids: [] },
  ])("leases only the selected originals: $name", ({ active, item, ids }) => {
    if (item !== null) expect(item).toBeDefined();
    expect(compactIdsForAiInspection(active, item)).toEqual(ids);
  });
});
