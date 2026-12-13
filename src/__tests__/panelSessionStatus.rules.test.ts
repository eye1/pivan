import { expect, it } from "vitest";
import { applyPiRpcStatusSnapshot } from "../features/session-interaction/state/piRpcStatusSnapshot";
import type { PiRpcSessionState } from "../features/session-interaction/state/piRpcSlice";

type Update = Parameters<typeof applyPiRpcStatusSnapshot>[1];

it.each<{ scenario: string; update: Update; expected: Partial<PiRpcSessionState> }>([
  {
    scenario: "partial usage sample",
    update: { contextPct: 13.4 },
    expected: { contextPct: 13.4, contextWindow: 200_000, currentModel: "fixture/old" },
  },
  {
    scenario: "invalid usage sample",
    update: { contextPct: NaN },
    expected: { contextPct: 0, contextWindow: 200_000 },
  },
  {
    scenario: "new model without a reported capacity",
    update: { currentModel: "fixture/new" },
    expected: { contextWindow: null, currentModel: "fixture/new" },
  },
  {
    scenario: "authoritative model absence",
    update: { currentModel: null, contextPct: 100 },
    expected: { contextWindow: null, currentModel: null, contextPct: 100 },
  },
])("applies a $scenario without leaking stale model capacity", ({ update, expected }) => {
  const session: PiRpcSessionState = {
    sessionId: "s1",
    isConnected: true,
    isRunning: false,
    status: "idle",
    currentModel: "fixture/old",
    currentThinkingLevel: "off",
    contextWindow: 200_000,
    contextPct: 0,
    activityLog: [],
    activeQuestion: null,
    error: null,
  };
  applyPiRpcStatusSnapshot(session, update);
  expect(session).toMatchObject({ currentThinkingLevel: "off", ...expected });
});
