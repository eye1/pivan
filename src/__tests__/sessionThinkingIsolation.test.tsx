import { afterEach, describe, expect, it, vi } from "vitest";
import { act, screen } from "@testing-library/react";
import { useAppSelector } from "../store/hooks";
import { aiSessionDefaultChanged } from "../store/slices/uiPrefsSlice";
import { createTestStore } from "./factories/store";
import { renderWithProviders } from "./test-utils";
import {
  sessionConnecting,
  sessionConnected,
  sessionStatusSnapshotUpdated,
  sessionDisconnected,
  thinkingCapabilitiesRequested,
  thinkingCapabilitiesReceived,
} from "../features/session-interaction/state/piRpcSlice";
import { selectPiSessionStatusSnapshotForSession } from "../features/session-interaction/state/piRpcSelectors";
import { SessionIndicatorSet } from "../features/session-interaction/ui/SessionIndicatorSet";
import { handlePiRpcResponse } from "./factories/sessionEventAdapterHarness";
import type { PiRpcEventSetters } from "../hooks/usePiRpcEvents";

vi.mock("../services/piRpcRefresh", () => ({
  refreshPiRpcSessionSnapshot: vi.fn(),
  refreshPiRpcCommands: vi.fn(),
  refreshPiRpcStats: vi.fn(),
  refreshPiRpcState: vi.fn(),
  refreshPiRpcSettings: vi.fn(),
  probePiRpcState: vi.fn(),
}));
afterEach(() => localStorage.removeItem("pivan.ai-session-defaults"));

function Indicators({ sessionId }: { sessionId: string }) {
  const snapshot = useAppSelector((state) =>
    selectPiSessionStatusSnapshotForSession(state, sessionId),
  );
  return (
    <div data-testid={sessionId}>
      <SessionIndicatorSet
        {...snapshot}
        elapsed={null}
        onOpenModelPicker={vi.fn()}
        onOpenThinkingPicker={vi.fn()}
      />
    </div>
  );
}
it("keeps two real session state owners isolated across global replies, ack, clamp and tab projections", () => {
  const store = createTestStore();
  for (const sessionId of ["A", "B"]) store.dispatch(sessionConnecting(sessionId));
  const apply = (sessionId: string, command: string, data: unknown) => {
    const setters: PiRpcEventSetters = {
      setCurrentModel: (currentModel, contextWindow) =>
        store.dispatch(sessionStatusSnapshotUpdated({ sessionId, currentModel, contextWindow })),
      setCurrentThinkingLevel: (currentThinkingLevel) =>
        store.dispatch(sessionStatusSnapshotUpdated({ sessionId, currentThinkingLevel })),
      setContextPct: vi.fn(),
      setSessionCost: vi.fn(),
      setSessionUsage: vi.fn(),
      setSessionCompactionCount: vi.fn(),
      setSessionUserMessageCount: vi.fn(),
      setTurnCount: vi.fn(),
      setAvailableModels: vi.fn(),
      setAllCommands: vi.fn(),
      setResumeSessions: vi.fn(),
      setInputText: vi.fn(),
      setSettingsData: vi.fn(),
      setTreeEntries: vi.fn(),
      setIsCompacting: vi.fn(),
      setCompactionLabel: vi.fn(),
      setConfirmedSessionName: vi.fn(),
      prepareSessionNameChange: vi.fn(),
      inputRef: { current: null },
    };
    handlePiRpcResponse({
      sessionId,
      payload: { sessionId, command, data, success: true },
      dispatch: store.dispatch,
      setters,
      setRpcCommands: vi.fn(),
    });
  };
  apply("A", "get_state", {
    thinkingLevel: "high",
    model: { provider: "p", id: "A", contextWindow: 100000 },
  });
  apply("B", "get_state", {
    thinkingLevel: "low",
    model: { provider: "p", id: "B", contextWindow: 200000 },
  });
  const b = store.getState().piRpc.sessions.B;
  renderWithProviders(
    <>
      <Indicators sessionId="A" />
      <Indicators sessionId="B" />
    </>,
    { store },
  );
  act(() => {
    apply("A", "get_settings", { settings: { thinkingLevel: "medium" } });
    apply("B", "get_settings", { settings: { thinkingLevel: "medium" } });
    apply("A", "set_thinking_level", undefined);
  });
  expect(screen.getByTestId("A")).toHaveTextContent("Think: high");
  expect(screen.getByTestId("A")).toHaveTextContent("100K");
  expect(screen.getByTestId("B")).toHaveTextContent("200K");
  act(() => apply("A", "get_state", { thinkingLevel: "max", model: { provider: "p", id: "A" } }));
  expect(screen.getByTestId("A")).toHaveTextContent("Think: max");
  expect(screen.getByTestId("A")).not.toHaveTextContent("100K");
  act(() =>
    apply("A", "cycle_model", {
      thinkingLevel: "off",
      model: { provider: "p", id: "nonreasoning" },
    }),
  );
  expect(screen.getByTestId("A")).toHaveTextContent("Think: off");
  expect(screen.getByTestId("B")).toHaveTextContent("Think: low");
  expect(screen.getByTestId("B")).toHaveTextContent("200K");
  expect(store.getState().piRpc.sessions.B).toEqual(b);
  expect(store.getState().uiPrefs.aiSessionDefaults).toEqual({
    planner: { model: null, thinking: null },
    implementation: { model: null, thinking: null },
    epic: { model: null, thinking: null },
  });
  const live = store.getState().piRpc.sessions;
  act(() => {
    store.dispatch(
      aiSessionDefaultChanged({ role: "planner", field: "thinking", value: "minimal" }),
    );
    store.dispatch(
      aiSessionDefaultChanged({
        role: "implementation",
        field: "model",
        value: { provider: "p", id: "future" },
      }),
    );
  });
  expect(store.getState().piRpc.sessions).toBe(live);
  expect(screen.getByTestId("A")).toHaveTextContent("Think: off");
  expect(screen.getByTestId("B")).toHaveTextContent("Think: low");
});

describe("capability generations", () => {
  it("rejects superseded same-model and disconnected replies", () => {
    const store = createTestStore();
    store.dispatch(sessionConnecting("A"));
    store.dispatch(sessionConnected("A"));
    store.dispatch(
      sessionStatusSnapshotUpdated({
        sessionId: "A",
        currentModel: "p/A",
        currentThinkingLevel: "low",
      }),
    );
    store.dispatch(thinkingCapabilitiesRequested({ sessionId: "A", model: "p/A", requestId: 1 }));
    store.dispatch(thinkingCapabilitiesRequested({ sessionId: "A", model: "p/A", requestId: 2 }));
    store.dispatch(
      thinkingCapabilitiesReceived({ sessionId: "A", model: "p/A", levels: ["max"], requestId: 1 }),
    );
    expect(store.getState().piRpc.sessions.A.thinkingCapabilities?.status).toBe("loading");
    store.dispatch(sessionDisconnected("A"));
    store.dispatch(
      thinkingCapabilitiesReceived({ sessionId: "A", model: "p/A", levels: ["max"], requestId: 2 }),
    );
    expect(store.getState().piRpc.sessions.A.thinkingCapabilities).toBeNull();
    expect(store.getState().piRpc.sessions.A.currentThinkingLevel).toBe("low");
  });
});
