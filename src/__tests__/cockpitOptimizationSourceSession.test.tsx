import { act, cleanup, waitFor } from "@testing-library/react";
import { useOpenPiSession } from "../features/session-launch/hooks/usePiSessionShellActions";
import { piRpcSendInput, piRpcStartSession } from "../services/piRpc";
import { inferTaskForResumedPiSession } from "../lib/piSessionTaskInference";
import { summaryRefreshed } from "../features/workspace/state/workspaceSlice";
import { makePivanTask, makePivanWorkspaceWithTasks } from "./factories/index";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useCockpitOptimizationToolbarAction } from "../features/cockpit/hooks/useCockpitOptimizationToolbarAction";
import { handlePiRpcResponse } from "./factories/sessionEventAdapterHarness";
import type { PiRpcEventSetters } from "../hooks/usePiRpcEvents";
import type { PiSessionShellContextValue } from "../features/session-launch/hooks/usePiSessionShell";
import { piRpcSessionRegistered, userLiveSessionChanged } from "../store/slices/harnessSlice";
import {
  activityLoaded,
  sessionConnecting,
  sessionConnected,
  turnRunning,
  sessionStatusSnapshotUpdated,
} from "../features/session-interaction/state/piRpcSlice";
import { cockpitContentLoaded, taskRemembered } from "../store/slices/sessionsSlice";
import { cockpitRailPanelSet } from "../store/slices/uiPrefsSlice";
import { createTestStore } from "./factories/store";
import { renderHookWithProviders } from "./test-utils";

vi.mock("../services/piRpc", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/piRpc")>()),
  piRpcStartSession: vi.fn(async () => 3),
  piRpcSendInput: vi.fn(async () => undefined),
  piRpcSendRawAndWaitForResponse: vi.fn(async () => ({ success: true })),
}));

vi.mock("../services/piRpcRefresh", () => ({
  refreshPiRpcCommands: vi.fn(),
  refreshPiRpcStats: vi.fn(),
  refreshPiRpcState: vi.fn(),
  probePiRpcState: vi.fn(() => ({ requestId: "probe", sent: Promise.resolve() })),
  refreshPiRpcSettings: vi.fn(),
  refreshPiRpcSessionSnapshot: vi.fn(),
}));

afterEach(cleanup);

function setup() {
  const store = createTestStore();
  store.dispatch(cockpitRailPanelSet("general"));
  function receiveState(
    sessionId: string,
    sessionFile: unknown,
    messageCount = 81,
    isStreaming = true,
  ) {
    const setters: PiRpcEventSetters = {
      setCurrentModel: vi.fn(),
      setCurrentThinkingLevel: vi.fn(),
      setContextPct: vi.fn(),
      setSessionCost: vi.fn(),
      setSessionUsage: vi.fn(),
      setSessionCompactionCount: vi.fn(),
      setSessionUserMessageCount: vi.fn(),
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
        data: { sessionFile, messageCount, isStreaming },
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
  function loadFriction(cockpitSessionId: number, label: string) {
    const taskPath = `/ws/epics/E0005-pivan/T0877-${label}`;
    store.dispatch(taskRemembered({ sessionId: cockpitSessionId, taskPath }));
    store.dispatch(
      cockpitContentLoaded({
        sessionId: cockpitSessionId,
        checklistPath: `${taskPath}/checklist.md`,
        checklistContent: "# Task",
        tracePath: null,
        traceContent: null,
        planPath: null,
        planContent: null,
        frictionPath: `${taskPath}/friction.md`,
        frictionContent: `### 2026-09-07 12:00 — ${label} finding\n- Scope: task\n- Finding: ${label} evidence`,
      }),
    );
    return taskPath;
  }
  return { store, receiveState, register, loadFriction };
}

describe("Cockpit optimization source reference handoff", () => {
  it.each([
    ["general", true],
    ["general", false],
    ["friction", true],
    ["friction", false],
  ] as const)(
    "launches through the real ordinary opener without claiming the %s source (running=%s)",
    async (railPanel, isRunning) => {
      vi.mocked(piRpcStartSession).mockClear();
      vi.mocked(piRpcSendInput).mockClear();
      const { store, loadFriction, receiveState } = setup();
      const taskPath = loadFriction(1, "source");
      store.dispatch(
        summaryRefreshed(makePivanWorkspaceWithTasks([makePivanTask({ path: taskPath })])),
      );
      store.dispatch(cockpitRailPanelSet(railPanel));
      receiveState("source", "/exact/source.jsonl", 81, isRunning);
      store.dispatch(sessionConnected("source"));
      if (isRunning) store.dispatch(turnRunning("source"));
      const source = store.getState().sessions.byId[1];
      vi.mocked(piRpcStartSession).mockImplementationOnce(async (_id, _prompt, options) => {
        // Native admission reserves taskPath even when the incumbent is idle.
        if (options?.sessionContext?.taskPath === taskPath) {
          throw new Error("Resume refused: this session or task already has a live worker");
        }
        expect(options?.sessionPath).toBeUndefined();
        return 3;
      });
      const readiness = { current: new Map() };
      const { result } = renderHookWithProviders(
        () => {
          const openPiSession = useOpenPiSession({
            dispatch: store.dispatch,
            workspaceSummary: store.getState().workspace.summary,
            defaultPiModel: null,
            defaultPiThinkingLevel: null,
            setPiTabs: vi.fn(),
            setActivePiSessionId: vi.fn(),
            setPiFocusCounter: vi.fn(),
            responseReadinessBySessionIdRef: readiness,
          });
          return useCockpitOptimizationToolbarAction({
            canOpenPiSession: true,
            isLiveCockpitSurfaceVisible: true,
            openPiSession,
          });
        },
        { store },
      );
      act(() => result.current.onAnalyze());
      await waitFor(() => expect(piRpcSendInput).toHaveBeenCalledTimes(1));
      const destination = vi.mocked(piRpcStartSession).mock.calls[0][0];
      expect(piRpcStartSession).toHaveBeenCalledWith(destination, undefined, {
        sessionContext: null,
        displayType: "other",
      });
      expect(piRpcSendInput).toHaveBeenCalledWith(destination, expect.stringContaining(taskPath));
      expect(store.getState().piRpc.sessions[destination].isConnected).toBe(true);
      expect(store.getState().sessions.byId[3]?.taskPath).toBeFalsy();
      expect(store.getState().sessions.byId[1]).toEqual(source);
      expect(store.getState().piRpc.sessions.source.isRunning).toBe(isRunning);
      expect(store.getState().piRpc.sessions.source.activeSessionPath).toBe("/exact/source.jsonl");
      const text = vi.mocked(piRpcSendInput).mock.calls[0][1];
      expect(
        inferTaskForResumedPiSession({
          workspace: store.getState().workspace.summary,
          session: { label: "Optimize from Cockpit" },
          entries: [{ type: "user-input", text, ts: 1 }],
        }),
      ).toBeNull();
    },
  );
  it("hides task-only Friction actions for an unassigned session but retains Indicators analysis", () => {
    const { store } = setup();
    store.dispatch(cockpitRailPanelSet("friction"));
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
    expect(result.current.visible).toBe(false);
    act(() => result.current.onAnalyze());
    expect(openPiSession).not.toHaveBeenCalled();
    act(() => store.dispatch(cockpitRailPanelSet("general")));
    expect(result.current.visible).toBe(true);
    expect(store.getState().uiPrefs.activeCockpitRailPanel).toBe("general");
  });
  it.each(["general", "friction"] as const)(
    "carries live RPC metadata and updated friction into a source-isolated prompt from %s",
    (railPanel) => {
      const { store, receiveState, register, loadFriction } = setup();
      store.dispatch(cockpitRailPanelSet(railPanel));
      loadFriction(1, "source-old");
      const sourcePath = "/exact/Pi sessions/source [1];'literal'.jsonl";
      receiveState("source", sourcePath);
      register("other", 2);
      receiveState("other", "/exact/other.jsonl", 9);
      const otherTask = loadFriction(2, "other");
      const openPiSession = vi.fn<PiSessionShellContextValue["openPiSession"]>(() => {
        register("destination", 3);
        receiveState("destination", "/exact/destination.jsonl", 0);
        loadFriction(3, "destination");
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

      let sourceTask = "";
      act(() => {
        sourceTask = loadFriction(1, "source-updated");
      });
      act(() => result.current.onAnalyze());
      const prompt = openPiSession.mock.calls[0]?.[0]?.initialPrompt ?? "";
      expect(prompt).toContain(`Friction file: ${sourceTask}/friction.md`);
      expect(prompt).toContain("source-updated finding");
      expect(prompt).not.toContain("source-old");
      expect(prompt).not.toContain("other finding");
      expect(prompt).not.toContain("destination finding");
      expect(prompt).not.toContain("T0877-destination");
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
      expect(openPiSession.mock.calls[1]?.[0]?.initialPrompt).toContain(`${otherTask}/friction.md`);
      expect(openPiSession.mock.calls[1]?.[0]?.initialPrompt).toContain("other finding");
      expect(openPiSession.mock.calls[1]?.[0]?.initialPrompt).not.toContain("source-updated");
      expect(openPiSession.mock.calls[1]?.[0]?.initialPrompt).not.toContain("destination finding");
    },
  );

  it.each(["general", "friction"] as const)(
    "delivers grouping and complete-coverage instructions with compact evidence from %s",
    (railPanel) => {
      const { store, receiveState, loadFriction } = setup();
      loadFriction(1, "source");
      store.dispatch(cockpitRailPanelSet(railPanel));
      receiveState("source", "/exact/source.jsonl");
      store.dispatch(
        activityLoaded({
          sessionId: "source",
          entries: Array.from({ length: 9 }, (_, i) => ({
            type: "tool-result" as const,
            toolUseId: `failed-${i}`,
            toolName: "bash",
            content: `failure-${i} ${"x".repeat(600)} OMITTED_RESULT`,
            isError: true,
            ts: i,
          })),
        }),
      );
      store.dispatch(
        cockpitContentLoaded({
          sessionId: 1,
          checklistPath: "/ws/epics/E0005-pivan/T0911-smoke/checklist.md",
          checklistContent: "# Task",
          tracePath: null,
          traceContent: null,
          planPath: null,
          planContent: null,
          frictionPath: "/exact/friction.md",
          frictionContent: Array.from(
            { length: 8 },
            (_, i) =>
              `### 2026-09-10 12:00 — finding-${i}\n- Scope: task\n- Finding: ${"y".repeat(1000)} OMITTED_FINDING`,
          ).join("\n\n"),
        }),
      );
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
      expect(result.current.visible).toBe(true);
      expect(result.current.disabled).toBe(false);
      act(() => result.current.onAnalyze());
      expect(openPiSession).toHaveBeenCalledTimes(1);
      const prompt = openPiSession.mock.calls[0]?.[0]?.initialPrompt ?? "";
      expect(prompt).toContain("Prefer 1–2 tasks as a soft target, not a quota or cap");
      expect(prompt).toContain("allow more than two tasks with a concise reason");
      expect(prompt).toContain("The preview limit is not an assessment limit");
      expect(prompt).toContain("9 failed tool calls; 5 shown");
      expect(prompt).toContain("8 recorded findings; 5 shown in file order; 3 omitted");
      expect(prompt).toContain("Raw Pi session file: /exact/source.jsonl");
      expect(prompt).toContain("Friction file: /exact/friction.md");
      expect(prompt).toContain(
        "created, existing owner, deferred, needs clarification, needs approval, excluded",
      );
      expect(prompt).toContain("Each proposed/created task independently satisfies");
      expect(prompt).not.toMatch(
        /OMITTED_RESULT|OMITTED_FINDING|one routed optimization task by default/,
      );
    },
  );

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
