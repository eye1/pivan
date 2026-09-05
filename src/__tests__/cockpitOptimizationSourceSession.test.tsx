import { act, cleanup } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useCockpitOptimizationToolbarAction } from "../hooks/useCockpitOptimizationToolbarAction";
import { handlePiRpcResponse } from "../hooks/piRpcResponseHandlers";
import type { PiRpcEventSetters } from "../hooks/usePiRpcEvents";
import type { PiSessionShellContextValue } from "../hooks/usePiSessionShell";
import { piRpcSessionRegistered, userLiveSessionChanged } from "../store/slices/harnessSlice";
import {
  activityLoaded,
  sessionConnecting,
  sessionStatusSnapshotUpdated,
} from "../store/slices/piRpcSlice";
import { cockpitRailPanelSet } from "../store/slices/uiPrefsSlice";
import { createTestStore } from "./factories/store";
import { renderHookWithProviders } from "./test-utils";

vi.mock("../services/piRpcRefresh", () => ({
  refreshPiRpcCommands: vi.fn(),
  refreshPiRpcSessionSnapshot: vi.fn(),
}));

afterEach(cleanup);

function setup() {
  const store = createTestStore();
  store.dispatch(cockpitRailPanelSet("general"));
  function receiveState(sessionId: string, sessionFile: unknown, messageCount = 81) {
    const setters: PiRpcEventSetters = {
      setCurrentModel: vi.fn(),
      setCurrentThinkingLevel: vi.fn(),
      setContextPct: vi.fn(),
      setSessionCost: vi.fn(),
      setTurnCount: (turnCount) => {
        store.dispatch(sessionStatusSnapshotUpdated({ sessionId, turnCount }));
      },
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
      payload: {
        sessionId,
        command: "get_state",
        success: true,
        data: { sessionFile, messageCount, isStreaming: true },
      },
      sessionId,
      dispatch: store.dispatch,
      setters,
      setRpcCommands: vi.fn(),
    });
  }
  function register(sessionId: string, cockpitSessionId: number) {
    store.dispatch(sessionConnecting(sessionId));
    store.dispatch(piRpcSessionRegistered({ rpcSessionId: sessionId, cockpitSessionId }));
  }
  register("source", 1);
  store.dispatch(userLiveSessionChanged(1));
  store.dispatch(
    activityLoaded({
      sessionId: "source",
      entries: [
        { type: "tool-use", id: "bash-1", name: "bash", input: { command: "npm test" }, ts: 1 },
        {
          type: "tool-result",
          toolUseId: "bash-1",
          toolName: "bash",
          content: `${"x".repeat(600)} SECRET_AFTER_BOUNDARY`,
          exactResultBytes: 4096,
          durationMs: 7000,
          isError: false,
          ts: 7001,
        },
      ],
    }),
  );
  return { store, receiveState, register };
}

describe("Cockpit optimization source reference handoff", () => {
  it("carries live RPC metadata with populated metrics into a source-isolated destination prompt", () => {
    const { store, receiveState, register } = setup();
    const sourcePath = "/exact/Pi sessions/source [1];'literal'.jsonl";
    receiveState("source", sourcePath);
    register("other", 2);
    receiveState("other", "/exact/other.jsonl", 9);
    const openPiSession = vi.fn<PiSessionShellContextValue["openPiSession"]>(() => {
      register("destination", 3);
      receiveState("destination", "/exact/destination.jsonl", 0);
      store.dispatch(userLiveSessionChanged(3));
      return "destination";
    });
    const { result } = renderHookWithProviders(
      () =>
        useCockpitOptimizationToolbarAction({
          canOpenPiSession: true,
          isLiveCockpitSurfaceVisible: true,
          openPiSession,
        }),
      { store },
    );

    act(() => result.current.onAnalyze());
    const prompt = openPiSession.mock.calls[0]?.[0]?.initialPrompt ?? "";
    expect(prompt).toContain(`Raw Pi session file: ${sourcePath}`);
    expect(prompt).toContain("Turns: 81");
    expect(prompt).toContain("Activity entries considered: 3");
    expect(prompt).not.toContain("/exact/destination.jsonl");
    expect(prompt).not.toContain("/exact/other.jsonl");
    expect(prompt).not.toContain("SECRET_AFTER_BOUNDARY");
    expect(store.getState().harness.liveCockpitSessionId).toBe(3);
    expect(store.getState().piRpc.sessions.source.activeSessionPath).toBe(sourcePath);

    act(() => store.dispatch(userLiveSessionChanged(2)));
    act(() => result.current.onAnalyze());
    expect(openPiSession.mock.calls[1]?.[0]?.initialPrompt).toContain("/exact/other.jsonl");
    expect(openPiSession.mock.calls[1]?.[0]?.initialPrompt).not.toContain(sourcePath);
  });

  it.each([undefined, null, "", "   ", 123])(
    "clears a previous raw reference when authoritative state supplies %s without claiming an access failure",
    (sessionFile) => {
      const { store, receiveState } = setup();
      receiveState("source", "/exact/previous.jsonl");
      receiveState("source", sessionFile);
      expect(store.getState().piRpc.sessions.source.activeSessionPath).toBeNull();
      const openPiSession = vi.fn<PiSessionShellContextValue["openPiSession"]>(() => "destination");
      const { result } = renderHookWithProviders(
        () =>
          useCockpitOptimizationToolbarAction({
            canOpenPiSession: true,
            isLiveCockpitSurfaceVisible: true,
            openPiSession,
          }),
        { store },
      );
      act(() => result.current.onAnalyze());
      const prompt = openPiSession.mock.calls[0]?.[0]?.initialPrompt ?? "";
      expect(prompt).toContain(
        "Raw Pi session file: reference not recorded in source-session metadata",
      );
      expect(prompt).toContain("Filesystem access has not been checked");
      expect(prompt).toContain("Turns: 81");
      expect(prompt).not.toContain("/exact/previous.jsonl");
      expect(prompt).not.toContain("Raw Pi session file: not available");
    },
  );
});
