import { act, cleanup, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useCockpitWidgetAnalysisAction } from "../features/cockpit/hooks/useCockpitWidgetAnalysisAction";
import { useOpenPiSession } from "../features/session-launch/hooks/usePiSessionShellActions";
import type { PiSessionShellContextValue } from "../features/session-launch/hooks/usePiSessionShell";
import { piRpcSendInput, piRpcStartSession } from "../services/piRpc";
import { inferTaskForResumedPiSession } from "../lib/piSessionTaskInference";
import { summaryRefreshed } from "../features/workspace/state/workspaceSlice";
import { makePivanTask, makePivanWorkspaceWithTasks } from "./factories/index";
import {
  piRpcSessionRegistered,
  piRpcSessionUnregistered,
  userLiveSessionChanged,
} from "../store/slices/harnessSlice";
import {
  activityLoaded,
  sessionConnecting,
  sessionConnected,
  sessionPathUpdated,
  turnRunning,
} from "../features/session-interaction/state/piRpcSlice";
import { taskRemembered } from "../store/slices/sessionsSlice";
import { createTestStore } from "./factories/store";
import { renderHookWithProviders } from "./test-utils";
import type { PiRpcActivityEntry } from "../shared/piActivity";
vi.mock("../services/promptTemplates", async () => {
  const { bundledPrompt } = await import("./fixtures/bundledPrompts");
  return { readWorkspacePromptTemplate: vi.fn(async (id: string) => bundledPrompt(id as never)) };
});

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
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
const taskPath = "/ws/epics/E0005-pivan/T1728-source";
const entries: PiRpcActivityEntry[] = [
  { type: "tool-use", id: "bash-1", name: "bash", input: { command: "npm test" }, ts: 1 },
  {
    type: "tool-result",
    toolUseId: "bash-1",
    toolName: "bash",
    content: "x".repeat(600),
    exactResultBytes: 4096,
    durationMs: 7000,
    isError: false,
    ts: 7001,
  },
];
function setup(assigned = true) {
  const store = createTestStore();
  store.dispatch(
    summaryRefreshed(makePivanWorkspaceWithTasks([makePivanTask({ path: taskPath })])),
  );
  store.dispatch(sessionConnecting("source"));
  store.dispatch(sessionConnected("source"));
  store.dispatch(piRpcSessionRegistered({ rpcSessionId: "source", cockpitSessionId: 1 }));
  store.dispatch(userLiveSessionChanged(1));
  if (assigned) store.dispatch(taskRemembered({ sessionId: 1, taskPath }));
  store.dispatch(sessionPathUpdated({ sessionId: "source", sessionPath: "/exact/source.jsonl" }));
  store.dispatch(activityLoaded({ sessionId: "source", entries }));
  return store;
}

describe("widget source-isolated launch", () => {
  it.each([true, false])(
    "uses the real ordinary opener without claiming source task (running=%s)",
    async (running) => {
      const store = setup();
      if (running) store.dispatch(turnRunning("source"));
      const source = store.getState().sessions.byId[1];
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
            responseReadinessBySessionIdRef: { current: new Map() },
          });
          return useCockpitWidgetAnalysisAction({ canOpenPiSession: true, openPiSession });
        },
        { store },
      );
      await act(async () => {
        await result.current.onAnalyze("largestToolResults");
      });
      await act(async () => {
        await result.current.confirmation?.onStart().catch(() => {});
      });
      await waitFor(() => expect(piRpcSendInput).toHaveBeenCalledTimes(1));
      const destination = vi.mocked(piRpcStartSession).mock.calls[0][0];
      expect(piRpcStartSession).toHaveBeenCalledWith(destination, undefined, {
        sessionContext: null,
        displayType: "other",
      });
      const prompt = vi.mocked(piRpcSendInput).mock.calls[0][1];
      expect(prompt).toContain(taskPath);
      expect(prompt).toContain("/exact/source.jsonl");
      expect(store.getState().sessions.byId[1]).toEqual(source);
      expect(store.getState().sessions.byId[3]?.taskPath).toBeFalsy();
      expect(store.getState().piRpc.sessions.source.isRunning).toBe(running);
      expect(
        inferTaskForResumedPiSession({
          workspace: store.getState().workspace.summary,
          session: { label: "Analyze largest tool results" },
          entries: [
            { type: "user-input", text: prompt, ts: 1 },
            {
              type: "tool-use",
              id: "read-task",
              name: "read",
              input: { path: `${taskPath}/checklist.md` },
              ts: 2,
            },
          ],
        }),
      ).toBeNull();
    },
  );
  it("supports taskless sources and coherent click-time live appends, snapshots before navigation", async () => {
    const store = setup(false);
    const openPiSession = vi.fn<PiSessionShellContextValue["openPiSession"]>(() => {
      store.dispatch(userLiveSessionChanged(null));
      return "dest";
    });
    const { result } = renderHookWithProviders(
      () => useCockpitWidgetAnalysisAction({ canOpenPiSession: true, openPiSession }),
      { store },
    );
    const retained = result.current.onAnalyze;
    act(() =>
      store.dispatch(
        activityLoaded({
          sessionId: "source",
          entries: [
            ...entries,
            { ...entries[1], toolUseId: "append", ts: 8000 } as PiRpcActivityEntry,
          ],
        }),
      ),
    );
    await act(async () => {
      await retained("largestToolResults");
    });
    await act(async () => {
      await result.current.confirmation?.onStart().catch(() => {});
    });
    expect(openPiSession).toHaveBeenCalledTimes(1);
    expect(openPiSession.mock.calls[0][0]?.initialPrompt).toContain('"toolUseId": "append"');
    expect(openPiSession.mock.calls[0][0]?.shellContext).toBeNull();
  });
  it.each(["selection", "unregister", "remap", "raw-path", "task", "workspace"])(
    "rejects retained stale callback after %s changes",
    async (change) => {
      const store = setup();
      const openPiSession = vi.fn<PiSessionShellContextValue["openPiSession"]>(() => "dest");
      const { result } = renderHookWithProviders(
        () => useCockpitWidgetAnalysisAction({ canOpenPiSession: true, openPiSession }),
        { store },
      );
      const retained = result.current.onAnalyze;
      act(() => {
        if (change === "selection") store.dispatch(userLiveSessionChanged(null));
        if (change === "unregister") store.dispatch(piRpcSessionUnregistered(1));
        if (change === "remap")
          store.dispatch(
            piRpcSessionRegistered({ cockpitSessionId: 1, rpcSessionId: "replacement" }),
          );
        if (change === "raw-path")
          store.dispatch(
            sessionPathUpdated({ sessionId: "source", sessionPath: "/replacement.jsonl" }),
          );
        if (change === "task")
          store.dispatch(taskRemembered({ sessionId: 1, taskPath: "/different" }));
        if (change === "workspace")
          store.dispatch(
            summaryRefreshed({ ...makePivanWorkspaceWithTasks([]), root: "/different" }),
          );
      });
      await act(async () => {
        await retained("largestToolResults");
      });
      await act(async () => {
        await result.current.confirmation?.onStart().catch(() => {});
      });
      expect(openPiSession).not.toHaveBeenCalled();
      expect(store.getState().uiPrefs.workspaceError).toContain("context changed");
    },
  );
  it.each(["null", "throw"])("reports %s launch failure", async (failure) => {
    const store = setup();
    const openPiSession = vi.fn<PiSessionShellContextValue["openPiSession"]>(() => {
      if (failure === "throw") throw new Error("failed");
      return null;
    });
    const { result } = renderHookWithProviders(
      () => useCockpitWidgetAnalysisAction({ canOpenPiSession: true, openPiSession }),
      { store },
    );
    await act(async () => {
      await result.current.onAnalyze("largestToolResults");
    });
    await act(async () => {
      await result.current.confirmation?.onStart().catch(() => {});
    });
    expect(store.getState().uiPrefs.workspaceError).toContain("Unable to start");
  });
  it("guards missing launch context and each own-widget emptiness", async () => {
    const store = setup();
    const openPiSession = vi.fn<PiSessionShellContextValue["openPiSession"]>();
    const { result, rerender } = renderHookWithProviders(
      ({ canOpenPiSession }) => useCockpitWidgetAnalysisAction({ canOpenPiSession, openPiSession }),
      { store, initialProps: { canOpenPiSession: false } },
    );
    await act(async () => {
      await result.current.onAnalyze("largestToolResults");
    });
    await act(async () => {
      await result.current.confirmation?.onStart().catch(() => {});
    });
    expect(openPiSession).not.toHaveBeenCalled();
    rerender({ canOpenPiSession: true });
    await act(async () => {
      await result.current.onAnalyze("failedToolCalls");
    });
    await act(async () => {
      await result.current.confirmation?.onStart().catch(() => {});
    });
    expect(openPiSession).not.toHaveBeenCalled();
    expect(store.getState().uiPrefs.workspaceError).toContain("No eligible evidence");
  });
});
