import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Provider } from "react-redux";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestStore } from "./factories/store";
import { installResizeObserverMock } from "./test-utils";
import { createRef } from "react";
import { Sidebar } from "../surfaces/Sidebar";
import { TaskCockpitPane } from "../features/cockpit/ui/TaskCockpitPane";
import { PiSessionShellProvider, PiSessionHarnessDock } from "../surfaces/PiSessionPanel";
import { startFrontendRecovery, reportRecoverySurface } from "../app/frontendRecovery";
import { workspaceSlice } from "../features/workspace/state/workspaceSlice";
import { getPiRpcListenerCounts } from "../services/piRpcEvents";
import type {
  RecoveryAttachment,
  RecoveryBootstrap,
  RecoveryCheckpoint,
  RecoverySession,
} from "../services/frontendRecovery";
import { useEditorKanban } from "../app/hooks/useEditorKanban";
import { useAppSelector } from "../store/hooks";
import { LIVE_COCKPIT_TAB_ID } from "../shared/editorTabs";
import { refreshCockpitContentForTouchedFiles } from "../store/thunks/harnessThunks";
import type { EpicSummary } from "../types";
import { CockpitCallStatistics } from "../features/cockpit/ui/CockpitCallStatistics";
import { CockpitSessionTiming } from "../features/cockpit/ui/CockpitSessionTiming";
import { piRpcSlice } from "../features/session-interaction/state/piRpcSlice";
import { captureSessionTiming } from "../shared/piSessionTiming";
import { callStatisticsFixture, measurementFixture } from "./factories/piResponseMeasurement";

function RecoverySurface({ navigation = false }: { navigation?: boolean }) {
  const board = useEditorKanban();
  const session = useAppSelector((state) => state.piRpc.sessions.survivor);
  return (
    <>
      <output aria-label="Main surface">{board.visible ? "kanban" : "session"}</output>
      {!navigation && (
        <CockpitCallStatistics
          statistics={session?.responseMeasurement?.measurement.callStatistics}
          cost={session?.sessionCost}
          usage={session?.sessionUsage}
          timingView={<CockpitSessionTiming sessionId="survivor" />}
        />
      )}
    </>
  );
}

const { invoke, listeners } = vi.hoisted(() => ({
  invoke: vi.fn<(command: string, args?: Record<string, unknown>) => Promise<unknown>>(),
  listeners: new Map<string, Set<(event: { payload: unknown }) => void>>(),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: async (name: string, callback: (event: { payload: unknown }) => void) => {
    const handlers = listeners.get(name) ?? new Set();
    handlers.add(callback);
    listeners.set(name, handlers);
    return () => {
      handlers.delete(callback);
      if (!handlers.size) listeners.delete(name);
    };
  },
}));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
const model = { provider: "fixture", id: "worker", contextWindow: 200000 };
const runtime = {
  sessionFile: "/history/original.jsonl",
  sessionName: "Original worker",
  isStreaming: true,
  isCompacting: false,
  pendingMessageCount: 0,
  model,
  thinkingLevel: "high",
};
const bootstrap: RecoveryBootstrap = {
  backendId: "native-one",
  workspaceRoot: "/fixture",
  lease: { document: 2, workspaceEpoch: 1 },
  checkpoint: {
    schemaVersion: 1,
    epicId: null,
    taskPath: null,
    sessionId: "survivor",
    surface: "cockpit",
    recents: [],
  },
};
const attachment: RecoveryAttachment = {
  toolBoundaryGuardEnabled: false,
  sequence: 20,
  runtime,
  history: {
    sessionPath: runtime.sessionFile,
    entries: [{ type: "text", delta: "Original history", ts: 1 }],
    activityRange: {
      sessionId: "authored-history",
      stopMessageId: null,
      complete: true,
      startMs: 1000,
      endMs: 54_627_787,
      activityCount: 2400,
    },
  },
  partial: null,
  tools: [],
  compacting: false,
  running: true,
  question: { id: "same-question", method: "confirm", message: "Original question" },
};
function observedTimingBaseline() {
  const store = createTestStore();
  const now = vi.spyOn(Date, "now").mockReturnValue(1000);
  const send = piRpcSlice.actions;
  store.dispatch(send.sessionConnecting("survivor"));
  store.dispatch(send.sessionConnected("survivor"));
  store.dispatch(
    send.sessionPathUpdated({ sessionId: "survivor", sessionPath: runtime.sessionFile }),
  );
  now.mockReturnValue(2000);
  store.dispatch(send.turnRunning("survivor"));
  store.dispatch(send.responsePhaseChanged({ sessionId: "survivor", phase: "started" }));
  now.mockReturnValue(4000);
  store.dispatch(send.textReceived({ sessionId: "survivor", delta: "observed output" }));
  const baseline = captureSessionTiming(
    store.getState().piRpc.sessions.survivor.sessionTiming!,
    "survivor",
    runtime.sessionFile,
    7000,
    7,
  )!;
  now.mockRestore();
  return baseline;
}

let stop: (() => void) | undefined;
function emit(name: string, payload: unknown) {
  listeners.get(`pi-rpc:${name}`)?.forEach((callback) => callback({ payload }));
}

beforeEach(() => {
  installResizeObserverMock();
  invoke.mockReset();
  reportRecoverySurface("kanban");
  invoke.mockImplementation(async (command, args) => {
    if (command === "frontend_recovery_begin") return bootstrap;
    if (command === "frontend_recovery_inventory")
      return [{ sessionId: "survivor", cockpitSessionId: 24, context: null }];
    if (command === "frontend_recovery_attach") return attachment;
    if (command === "get_tool_boundary_guard_enabled") return false;
    if (command === "pi_rpc_task_created_snapshot")
      return {
        capable: false,
        origin: null,
        acknowledgedSequence: 0,
        receipts: [],
        diagnostics: [],
      };
    if (command === "pi_rpc_get_settings_snapshot")
      return { settings: { thinkingLevels: ["off", "high"] } };
    if (command === "pi_rpc_session_relations") return { creators: [], tasks: [] };
    if (command === "pi_rpc_send_raw") {
      const request = JSON.parse(String(args?.json));
      const data =
        request.type === "get_state"
          ? runtime
          : request.type === "get_available_thinking_levels"
            ? { levels: ["off", "high"] }
            : request.type === "get_commands"
              ? { commands: [] }
              : { cost: 0, tokens: { input: 0, output: 0 } };
      queueMicrotask(() =>
        emit("response", {
          sessionId: "survivor",
          command: request.type,
          responseId: request.id,
          success: true,
          data,
        }),
      );
    }
    return undefined;
  });
});
afterEach(async () => {
  cleanup();
  stop?.();
  stop = undefined;
  await Promise.resolve();
  expect(getPiRpcListenerCounts()).toEqual({ sharedListeners: 0, handlerRegistrations: 0 });
});

function mountDocument(navigation = false, epics: EpicSummary[] = []) {
  const store = createTestStore();
  stop = startFrontendRecovery(store);
  const mounted = render(
    <Provider stabilityCheck="always" store={store}>
      <PiSessionShellProvider>
        {navigation ? (
          <>
            <Sidebar
              isFileSearchVisible={false}
              setIsFileSearchVisible={() => {}}
              fileSearchQuery=""
              setFileSearchQuery={() => {}}
              fileSearchResults={[]}
              isSearchingFiles={false}
              projectTreeRef={createRef()}
              fileSearchInputRef={createRef()}
            />
            <TaskCockpitPane />
          </>
        ) : (
          <PiSessionHarnessDock />
        )}
        <RecoverySurface navigation={navigation} />
      </PiSessionShellProvider>
    </Provider>,
  );
  act(() => {
    store.dispatch(workspaceSlice.actions.workspaceLoaded({ root: "/fixture", epics, repos: [] }));
  });
  return { store, mounted };
}

function assertReadOnlyAttachment() {
  const unexpected = invoke.mock.calls.filter(
    ([command]) =>
      !command.startsWith("frontend_recovery_") &&
      ![
        "pi_rpc_send_raw",
        "pi_rpc_duty_session",
        "get_tool_boundary_guard_enabled",
        "get_pivan_worktree_root_info",
        "source_browser",
        "pi_rpc_get_settings_snapshot",
        "pi_rpc_task_created_snapshot",
        "pi_rpc_session_relations",
        "append_state_log_line",
      ].includes(command),
  );
  expect(unexpected).toEqual([]);
  for (const [command, args] of invoke.mock.calls) {
    if (command === "pi_rpc_send_raw") expect(JSON.parse(String(args?.json)).type).toMatch(/^get_/);
    if (command === "source_browser") expect(args).toEqual({ request: { operation: "catalog" } });
    if (command === "pi_rpc_session_relations") expect(args).toBeUndefined();
    if (command === "pi_rpc_duty_session")
      expect(args).toStrictEqual({ sessionId: expect.any(String) });
  }
}

describe("fresh document with the real provider and session event workflow", () => {
  it("reopens the selected epic assistant's Brief without another gesture", async () => {
    const epic: EpicSummary = {
      id: "E0001",
      path: "/fixture/epics/E0001-test",
      slug: "test",
      statusText: null,
      tasks: [],
    };
    const path = `${epic.path}/briefs/recovery.md`;
    const relinked = `${epic.path}/briefs/relinked.md`;
    let content = "# Recovered brief";
    const original = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (command, args) => {
      if (command === "frontend_recovery_begin")
        return {
          ...bootstrap,
          checkpoint: { ...bootstrap.checkpoint, epicId: epic.id, cockpitPanel: "brief" },
        };
      if (command === "frontend_recovery_inventory") {
        const survivor = {
          sessionId: "survivor",
          cockpitSessionId: 24,
          context: null,
          epicAssistantEpicId: epic.id,
        };
        return [survivor] satisfies RecoverySession[];
      }
      if (command === "frontend_recovery_attach")
        return {
          ...attachment,
          runtime: { ...runtime, linkedBriefPath: path },
        };
      if (command === "workspace_directory_missing") return false;
      if (command === "read_workspace_file" && args?.path === path) return content;
      if (command === "read_workspace_file" && args?.path === relinked) return "# Relinked brief";
      return original(command, args);
    });
    const { store } = mountDocument(true, [epic]);
    await waitFor(() => expect(store.getState().tabs.activeTabId).toBe(LIVE_COCKPIT_TAB_ID));
    expect(screen.getByRole("button", { name: "Brief" })).toHaveClass("active");
    expect(await screen.findByRole("heading", { name: "Recovered brief" })).toBeVisible();
    const editorButton = screen.getByRole("button", { name: "Open in editor" });
    editorButton.focus();

    content = "# Edited outside Pi";
    await act(() =>
      store.dispatch(refreshCockpitContentForTouchedFiles({ sessionId: 24, filePaths: [path] })),
    );
    expect(await screen.findByRole("heading", { name: "Edited outside Pi" })).toBeVisible();

    act(() =>
      emit("response", {
        sessionId: "survivor",
        command: "get_state",
        success: true,
        data: { ...runtime, linkedBriefPath: relinked },
      }),
    );
    expect(await screen.findByRole("heading", { name: "Relinked brief" })).toBeVisible();
    expect(editorButton).toHaveFocus();

    act(() =>
      emit("response", {
        sessionId: "survivor",
        command: "get_state",
        success: true,
        data: { ...runtime, sessionFile: "/history/switched.jsonl", linkedBriefPath: null },
      }),
    );
    expect(screen.queryByRole("button", { name: "Brief" })).not.toBeInTheDocument();
  });

  it("recovers non-default tabs and nonzero numeric facts before any new model response", async () => {
    const original = invoke.getMockImplementation()!;
    invoke.mockImplementation((command, args) => {
      if (command === "frontend_recovery_begin")
        return Promise.resolve({
          ...bootstrap,
          checkpoint: {
            ...bootstrap.checkpoint,
            sidebarView: "project",
            filesSubtab: "sources",
            cockpitPanel: "general",
            timings: [observedTimingBaseline()],
          },
        });
      if (command === "frontend_recovery_attach")
        return Promise.resolve({
          ...attachment,
          stats: {
            sessionFile: runtime.sessionFile,
            cost: 0.25,
            tokens: { input: 10, cacheRead: 20, cacheWrite: 0 },
          },
          measurement: measurementFixture({
            generation: 7,
            callStatistics: callStatisticsFixture({ sessionPath: runtime.sessionFile }),
          }),
        });
      if (command === "pi_rpc_send_raw") return Promise.resolve();
      return original(command, args);
    });
    const { store } = mountDocument(true);
    await waitFor(() =>
      expect(store.getState().piRpc.sessions.survivor?.isRestoringSession).toBe(false),
    );
    await waitFor(() =>
      expect(screen.getByRole("tab", { name: "Sources" })).toHaveAttribute("aria-selected", "true"),
    );
    expect(screen.getByRole("button", { name: /Indicators/ })).toHaveClass("active");
    expect(store.getState().uiPrefs.sidebarView).toBe("project");
    expect(store.getState().uiPrefs.filesSubtab).toBe("sources");
    expect(store.getState().uiPrefs.activeCockpitRailPanel).toBe("general");
    expect(screen.getByLabelText("Main surface")).toHaveTextContent("session");
    expect(
      screen.getAllByText("$0.25").some((node) => node.closest("[aria-hidden=true]") === null),
    ).toBe(true);
    expect(screen.getByText("66.7%")).toBeVisible();
    expect(
      store.getState().piRpc.sessions.survivor.responseMeasurement?.measurement.callStatistics
        ?.summary.calls,
    ).toBe(5);
    expect(store.getState().piRpc.sessions.survivor.sessionTiming?.totals).toEqual({
      idle: 0,
      model: 5000,
      tool: 0,
    });
    assertReadOnlyAttachment();
  });
  it("recovers hidden sessions independently and repeatedly without new model responses or recounting", async () => {
    const original = invoke.getMockImplementation()!;
    const baseline = observedTimingBaseline();
    invoke.mockImplementation((command, args) => {
      if (command === "frontend_recovery_begin")
        return Promise.resolve({
          ...bootstrap,
          checkpoint: {
            ...bootstrap.checkpoint,
            timings: [
              baseline,
              { ...baseline, sessionId: "hidden", sessionPath: "/history/hidden.jsonl" },
            ],
          },
        });
      if (command === "frontend_recovery_inventory")
        return Promise.resolve([
          { sessionId: "survivor", cockpitSessionId: 24, context: null },
          { sessionId: "hidden", cockpitSessionId: 25, context: null },
        ]);
      if (command === "frontend_recovery_attach") {
        const path = args?.sessionId === "hidden" ? "/history/hidden.jsonl" : runtime.sessionFile;
        return Promise.resolve({
          ...attachment,
          runtime: { ...runtime, sessionFile: path },
          history: { ...attachment.history, sessionPath: path },
          stats: {
            sessionFile: path,
            cost: args?.sessionId === "hidden" ? 0.75 : 0,
            tokens: { input: 10, cacheRead: 0, cacheWrite: 0 },
          },
          measurement: measurementFixture({
            generation: 7,
            callStatistics: callStatisticsFixture({ sessionPath: path }),
          }),
        });
      }
      if (command === "pi_rpc_send_raw") return Promise.resolve();
      return original(command, args);
    });
    for (let document = 0; document < 2; document++) {
      const { store, mounted } = mountDocument();
      await waitFor(() =>
        expect(store.getState().piRpc.sessions.hidden?.isRestoringSession).toBe(false),
      );
      for (const id of ["survivor", "hidden"]) {
        const session = store.getState().piRpc.sessions[id];
        expect(session.responseMeasurement?.measurement.callStatistics?.summary.calls).toBe(5);
        expect(session.sessionTiming?.totals).toEqual(baseline.totals);
      }
      expect(store.getState().piRpc.sessions.hidden.sessionCost).toBe(0.75);
      expect(store.getState().piRpc.sessions.survivor.sessionCost).toBe(0);
      expect(store.getState().harness.liveCockpitSessionId).toBe(24);
      expect(getPiRpcListenerCounts()).toEqual({ sharedListeners: 21, handlerRegistrations: 42 });
      assertReadOnlyAttachment();
      mounted.unmount();
      stop?.();
      await Promise.resolve();
    }
  });

  it("uses actual saved checkpoints across repeated tool-running documents", async () => {
    const original = invoke.getMockImplementation()!;
    let captured: RecoveryCheckpoint | undefined;
    const initial = { ...bootstrap.checkpoint!, timings: [observedTimingBaseline()] };
    invoke.mockImplementation((command, args) => {
      if (command === "frontend_recovery_begin")
        return Promise.resolve({ ...bootstrap, checkpoint: captured ?? initial });
      if (command === "frontend_recovery_save") {
        captured = args?.checkpoint as RecoveryCheckpoint;
        return Promise.resolve();
      }
      if (command === "frontend_recovery_attach")
        return Promise.resolve({
          ...attachment,
          question: null,
          tools: [{ toolCallId: "live-tool", toolName: "bash" }],
          measurement: measurementFixture({
            generation: 7,
            phase: "tools",
            callStatistics: callStatisticsFixture({ sessionPath: runtime.sessionFile }),
          }),
        });
      if (command === "pi_rpc_send_raw") return Promise.resolve();
      return original(command, args);
    });
    for (let generation = 0; generation < 3; generation++) {
      const baseline = captured?.timings?.[0] ?? initial.timings[0];
      const { store, mounted } = mountDocument();
      await waitFor(() =>
        expect(store.getState().piRpc.sessions.survivor?.isRestoringSession).toBe(false),
      );
      expect(store.getState().piRpc.sessions.survivor.sessionTiming?.totals).toEqual(
        baseline.totals,
      );
      await waitFor(() =>
        expect(captured?.timings?.[0].totals.tool).toBeGreaterThan(baseline.totals.tool),
      );
      expect(captured?.timings?.[0].generation).toBe(7);
      mounted.unmount();
      stop?.();
      await Promise.resolve();
    }
  });

  it("rejects foreign stats and stale-generation baselines while retaining the matching native summary", async () => {
    const original = invoke.getMockImplementation()!;
    invoke.mockImplementation((command, args) => {
      if (command === "frontend_recovery_begin")
        return Promise.resolve({
          ...bootstrap,
          checkpoint: { ...bootstrap.checkpoint, timings: [observedTimingBaseline()] },
        });
      if (command === "frontend_recovery_attach")
        return Promise.resolve({
          ...attachment,
          stats: {
            sessionFile: "/foreign",
            cost: 100,
            tokens: { input: 10, cacheRead: 20, cacheWrite: 0 },
          },
          measurement: measurementFixture({
            generation: 8,
            callStatistics: callStatisticsFixture({ sessionPath: runtime.sessionFile }),
          }),
        });
      if (command === "pi_rpc_send_raw") return Promise.resolve();
      return original(command, args);
    });
    const { store } = mountDocument();
    await waitFor(() =>
      expect(store.getState().piRpc.sessions.survivor?.isRestoringSession).toBe(false),
    );
    const session = store.getState().piRpc.sessions.survivor;
    expect(session.sessionCost).toBeNull();
    expect(session.sessionUsage).toBeNull();
    expect(session.sessionTiming?.totals).toEqual({ idle: 0, model: 0, tool: 0 });
    expect(session.responseMeasurement?.measurement.callStatistics?.summary.calls).toBe(5);
    expect(
      session.activityLog.some(
        (item) => item.type === "status" && item.status.includes("another saved session"),
      ),
    ).toBe(true);
  });

  it.each(["kanban", "editor", "cockpit"] as const)(
    "restores the actual %s controller and safely falls back from unavailable Tech Spec",
    async (surface) => {
      const original = invoke.getMockImplementation()!;
      invoke.mockImplementation((command, args) =>
        command === "frontend_recovery_begin"
          ? Promise.resolve({
              ...bootstrap,
              checkpoint: { ...bootstrap.checkpoint, surface, cockpitPanel: "tech-spec" },
            })
          : original(command, args),
      );
      const { store } = mountDocument(true);
      await waitFor(() =>
        expect(store.getState().piRpc.sessions.survivor?.isRestoringSession).toBe(false),
      );
      await waitFor(() =>
        expect(screen.getByLabelText("Main surface")).toHaveTextContent(
          surface === "kanban" ? "kanban" : "session",
        ),
      );
      expect(document.querySelector(".task-cockpit-tab.active")).toHaveTextContent("Session");
      expect(screen.queryByRole("button", { name: /Tech Spec/ })).toBeNull();
      expect(store.getState().tabs.order).toEqual([]);
      assertReadOnlyAttachment();
    },
  );

  it("keeps a cold native start blank in the real provider", async () => {
    const original = invoke.getMockImplementation()!;
    invoke.mockImplementation((command, args) =>
      command === "frontend_recovery_begin"
        ? Promise.resolve({ ...bootstrap, checkpoint: null })
        : command === "frontend_recovery_inventory"
          ? Promise.resolve([])
          : original(command, args),
    );
    const { store } = mountDocument();
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("frontend_recovery_inventory", {
        lease: bootstrap.lease,
      }),
    );
    expect(store.getState().harness.piRpcSessionIds).toEqual([]);
    expect(store.getState().tabs.activeTabId).toBeNull();
    expect(store.getState().recents.entries).toEqual([]);
    expect(screen.queryByText("Original history")).toBeNull();
    assertReadOnlyAttachment();
  });

  it("answers the original pending question only after an explicit current-document gesture", async () => {
    mountDocument();
    const yes = await screen.findByRole("button", { name: "Yes" });
    assertReadOnlyAttachment();
    expect(invoke.mock.calls.some(([command]) => command === "pi_rpc_send_answer")).toBe(false);
    fireEvent.click(yes);
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("pi_rpc_send_answer", {
        sessionId: "survivor",
        questionId: "same-question",
        value: "true",
      }),
    );
    expect(invoke.mock.calls.filter(([command]) => command === "pi_rpc_send_answer")).toHaveLength(
      1,
    );
  });

  it("restores original identity/question and then routes genuinely new events without launching or configuring", async () => {
    const { store } = mountDocument();
    await waitFor(() =>
      expect(store.getState().piRpc.sessions.survivor?.isRestoringSession).toBe(false),
    );
    expect(store.getState().harness.piRpcSessionIdByCockpitId[24]).toBe("survivor");
    expect(store.getState().piRpc.sessions.survivor.activeQuestion?.id).toBe("same-question");
    expect(await screen.findByText(/Pi asks: Original question/)).toBeVisible();
    expect(screen.getByText("Original history")).toBeVisible();
    expect(store.getState().piRpc.sessions.survivor.activityRange).toEqual(
      attachment.history.activityRange,
    );
    assertReadOnlyAttachment();
    act(() =>
      emit("text", { sessionId: "survivor", delta: " New live output", recoverySequence: 21 }),
    );
    await waitFor(() =>
      expect(
        store
          .getState()
          .piRpc.sessions.survivor.activityLog.some(
            (item) => item.type === "text" && item.delta.includes("New live output"),
          ),
      ).toBe(true),
    );
    expect(getPiRpcListenerCounts()).toEqual({ sharedListeners: 21, handlerRegistrations: 21 });
    assertReadOnlyAttachment();
  });

  it("reattaches a second fresh store without duplicate histories, extra listeners, or replacement execution", async () => {
    const first = mountDocument();
    await waitFor(() =>
      expect(first.store.getState().piRpc.sessions.survivor?.isRestoringSession).toBe(false),
    );
    first.mounted.unmount();
    stop?.();
    await Promise.resolve();
    const second = mountDocument();
    await waitFor(() =>
      expect(second.store.getState().piRpc.sessions.survivor?.isRestoringSession).toBe(false),
    );
    expect(
      second.store
        .getState()
        .piRpc.sessions.survivor.activityLog.filter(
          (item) => item.type === "text" && item.delta === "Original history",
        ),
    ).toHaveLength(1);
    expect(getPiRpcListenerCounts()).toEqual({ sharedListeners: 21, handlerRegistrations: 21 });
    assertReadOnlyAttachment();
  });
});
