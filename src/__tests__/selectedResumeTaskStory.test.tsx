import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PiSessionShellProvider } from "../surfaces/PiSessionPanel";
import { usePiSessionShell } from "../features/session-launch/hooks/usePiSessionShell";
import { TaskCockpitPane } from "../features/cockpit/ui/TaskCockpitPane";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import {
  processTaskActivatedForLivePiRpcSession,
  refreshCockpitContentForTouchedFiles,
} from "../store/thunks/harnessThunks";
import { handlePiRpcResponse } from "../features/session-events/application/response";
import { createSessionRoutingState } from "../features/session-events/application/contracts";
import {
  sessionCompactionCountReceived,
  sessionUserMessageCountReceived,
} from "../features/session-interaction/state/piRpcSlice";
import { CockpitCallStatistics } from "../features/cockpit/ui/CockpitCallStatistics";
import { useAppSelector } from "../store/hooks";
import { createSessionFacts } from "../features/session-events/events/factsAdapter";
import type { PiRpcActivityEntry, PiSessionHistory } from "../shared/piActivity";
import type { PiSessionLaunchIdentity } from "../shared/piSessionIdentity";
import { piRpcUpdateSessionShellContext } from "../services/piRpc";
import { createTestStore, makeWorkspaceSummary } from "./factories/index";
import type { RootState } from "../store/store";
import { installResizeObserverMock, renderWithProviders } from "./test-utils";

const io = vi.hoisted(() => ({
  start: vi.fn(),
  history: vi.fn(),
  scan: vi.fn(),
  read: vi.fn(),
  raw: vi.fn(),
}));
vi.mock("../services/piRpc", async (original) => ({
  ...(await original<typeof import("../services/piRpc")>()),
  piRpcStartSession: (...args: unknown[]) => io.start(...args),
  piRpcCloseSession: vi.fn(async () => undefined),
  piRpcLoadSessionActivity: (...args: unknown[]) => io.history(...args),
  piRpcUpdateSessionShellContext: vi.fn(async () => undefined),
  piRpcSendRaw: (...args: unknown[]) => io.raw(...args),
  piRpcSendRawAndWaitForResponsePayload: vi.fn(async (sessionId: string, json: string) => ({
    sessionId,
    command: JSON.parse(json).type,
    success: true,
    data:
      JSON.parse(json).type === "get_available_thinking_levels"
        ? { levels: ["off", "medium"] }
        : {
            model: { provider: "fixture", id: "saved" },
            thinkingLevel: "off",
          },
  })),
  piRpcGetAvailableModelsSnapshot: vi.fn(async () => ({ models: [] })),
  piRpcGetSettingsSnapshot: vi.fn(async () => ({ settings: {} })),
}));
vi.mock("../services/workspace", () => ({
  getPivanWorktreeRootInfo: vi.fn(async () => ({ root: "/app/worktrees" })),
  scanCurrentWorkspace: () => io.scan(),
  readWorkspaceFile: (path: string) => io.read(path),
}));
vi.mock("../services/devBridgeEvents", () => ({ onDevBridgeCommand: vi.fn(async () => () => {}) }));
vi.mock("../hooks/usePiRpcEvents", () => ({
  usePiRpcEvents: (...args: unknown[]) => (args[5] as (() => void) | undefined)?.(),
}));

const taskPath = "/ws/epics/E0005-pivan/T1182-sanitized-work";
const workspace = makeWorkspaceSummary({
  root: "/ws",
  epics: [
    {
      id: "E0005",
      slug: "pivan",
      path: "/ws/epics/E0005-pivan",
      statusText: "Active",
      tasks: [
        {
          id: "T1182",
          slug: "sanitized-work",
          path: taskPath,
          hasChecklist: true,
          statusText: "In progress",
          progressText: "",
          progressPercent: 0,
          lock: null,
        },
      ],
    },
  ],
});
const saved = {
  id: "saved-T1182",
  path: "/sessions/T1182-sanitized-work.jsonl",
  label: "T1182 sanitized work",
  timestamp: "",
};
const entries: PiRpcActivityEntry[] = [
  { type: "user-input", text: `Work on ${taskPath}`, ts: 1000 },
  { type: "text", delta: "Before recorded edits", ts: 1001 },
  {
    type: "tool-use",
    id: "nested",
    name: "edit",
    input: { path: `${taskPath}/checklist.md`, edits: [{ oldText: "pending", newText: "done" }] },
    ts: 1002,
  },
  {
    type: "tool-result",
    toolUseId: "nested",
    toolName: "edit",
    content: "ok",
    isError: false,
    ts: 1003,
    diffPayload: {
      before: "exact pending",
      after: "exact done",
      source: "pi-rpc-tool-result-diff",
    },
  },
  { type: "user-input", text: "Continue", ts: 2000 },
  {
    type: "tool-use",
    id: "write",
    name: "write",
    input: {
      path: "scratch.noindex/E0005/T1182/result.txt",
      content: "Long sanitized content\n".repeat(200),
    },
    ts: 2001,
  },
  {
    type: "tool-result",
    toolUseId: "write",
    toolName: "write",
    content: "ok",
    isError: false,
    ts: 2002,
  },
  { type: "text", delta: "After recorded edits", ts: 2003 },
];

function resumedToolResults(state: RootState) {
  return Object.values(state.piRpc.sessions)
    .flatMap((session) => session.activityLog)
    .filter((entry) => entry.type === "tool-result");
}

function Launcher({
  resumeSession = saved,
  launchIdentity,
}: {
  resumeSession?: typeof saved;
  launchIdentity?: PiSessionLaunchIdentity;
}) {
  const { openPiSession, closePiSession, tabs } = usePiSessionShell();
  return (
    <>
      <button onClick={() => openPiSession({ showCockpit: true, resumeSession, launchIdentity })}>
        Resume saved
      </button>
      <button
        onClick={() => {
          if (tabs[0]) void closePiSession(tabs[0].sessionId);
        }}
      >
        Close saved
      </button>
      <TaskCockpitPane />
    </>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  installResizeObserverMock();
  io.start.mockResolvedValue(42);
  io.history.mockResolvedValue({ sessionPath: saved.path, entries });
  io.scan.mockResolvedValue(workspace);
  io.read.mockImplementation(async (path: string) =>
    path.endsWith("checklist.md")
      ? "# Sanitized task\n\n## Phases\n\n### Work\n- [ ] Work item"
      : "Sanitized artifact",
  );
});

describe("task-associated selected Resume through the real shell", () => {
  it.each(["launch identity", "saved display type"] as const)(
    "does not attach a task or its shell context to an epic assistant identified by %s",
    async (identity) => {
      const store = createTestStore();
      store.dispatch(workspaceLoaded(workspace));
      const label = "Code analytics";
      const resumeSession = { ...saved, label };
      const history: PiSessionHistory = { sessionPath: saved.path, entries };
      if (identity === "saved display type") {
        history.savedEpicGrouping = { workspaceRoot: "/ws", epicId: "E0005", displayType: "epic" };
      }
      io.history.mockResolvedValue(history);
      io.raw.mockResolvedValue(undefined);
      renderWithProviders(
        <PiSessionShellProvider>
          <Launcher
            resumeSession={resumeSession}
            launchIdentity={
              identity === "launch identity" ? { role: "epic", epicId: "E0005" } : undefined
            }
          />
        </PiSessionShellProvider>,
        { store },
      );
      fireEvent.click(screen.getByRole("button", { name: "Resume saved" }));
      await waitFor(() =>
        expect(io.raw.mock.calls.some(([, json]) => JSON.parse(json).type === "get_messages")).toBe(
          true,
        ),
      );
      expect(resumedToolResults(store.getState())).toHaveLength(2);
      expect(store.getState().sessions.byId[42]?.taskPath ?? null).toBeNull();
      expect(piRpcUpdateSessionShellContext).not.toHaveBeenCalled();
      expect(io.read).toHaveBeenCalledWith("/ws/epics/E0005-pivan/trace.md");
      expect(io.read.mock.calls.some(([path]) => path.startsWith(`${taskPath}/`))).toBe(false);
    },
  );

  it("refreshes authoritative saved counters after selected restoration before any input", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));
    const routing = createSessionRoutingState();
    const restoringAtStats: boolean[] = [];
    io.raw.mockImplementation(async (sessionId: string, json: string) => {
      const request = JSON.parse(json);
      if (request.type === "get_session_stats")
        restoringAtStats.push(
          Boolean(store.getState().piRpc.sessions[sessionId]?.isRestoringSession),
        );
      handlePiRpcResponse({
        payload: {
          sessionId,
          command: request.type,
          responseId: request.id,
          success: true,
          data: {
            sessionId: saved.id,
            sessionFile: saved.path,
            sessionCompactionCount: 2,
            sessionUserMessageCount: 4,
          },
        },
        sessionId,
        state: routing,
        facts: createSessionFacts(store.dispatch),
        present: (fact) => {
          if (fact.kind === "sessionCompactionCount")
            store.dispatch(
              sessionCompactionCountReceived({
                sessionId,
                sessionPath: fact.sessionPath,
                sessionCompactionCount: fact.value,
              }),
            );
          if (fact.kind === "sessionUserMessageCount")
            store.dispatch(
              sessionUserMessageCountReceived({
                sessionId,
                sessionPath: fact.sessionPath,
                sessionUserMessageCount: fact.value,
              }),
            );
        },
        effects: { refreshSnapshot: vi.fn(), refreshCommands: vi.fn() },
      });
    });
    function Counters() {
      const session = useAppSelector((state) => Object.values(state.piRpc.sessions)[0]);
      return (
        <CockpitCallStatistics
          compactionCount={session?.sessionCompactionCount}
          userMessageCount={session?.sessionUserMessageCount}
        />
      );
    }
    renderWithProviders(
      <PiSessionShellProvider>
        <Launcher />
        <Counters />
      </PiSessionShellProvider>,
      { store },
    );
    fireEvent.click(screen.getByRole("button", { name: "Resume saved" }));
    await waitFor(() =>
      expect(screen.getByText("Operator replies").parentElement).toHaveTextContent(
        "Operator replies3",
      ),
    );
    expect(screen.getByText("Compactions").parentElement).toHaveTextContent("Compactions2");
    expect(restoringAtStats).toContain(false);
    expect(io.raw.mock.calls.every(([, json]) => JSON.parse(json).type !== "prompt")).toBe(true);
  });
  it.each(["workspace scan", "checklist read"])(
    "publishes recorded history while inferred-task %s is pending",
    async (pendingStage) => {
      const store = createTestStore();
      store.dispatch(workspaceLoaded(workspace));
      let release!: (content: string) => void;
      const pendingChecklist = new Promise<string>((resolve) => {
        release = resolve;
      });
      let releaseWorkspace!: (value: typeof workspace) => void;
      const pendingWorkspace = new Promise<typeof workspace>((resolve) => {
        releaseWorkspace = resolve;
      });
      if (pendingStage === "workspace scan") io.scan.mockReturnValue(pendingWorkspace);
      else
        io.read.mockImplementation(async (path: string) =>
          path.endsWith("checklist.md") ? pendingChecklist : "Sanitized artifact",
        );
      io.raw.mockResolvedValue(undefined);
      renderWithProviders(
        <PiSessionShellProvider>
          <Launcher />
        </PiSessionShellProvider>,
        { store },
      );
      fireEvent.click(screen.getByRole("button", { name: "Resume saved" }));
      await waitFor(() =>
        pendingStage === "workspace scan"
          ? expect(io.scan).toHaveBeenCalled()
          : expect(io.read).toHaveBeenCalledWith(`${taskPath}/checklist.md`),
      );
      try {
        expect(resumedToolResults(store.getState())).toHaveLength(2);
        expect(screen.queryByRole("button", { name: /^Diff/ })).not.toBeInTheDocument();
        expect(io.raw.mock.calls.some(([, json]) => JSON.parse(json).type === "prompt")).toBe(
          false,
        );
      } finally {
        await act(async () => {
          releaseWorkspace(workspace);
          release("# Sanitized task");
        });
      }
      await waitFor(() =>
        expect(io.raw.mock.calls.some(([, json]) => JSON.parse(json).type === "get_messages")).toBe(
          true,
        ),
      );
      expect(resumedToolResults(store.getState())).toHaveLength(2);
    },
  );

  it("does not resurrect closed session facts when history IO completes late", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));
    let release!: (history: { sessionPath: string; entries: PiRpcActivityEntry[] }) => void;
    io.history.mockReturnValue(
      new Promise((resolve) => {
        release = resolve;
      }),
    );
    io.raw.mockResolvedValue(undefined);
    renderWithProviders(
      <PiSessionShellProvider>
        <Launcher />
      </PiSessionShellProvider>,
      { store },
    );
    fireEvent.click(screen.getByRole("button", { name: "Resume saved" }));
    await waitFor(() => expect(io.history).toHaveBeenCalledWith(saved.path));
    const callsBeforeClose = io.raw.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Close saved" }));
    await act(async () => release({ sessionPath: saved.path, entries }));
    expect(store.getState().harness.piRpcSessionIds).toEqual([]);
    expect(store.getState().piRpc.sessions).toEqual({});
    expect(io.scan).not.toHaveBeenCalled();
    expect(io.raw).toHaveBeenCalledTimes(callsBeforeClose);
    expect(io.raw.mock.calls.every(([, json]) => JSON.parse(json).type === "get_settings")).toBe(
      true,
    );
  });

  it("does not resurrect published history after closing during pending artifact IO", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));
    let release!: (content: string) => void;
    const pending = new Promise<string>((resolve) => {
      release = resolve;
    });
    io.read.mockImplementation(async () => pending);
    io.raw.mockResolvedValue(undefined);
    renderWithProviders(
      <PiSessionShellProvider>
        <Launcher />
      </PiSessionShellProvider>,
      { store },
    );
    fireEvent.click(screen.getByRole("button", { name: "Resume saved" }));
    await waitFor(() => expect(io.read).toHaveBeenCalled());
    expect(resumedToolResults(store.getState())).toHaveLength(2);
    const callsBeforeClose = io.raw.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Close saved" }));
    await act(async () => release("Late old task artifact"));
    expect(store.getState().sessions.byId[42]).toBeUndefined();
    expect(io.raw).toHaveBeenCalledTimes(callsBeforeClose);
    expect(io.raw.mock.calls.every(([, json]) => JSON.parse(json).type === "get_settings")).toBe(
      true,
    );
  });

  it("restores resumed tool results with inline diffs before a prompt, surviving startup and artifact/task refresh", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));
    io.raw.mockImplementation(async (sessionId: string, json: string) => {
      const command: string = JSON.parse(json).type;
      handlePiRpcResponse({
        payload: {
          sessionId,
          command,
          success: true,
          data:
            command === "get_state"
              ? { sessionFile: saved.path, sessionName: saved.label, isStreaming: false }
              : { messages: [] },
        },
        sessionId,
        facts: createSessionFacts(store.dispatch),
        present: vi.fn(),
        effects: { refreshSnapshot: vi.fn(), refreshCommands: vi.fn() },
      });
    });
    renderWithProviders(
      <PiSessionShellProvider>
        <Launcher />
      </PiSessionShellProvider>,
      { store },
    );
    fireEvent.click(screen.getByRole("button", { name: "Resume saved" }));
    await waitFor(() =>
      expect(io.raw.mock.calls.some(([, json]) => JSON.parse(json).type === "get_messages")).toBe(
        true,
      ),
    );
    expect(io.start).toHaveBeenCalledWith(expect.any(String), undefined, {
      sessionPath: saved.path,
      sessionContext: null,
    });
    expect(store.getState().sessions.byId[42].taskPath).toBe(taskPath);
    expect(io.read).toHaveBeenCalledWith(`${taskPath}/checklist.md`);
    expect(resumedToolResults(store.getState())).toHaveLength(2);
    expect(screen.queryByRole("button", { name: /^Diff/ })).not.toBeInTheDocument();
    await act(async () => {
      await store
        .dispatch(
          refreshCockpitContentForTouchedFiles({
            sessionId: 42,
            filePaths: [`${taskPath}/checklist.md`],
          }),
        )
        .unwrap();
      await store
        .dispatch(processTaskActivatedForLivePiRpcSession({ sessionId: 42, taskPath }))
        .unwrap();
    });
    expect(resumedToolResults(store.getState())).toEqual([
      expect.objectContaining({
        toolUseId: "nested",
        diffPayload: expect.objectContaining({ before: "exact pending", after: "exact done" }),
      }),
      expect.objectContaining({ toolUseId: "write" }),
    ]);
    expect(io.raw.mock.calls.every(([, json]) => JSON.parse(json).type !== "prompt")).toBe(true);
  });
});
