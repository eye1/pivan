import { describe, expect, it, vi } from "vitest";
import { mergeCommands, type CommandEntry } from "../shared/pi";
import { rememberToolInfo, takeToolInfo } from "../features/session-events/domain/toolMetadata";
import { handlePiRpcResponse } from "./factories/sessionEventAdapterHarness";
import { createPiRpcEventRouter } from "./factories/sessionEventAdapterHarness";
import {
  processGuidedTaskCreationEvidence,
  processPiRpcFileEdited,
} from "../store/thunks/harnessThunks";
import type { PiRpcEventSetters } from "../hooks/usePiRpcEvents";
import {
  sessionConnected,
  textReceived,
  turnRunning,
} from "../features/session-interaction/state/piRpcSlice";
import { agentBusy } from "../store/slices/harnessSlice";
import {
  compactionLabel,
  piRpcDiffRecordSessionId,
  resolvePiRpcCockpitSessionId,
  shouldHandlePiRpcSessionEvent,
} from "../features/session-events/domain/routing";

vi.mock("../services/piRpcRefresh", () => ({
  refreshPiRpcCommands: vi.fn(),
  refreshPiRpcSessionSnapshot: vi.fn(),
  refreshPiRpcStats: vi.fn(),
  refreshPiRpcState: vi.fn(),
  probePiRpcState: vi.fn(() => ({ requestId: "probe", sent: Promise.resolve() })),
  refreshPiRpcSettings: vi.fn(),
}));

vi.mock("../store/thunks/harnessThunks", () => ({
  processGuidedTaskCreationEvidence: vi.fn((payload) => ({
    type: "harness/processGuidedTaskCreationEvidence/mock",
    payload,
  })),
  processPiRpcFileEdited: vi.fn((payload) => ({
    type: "harness/processPiRpcFileEdited/mock",
    payload,
  })),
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
    inputRef: { current: null },
  };
}

const builtins: CommandEntry[] = [
  { name: "compact", description: "Compact", source: "builtin" },
  { name: "fork", description: "Fork", source: "builtin" },
  { name: "model", description: "Model", source: "builtin" },
];

describe("Pi RPC command-source helpers", () => {
  it("normalizes RPC commands with stable defaults through response routing", () => {
    let rpcCommands: CommandEntry[] = [];
    handlePiRpcResponse({
      payload: {
        sessionId: "s1",
        command: "get_commands",
        data: { commands: [{ name: "browse" }, { name: "fork", description: "RPC fork" }] },
      },
      sessionId: "s1",
      dispatch: vi.fn(),
      setters: makeSetters(),
      setRpcCommands: (commands) => {
        rpcCommands = commands;
      },
    });

    expect(rpcCommands).toEqual([
      { name: "browse", description: "", source: "" },
      { name: "fork", description: "RPC fork", source: "" },
    ]);
  });

  it("derives the same merged commands when workspace commands arrive before or after RPC commands", () => {
    const workspaceCommands = [
      { name: "rh-task", description: "Task workflow", source: "agent-command" },
    ];
    const rpcPayload = {
      sessionId: "s1",
      command: "get_commands",
      data: { commands: [{ name: "browse", description: "Browse", source: "rpc" }] },
    };

    let rpcFirst: CommandEntry[] = [];
    handlePiRpcResponse({
      payload: rpcPayload,
      sessionId: "s1",
      dispatch: vi.fn(),
      setters: makeSetters(),
      setRpcCommands: (commands) => {
        rpcFirst = commands;
      },
    });
    const afterRpcThenWorkspace = mergeCommands(builtins, rpcFirst, workspaceCommands);

    let rpcSecond: CommandEntry[] = [];
    const beforeRpcThenAfter = mergeCommands(builtins, rpcSecond, workspaceCommands);
    handlePiRpcResponse({
      payload: rpcPayload,
      sessionId: "s1",
      dispatch: vi.fn(),
      setters: makeSetters(),
      setRpcCommands: (commands) => {
        rpcSecond = commands;
      },
    });
    const afterWorkspaceThenRpc = mergeCommands(builtins, rpcSecond, workspaceCommands);

    expect(beforeRpcThenAfter.map((command) => command.name)).toEqual([
      "compact",
      "fork",
      "model",
      "rh-task",
    ]);
    expect(afterRpcThenWorkspace).toEqual(afterWorkspaceThenRpc);
    expect(afterWorkspaceThenRpc.map((command) => command.name)).toEqual([
      "browse",
      "compact",
      "fork",
      "model",
      "rh-task",
    ]);
  });

  it("deduplicates by command name with priority agent-command over rpc over builtin", () => {
    const merged = mergeCommands(
      builtins,
      [{ name: "fork", description: "RPC fork", source: "rpc" }],
      [{ name: "fork", description: "Workspace fork", source: "agent-command" }],
    );

    expect(merged.filter((command) => command.name === "fork")).toEqual([
      { name: "fork", description: "Workspace fork", source: "agent-command" },
    ]);
  });
});

describe("Pi RPC event routing helpers", () => {
  it("filters payloads to the active uncancelled session", () => {
    expect(
      shouldHandlePiRpcSessionEvent({
        cancelled: false,
        payloadSessionId: "sid-1",
        activeSessionId: "sid-1",
      }),
    ).toBe(true);
    expect(
      shouldHandlePiRpcSessionEvent({
        cancelled: true,
        payloadSessionId: "sid-1",
        activeSessionId: "sid-1",
      }),
    ).toBe(false);
    expect(
      shouldHandlePiRpcSessionEvent({
        cancelled: false,
        payloadSessionId: "sid-2",
        activeSessionId: "sid-1",
      }),
    ).toBe(false);
  });

  it("routes cockpit-scoped events only to matching cockpit sessions", () => {
    expect(resolvePiRpcCockpitSessionId({ cockpitSessionId: 7 })).toBe(7);
    expect(resolvePiRpcCockpitSessionId({ cockpitSessionId: null })).toBeNull();
    expect(
      resolvePiRpcCockpitSessionId({ cockpitSessionId: null, payloadCockpitSessionId: 8 }),
    ).toBe(8);
    expect(
      resolvePiRpcCockpitSessionId({ cockpitSessionId: 7, payloadCockpitSessionId: 8 }),
    ).toBeNull();
    expect(resolvePiRpcCockpitSessionId({ cockpitSessionId: 7, payloadCockpitSessionId: 7 })).toBe(
      7,
    );
    expect(piRpcDiffRecordSessionId(null)).toBe(-1);
  });

  it("keeps compaction labels stable for event handlers", () => {
    expect(compactionLabel("manual")).toBe("Compacting context...");
    expect(compactionLabel("overflow")).toBe("Context overflow detected, Auto-compacting...");
    expect(compactionLabel("other")).toBe("Auto-compacting...");
  });
});

describe("Pi RPC event router", () => {
  it("keeps create-task-stub command metadata through sparse tool output updates", () => {
    vi.mocked(processGuidedTaskCreationEvidence).mockClear();
    const dispatch = vi.fn();
    const router = createPiRpcEventRouter({
      sessionId: "guided-create-task-20260901-101400Z",
      cockpitSessionId: 12,
      workspaceRoot: "/workspace",
      isCancelled: () => false,
      pendingPromptPreviewRef: { current: null },
      dispatch: dispatch as never,
      setters: makeSetters(),
      runGitSync: vi.fn(),
      setRpcCommands: vi.fn(),
      setWorkspaceCommands: vi.fn(),
    });
    const toolInput = {
      command:
        'pivan-harness create-task-stub epics/E0005-pivan cockpit-metadata-retention --title "Cockpit metadata retention" --json',
    };
    const resultContent = JSON.stringify({
      task_id: "T0842",
      task_dir: "/workspace/epics/E0005-pivan/T0842-cockpit-task-git-state-tab",
      version: null,
      version_dir: "/workspace/epics/E0005-pivan/T0842-cockpit-task-git-state-tab",
      commit: "a".repeat(40),
      push_status: "pushed",
    });

    router.handleToolUse({
      sessionId: "guided-create-task-20260901-101400Z",
      id: "tool-bash",
      name: "functions.bash",
      input: toolInput,
    });
    router.handleToolOutputUpdate({
      sessionId: "guided-create-task-20260901-101400Z",
      toolUseId: "tool-bash",
      partialResult: { content: [{ type: "text", text: "creating task..." }] },
    });
    router.handleToolResult({
      sessionId: "guided-create-task-20260901-101400Z",
      cockpitSessionId: 12,
      toolUseId: "tool-bash",
      content: resultContent,
      isError: false,
    });

    expect(processGuidedTaskCreationEvidence).toHaveBeenCalledWith({
      sessionId: 12,
      rpcSessionId: "guided-create-task-20260901-101400Z",
      toolName: "functions.bash",
      toolInput,
      resultContent,
      isError: false,
    });
  });

  it("forwards parsed inferred Bash reads only for successful results", () => {
    const dispatch = vi.fn();
    const router = createPiRpcEventRouter({
      sessionId: "sid-reads",
      cockpitSessionId: 3,
      workspaceRoot: "/workspace",
      isCancelled: () => false,
      pendingPromptPreviewRef: { current: null },
      dispatch: dispatch as never,
      setters: makeSetters(),
      runGitSync: vi.fn(),
      setRpcCommands: vi.fn(),
      setWorkspaceCommands: vi.fn(),
    });
    const read = {
      path: "/w/a.ts",
      command: "sed",
      startLine: 1,
      endLine: 2,
      bytes: 6,
      lines: 2,
    };
    const ended = () =>
      dispatch.mock.calls
        .map(([action]) => action)
        .filter((action) => action.type === "piRpc/toolUseEnded")
        .map((action) => action.payload.inferredReads);
    for (const [toolUseId, isError, inferredReads] of [
      ["ok", false, [read]],
      ["failed", true, [read]],
      ["malformed", false, [{ ...read, path: "relative" }]],
    ] as const) {
      router.handleToolUse({ sessionId: "sid-reads", id: toolUseId, name: "bash", input: {} });
      router.handleToolResult({
        sessionId: "sid-reads",
        toolUseId,
        content: "x",
        isError,
        inferredReads,
      });
    }
    expect(ended()).toEqual([[read], undefined, undefined]);
  });

  it("routes backend-scoped file edits before the local cockpit tab id prop is hydrated", () => {
    const dispatch = vi.fn();
    const router = createPiRpcEventRouter({
      sessionId: "sid-1",
      cockpitSessionId: null,
      workspaceRoot: "/workspace",
      isCancelled: () => false,
      pendingPromptPreviewRef: { current: null },
      dispatch: dispatch as never,
      setters: makeSetters(),
      runGitSync: vi.fn(),
      setRpcCommands: vi.fn(),
      setWorkspaceCommands: vi.fn(),
    });

    const diffPayload = {
      before: "",
      after: "LIVE_WRITE_T814_OK\n",
      source: "pi-rpc" as const,
      toolCallId: "tool-write",
      toolName: "write",
      hunks: [],
    };

    router.handleFileEdited({
      sessionId: "sid-1",
      cockpitSessionId: 9,
      toolUseId: "tool-write",
      name: "write",
      filePath: "/workspace/tmp/T0814-live-write-smoke.txt",
      diffPayload,
    });

    expect(processPiRpcFileEdited).toHaveBeenCalledWith({
      sessionId: 9,
      filePath: "/workspace/tmp/T0814-live-write-smoke.txt",
      diffPayload,
      rpcSessionId: "sid-1",
      toolCallId: "tool-write",
      toolName: "write",
    });
    expect(dispatch).toHaveBeenCalledWith({
      type: "harness/processPiRpcFileEdited/mock",
      payload: {
        sessionId: 9,
        filePath: "/workspace/tmp/T0814-live-write-smoke.txt",
        diffPayload,
        rpcSessionId: "sid-1",
        toolCallId: "tool-write",
        toolName: "write",
      },
    });
  });

  it("routes active-session connection and streaming events through explicit dependencies", () => {
    const dispatch = vi.fn();
    const runGitSync = vi.fn();
    const pendingPromptRef = { current: "prompt preview" };
    const router = createPiRpcEventRouter({
      sessionId: "sid-1",
      cockpitSessionId: 4,
      isCancelled: () => false,
      pendingPromptPreviewRef: pendingPromptRef,
      dispatch: dispatch as never,
      setters: makeSetters(),
      runGitSync,
      setRpcCommands: vi.fn(),
      setWorkspaceCommands: vi.fn(),
    });

    router.handleStatus({ sessionId: "sid-2", status: "connected" });
    expect(dispatch).not.toHaveBeenCalled();

    router.handleStatus({ sessionId: "sid-1", status: "connected" });
    router.handleText({ sessionId: "sid-1", delta: "hello" });
    router.handleText({ sessionId: "sid-1", delta: " again" });

    expect(dispatch).toHaveBeenCalledWith(sessionConnected("sid-1"));
    expect(runGitSync).toHaveBeenCalledWith("start");
    expect(dispatch).toHaveBeenCalledWith(turnRunning("sid-1"));
    expect(dispatch).toHaveBeenCalledWith(
      agentBusy({ sessionId: 4, now: expect.any(Number), note: "prompt preview" }),
    );
    expect(dispatch).toHaveBeenCalledWith(textReceived({ sessionId: "sid-1", delta: "hello" }));
    expect(dispatch).toHaveBeenCalledWith(textReceived({ sessionId: "sid-1", delta: " again" }));
    expect(
      dispatch.mock.calls.filter(([action]) => action.type === turnRunning("sid-1").type),
    ).toHaveLength(1);
    expect(pendingPromptRef.current).toBeNull();
  });
});

describe("Pi RPC tool metadata helpers", () => {
  it("preserves bash command metadata across sparse partial-output updates", () => {
    const toolInfoById = new Map<string, { name: string; input: unknown; filePath?: string }>();
    const commandInput = {
      command:
        'pivan-harness create-task-stub epics/E0005-pivan cockpit-metadata-retention --title "Cockpit metadata retention" --json',
    };

    rememberToolInfo(toolInfoById, {
      id: "tool-bash",
      name: "bash",
      input: commandInput,
    });
    rememberToolInfo(toolInfoById, {
      id: "tool-bash",
      name: "tool",
      input: undefined,
    });

    expect(takeToolInfo(toolInfoById, "tool-bash")).toEqual({
      name: "bash",
      input: commandInput,
    });
  });

  it("keeps interleaved tool metadata keyed by tool-use id", () => {
    const toolInfoById = new Map<string, { name: string; input: unknown; filePath?: string }>();

    rememberToolInfo(toolInfoById, {
      id: "tool-write",
      name: "write",
      input: { file_path: "src/a.ts", content: "one" },
    });
    rememberToolInfo(toolInfoById, {
      id: "tool-bash",
      name: "bash",
      input: { command: "npm test" },
    });

    expect(takeToolInfo(toolInfoById, "tool-write")).toEqual({
      name: "write",
      input: { file_path: "src/a.ts", content: "one" },
      filePath: "src/a.ts",
    });
    expect(takeToolInfo(toolInfoById, "tool-bash")).toEqual({
      name: "bash",
      input: { command: "npm test" },
    });
    expect(toolInfoById.size).toBe(0);
  });
});
