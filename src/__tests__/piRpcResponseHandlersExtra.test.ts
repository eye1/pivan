import { describe, expect, it, vi, beforeEach } from "vitest";
import {
  sessionActivityIdentityChanged,
  clearActivity,
  sessionError,
  sessionDiagnostic,
  turnIdle,
  statusReceived,
} from "../features/session-interaction/state/piRpcSlice";
import { handlePiRpcResponse } from "./factories/sessionEventAdapterHarness";
import type { PiRpcEventSetters } from "../hooks/usePiRpcEvents";
import { refreshPiRpcCommands, refreshPiRpcSessionSnapshot } from "../services/piRpcRefresh";

vi.mock("../services/piRpcRefresh", () => ({
  refreshPiRpcAvailableThinkingLevels: vi.fn(),
  refreshPiRpcStats: vi.fn(),
  refreshPiRpcState: vi.fn(),
  probePiRpcState: vi.fn(() => ({ requestId: "probe", sent: Promise.resolve() })),
  refreshPiRpcSettings: vi.fn(),
  refreshPiRpcCommands: vi.fn(),
  refreshPiRpcSessionSnapshot: vi.fn(),
}));

function makeSetters(): PiRpcEventSetters {
  return {
    setCurrentModel: vi.fn(),
    setCurrentThinkingLevel: vi.fn(),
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
    inputRef: { current: { focus: vi.fn() } as unknown as HTMLTextAreaElement },
  };
}

describe("handlePiRpcResponse extra branches", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each([
    undefined,
    null,
    {},
    { contextUsage: null },
    ...[undefined, null, "42", -1, NaN, Infinity, -Infinity].map((percent) => ({
      contextUsage: { percent },
    })),
  ])("omits unavailable stats context samples: %j", (data) => {
    const setters = makeSetters();
    handlePiRpcResponse({
      payload: { sessionId: "sid-1", command: "get_session_stats", data },
      sessionId: "sid-1",
      dispatch: vi.fn(),
      setters,
      setRpcCommands: vi.fn(),
    });
    expect(setters.setContextPct).not.toHaveBeenCalled();
  });

  it.each([
    undefined,
    null,
    {},
    { contextWindow: 100 },
    { tokensUsed: 42 },
    ...[null, "42", -1, NaN, Infinity].map((tokensUsed) => ({ tokensUsed, contextWindow: 100 })),
    ...[null, "100", 0, -1, NaN, Infinity].map((contextWindow) => ({
      tokensUsed: 42,
      contextWindow,
    })),
    { tokensUsed: Number.MAX_VALUE, contextWindow: Number.MIN_VALUE },
  ])("omits unavailable state context samples: %j", (data) => {
    const setters = makeSetters();
    handlePiRpcResponse({
      payload: { sessionId: "sid-1", command: "get_state", data },
      sessionId: "sid-1",
      dispatch: vi.fn(),
      setters,
      setRpcCommands: vi.fn(),
    });
    expect(setters.setContextPct).not.toHaveBeenCalled();
  });

  it.each([0, 17, 42, 150])(
    "accepts valid %s percent while preserving independent stats",
    (percent) => {
      const setters = makeSetters();
      for (const [command, data] of [
        ["get_session_stats", { contextUsage: { percent }, cost: 1.25, assistantMessages: 7 }],
        ["get_state", { tokensUsed: percent, contextWindow: 100 }],
      ] as const) {
        handlePiRpcResponse({
          payload: { sessionId: "sid-1", command, data },
          sessionId: "sid-1",
          dispatch: vi.fn(),
          setters,
          setRpcCommands: vi.fn(),
        });
        expect(setters.setContextPct).toHaveBeenLastCalledWith(percent);
      }
      expect(setters.setSessionCost).toHaveBeenCalledWith(1.25);
      expect(setters.setTurnCount).toHaveBeenCalledWith(7);
    },
  );

  it("projects confirmed resumed thinking including off, never substituting a capability list", () => {
    const setters = makeSetters();
    for (const thinkingLevel of ["high", "off"]) {
      handlePiRpcResponse({
        payload: {
          sessionId: "sid-1",
          command: "get_state",
          success: true,
          data: { model: { provider: "p", id: "B" }, thinkingLevel, sessionFile: "/saved.jsonl" },
        },
        sessionId: "sid-1",
        dispatch: vi.fn(),
        setters,
        setRpcCommands: vi.fn(),
      });
      expect(setters.setCurrentThinkingLevel).toHaveBeenLastCalledWith(thinkingLevel);
    }
    handlePiRpcResponse({
      payload: {
        sessionId: "sid-1",
        command: "get_available_thinking_levels",
        success: true,
        data: { levels: ["low", "medium", "high"] },
      },
      sessionId: "sid-1",
      dispatch: vi.fn(),
      setters,
      setRpcCommands: vi.fn(),
    });
    expect(setters.setCurrentThinkingLevel).toHaveBeenCalledTimes(2);
  });

  it("routes failed prompt responses to a visible session error", () => {
    const dispatch = vi.fn();
    handlePiRpcResponse({
      payload: {
        sessionId: "sid-1",
        command: "prompt",
        success: false,
        data: {},
        error: { message: "Codex error: The usage limit has been reached" },
      },
      sessionId: "sid-1",
      dispatch,
      setters: makeSetters(),
      setRpcCommands: vi.fn(),
    });

    expect(dispatch).toHaveBeenCalledWith(
      sessionError({
        sessionId: "sid-1",
        message: "Codex error: The usage limit has been reached",
      }),
    );
  });

  it("routes provider-shaped failed non-prompt responses to visible nonterminal diagnostics", () => {
    const examples = [
      "WebSocket error",
      "Codex error: Invalid prompt: your prompt was flagged as potentially violating our usage policy.",
      "Error: Codex error: Our servers are currently overloaded. Please try again later.",
      "Error: Retry failed after 3 attempts: Codex error: Our servers are currently overloaded. Please try again later.",
    ];

    for (const message of examples) {
      const dispatch = vi.fn();
      handlePiRpcResponse({
        payload: {
          sessionId: "sid-1",
          command: "submit_follow_up",
          success: false,
          data: { message },
        },
        sessionId: "sid-1",
        dispatch,
        setters: makeSetters(),
        setRpcCommands: vi.fn(),
      });

      expect(dispatch).toHaveBeenCalledWith(
        sessionDiagnostic({ sessionId: "sid-1", message: `submit_follow_up: ${message}` }),
      );
      expect(dispatch).not.toHaveBeenCalledWith(sessionError(expect.anything()));
    }
  });

  it("keeps non-terminal failed responses visible with extracted data messages", () => {
    const dispatch = vi.fn();
    handlePiRpcResponse({
      payload: {
        sessionId: "sid-1",
        command: "get_state",
        success: false,
        data: { message: "state probe failed" },
      },
      sessionId: "sid-1",
      dispatch,
      setters: makeSetters(),
      setRpcCommands: vi.fn(),
    });

    expect(dispatch).toHaveBeenCalledWith(
      sessionDiagnostic({ sessionId: "sid-1", message: "get_state: state probe failed" }),
    );
    expect(dispatch).not.toHaveBeenCalledWith(
      sessionError({ sessionId: "sid-1", message: "state probe failed" }),
    );
  });

  it("preserves the routine compaction status and active runtime fact from get_state", () => {
    const dispatch = vi.fn();
    handlePiRpcResponse({
      payload: {
        sessionId: "sid-1",
        command: "get_state",
        success: true,
        data: { isStreaming: false, isCompacting: true, pendingMessageCount: 0 },
      },
      sessionId: "sid-1",
      dispatch,
      setters: makeSetters(),
      setRpcCommands: vi.fn(),
    });

    expect(dispatch).toHaveBeenCalledWith(
      statusReceived({ sessionId: "sid-1", status: "Pi is compacting", running: true }),
    );
    expect(dispatch).not.toHaveBeenCalledWith(turnIdle("sid-1"));
  });

  it("maps get_state and set_model data into model/cost/context setters", () => {
    const setters = makeSetters();
    handlePiRpcResponse({
      payload: {
        sessionId: "sid-1",
        command: "get_state",
        data: {
          model: { provider: "openai", modelId: "gpt-5" },
          tokensUsed: 50,
          contextWindow: 200,
          cost: 1.25,
          messageCount: 7,
          sessionName: "  Operator-owned name  ",
        },
      },
      sessionId: "sid-1",
      dispatch: vi.fn(),
      setters,
      setRpcCommands: vi.fn(),
    });

    expect(setters.setCurrentModel).toHaveBeenCalledWith("openai/gpt-5", null);
    expect(setters.setSessionCost).toHaveBeenCalledWith(1.25);
    expect(setters.setTurnCount).toHaveBeenCalledWith(7);
    expect(setters.setContextPct).toHaveBeenCalledWith(25);
    expect(setters.setConfirmedSessionName).toHaveBeenCalledWith("Operator-owned name");

    handlePiRpcResponse({
      payload: {
        sessionId: "sid-1",
        command: "set_model",
        data: { provider: "anthropic", id: "sonnet" },
      },
      sessionId: "sid-1",
      dispatch: vi.fn(),
      setters,
      setRpcCommands: vi.fn(),
    });
    expect(setters.setCurrentModel).toHaveBeenCalledWith("anthropic/sonnet", null);
  });

  it("reconciles acknowledged thinking and wrapped model clamping without trusting the request", () => {
    const setters = makeSetters();
    const handle = (command: string, data?: unknown, success = true) =>
      handlePiRpcResponse({
        payload: { sessionId: "sid-1", command, data, success },
        sessionId: "sid-1",
        dispatch: vi.fn(),
        setters,
        setRpcCommands: vi.fn(),
      });
    handle("set_thinking_level");
    expect(setters.setCurrentThinkingLevel).not.toHaveBeenCalled();
    expect(refreshPiRpcSessionSnapshot).toHaveBeenCalledWith("sid-1");
    handle("cycle_thinking_level", { level: "off" });
    expect(setters.setCurrentThinkingLevel).toHaveBeenLastCalledWith("off");
    handle("cycle_model", { model: { provider: "p", id: "no-reasoning" }, thinkingLevel: "off" });
    expect(setters.setCurrentModel).toHaveBeenLastCalledWith("p/no-reasoning", null);
    expect(setters.setCurrentThinkingLevel).toHaveBeenLastCalledWith("off");
    vi.mocked(refreshPiRpcSessionSnapshot).mockClear();
    handle("set_thinking_level", undefined, false);
    expect(refreshPiRpcSessionSnapshot).not.toHaveBeenCalled();
  });

  it("ingests only nested current-model capacity, clears missing/invalid metadata and preserves failed commands", () => {
    const setters = makeSetters();
    const handle = (command: string, data?: unknown, success = true) =>
      handlePiRpcResponse({
        payload: { sessionId: "sid-1", command, data, success },
        sessionId: "sid-1",
        dispatch: vi.fn(),
        setters,
        setRpcCommands: vi.fn(),
      });
    handle("get_state", {
      model: { provider: "p", id: "A", contextWindow: 200000 },
      contextWindow: 999,
    });
    expect(setters.setCurrentModel).toHaveBeenLastCalledWith("p/A", 200000);
    handle("set_model", { provider: "p", id: "B", contextWindow: 1000000 });
    expect(setters.setCurrentModel).toHaveBeenLastCalledWith("p/B", 1000000);
    handle("cycle_model", {
      model: { provider: "p", id: "C", contextWindow: 128000 },
      thinkingLevel: "high",
    });
    expect(setters.setCurrentModel).toHaveBeenLastCalledWith("p/C", 128000);
    for (const contextWindow of [undefined, null, "200000", 0, -1, 1.5, NaN, Infinity]) {
      handle("get_state", { model: { provider: "p", id: "C", contextWindow } });
      expect(setters.setCurrentModel).toHaveBeenLastCalledWith("p/C", null);
    }
    handle("set_model", { provider: "p", id: "unknown" });
    expect(setters.setCurrentModel).toHaveBeenLastCalledWith("p/unknown", null);
    handle("get_state", { contextWindow: 200000 });
    expect(setters.setCurrentModel).toHaveBeenLastCalledWith(null, null);
    vi.mocked(setters.setCurrentModel).mockClear();
    handle("set_model", { provider: "p", id: "failed", contextWindow: 200000 }, false);
    expect(setters.setCurrentModel).not.toHaveBeenCalled();
    for (const command of ["resume_session", "switch_session", "new_session", "clone", "fork"]) {
      handle(command);
      expect(setters.setCurrentModel).toHaveBeenLastCalledWith(null, null);
    }
  });

  it("handles available models, sessions, settings, and session tree payloads", () => {
    const setters = makeSetters();
    handlePiRpcResponse({
      payload: {
        sessionId: "sid-1",
        command: "get_available_models",
        data: { models: [{ provider: "openai", id: "gpt-5" }] },
      },
      sessionId: "sid-1",
      dispatch: vi.fn(),
      setters,
      setRpcCommands: vi.fn(),
    });
    expect(setters.setAvailableModels).toHaveBeenCalledWith([{ provider: "openai", id: "gpt-5" }]);

    handlePiRpcResponse({
      payload: {
        sessionId: "sid-1",
        command: "list_sessions",
        data: { sessions: [{ id: "s2", path: "/tmp/s2", label: "two", timestamp: "now" }] },
      },
      sessionId: "sid-1",
      dispatch: vi.fn(),
      setters,
      setRpcCommands: vi.fn(),
    });
    expect(setters.setResumeSessions).toHaveBeenCalledWith([
      { id: "s2", path: "/tmp/s2", label: "two", timestamp: "now" },
    ]);

    handlePiRpcResponse({
      payload: {
        sessionId: "sid-1",
        command: "get_settings",
        data: { settings: { autoRetry: true, thinkingLevel: " high " } },
      },
      sessionId: "sid-1",
      dispatch: vi.fn(),
      setters,
      setRpcCommands: vi.fn(),
    });
    expect(setters.setSettingsData).toHaveBeenCalledWith({
      autoRetry: true,
      thinkingLevel: " high ",
    });
    expect(setters.setCurrentThinkingLevel).not.toHaveBeenCalled();

    handlePiRpcResponse({
      payload: {
        sessionId: "sid-1",
        command: "get_session_tree",
        data: {
          entries: [
            {
              id: "m1",
              parentId: null,
              type: "message",
              role: "user",
              text: "hi",
              isCurrent: true,
            },
          ],
        },
      },
      sessionId: "sid-1",
      dispatch: vi.fn(),
      setters,
      setRpcCommands: vi.fn(),
    });
    expect(setters.setTreeEntries).toHaveBeenCalled();
  });

  it("handles resume/switch/new session flows and stats/compact/clone branches", () => {
    const setters = makeSetters();
    const dispatch = vi.fn();

    for (const command of ["resume_session", "switch_session", "new_session"]) {
      handlePiRpcResponse({
        payload: { sessionId: "sid-1", command, data: {} },
        sessionId: "sid-1",
        dispatch,
        setters,
        setRpcCommands: vi.fn(),
      });
    }

    expect(dispatch).toHaveBeenCalledWith(
      clearActivity({ sessionId: "sid-1", identityChanged: true }),
    );
    expect(dispatch).toHaveBeenCalledWith(sessionActivityIdentityChanged("sid-1"));
    expect(dispatch).toHaveBeenCalledWith(turnIdle("sid-1"));
    expect(setters.setInputText).toHaveBeenCalledWith("");
    expect(setters.prepareSessionNameChange).toHaveBeenCalledTimes(3);
    expect(setters.inputRef.current?.focus).toHaveBeenCalled();

    handlePiRpcResponse({
      payload: {
        sessionId: "sid-1",
        command: "get_session_stats",
        data: { cost: 2.5, contextUsage: { percent: 40 }, assistantMessages: 9 },
      },
      sessionId: "sid-1",
      dispatch,
      setters,
      setRpcCommands: vi.fn(),
    });
    expect(setters.setSessionCost).toHaveBeenCalledWith(2.5);
    expect(setters.setContextPct).toHaveBeenCalledWith(40);
    expect(setters.setTurnCount).toHaveBeenCalledWith(9);

    handlePiRpcResponse({
      payload: {
        sessionId: "sid-1",
        command: "set_setting",
        data: { key: "thinkingLevel", value: "medium" },
      },
      sessionId: "sid-1",
      dispatch,
      setters,
      setRpcCommands: vi.fn(),
    });
    expect(setters.setSettingsData).toHaveBeenCalledWith(expect.any(Function));
    expect(setters.setCurrentThinkingLevel).not.toHaveBeenCalled();
    expect(refreshPiRpcSessionSnapshot).toHaveBeenCalledWith("sid-1");
    expect(refreshPiRpcCommands).toHaveBeenCalledWith("sid-1");

    handlePiRpcResponse({
      payload: { sessionId: "sid-1", command: "clone", data: {} },
      sessionId: "sid-1",
      dispatch,
      setters,
      setRpcCommands: vi.fn(),
    });
    expect(dispatch).toHaveBeenCalledWith(
      clearActivity({ sessionId: "sid-1", identityChanged: true }),
    );

    vi.mocked(refreshPiRpcSessionSnapshot).mockClear();
    vi.mocked(setters.setIsCompacting).mockClear();
    handlePiRpcResponse({
      payload: { sessionId: "sid-1", command: "compact", data: {} },
      sessionId: "sid-1",
      dispatch,
      setters,
      setRpcCommands: vi.fn(),
    });
    // Uncorrelated old command replies cannot clear a newer compaction.
    expect(setters.setIsCompacting).not.toHaveBeenCalled();
    expect(refreshPiRpcSessionSnapshot).not.toHaveBeenCalled();
  });
});
