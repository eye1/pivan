import { act, cleanup, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useCockpitWidgetAnalysisAction } from "../features/cockpit/hooks/useCockpitWidgetAnalysisAction";
import { useOpenPiSession } from "../features/session-launch/hooks/usePiSessionShellActions";
import { piRpcSendInput, piRpcStartSession } from "../services/piRpc";
import { inferTaskForResumedPiSession } from "../features/session-launch/model/piSessionTaskInference";
import { summaryRefreshed } from "../features/workspace/state/workspaceSlice";
import { makePivanTask, makePivanWorkspaceWithTasks } from "./factories/index";
import { qualifyingDuration, qualifyingResultBytes } from "./factories/cockpitIndicatorCutoffs";
import { piRpcSessionRegistered, userLiveSessionChanged } from "../store/slices/harnessSlice";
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
import type { PromptTemplateId } from "../services/promptTemplates";

vi.mock("../services/promptTemplates", async () => {
  const { bundledPrompt } = await import("./fixtures/bundledPrompts");
  return { readBundledPromptTemplate: vi.fn(async (id: PromptTemplateId) => bundledPrompt(id)) };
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

it("uses the real ordinary opener for a fresh destination without claiming a running source", async () => {
  const taskPath = "/ws/epics/E0005-pivan/T1728-source";
  const store = createTestStore();
  store.dispatch(
    summaryRefreshed(makePivanWorkspaceWithTasks([makePivanTask({ path: taskPath })])),
  );
  store.dispatch(sessionConnecting("source"));
  store.dispatch(sessionConnected("source"));
  store.dispatch(piRpcSessionRegistered({ rpcSessionId: "source", cockpitSessionId: 1 }));
  store.dispatch(userLiveSessionChanged(1));
  store.dispatch(taskRemembered({ sessionId: 1, taskPath }));
  store.dispatch(sessionPathUpdated({ sessionId: "source", sessionPath: "/exact/source.jsonl" }));
  store.dispatch(
    activityLoaded({
      sessionId: "source",
      entries: [
        { type: "tool-use", id: "bash-1", name: "bash", input: { command: "npm test" }, ts: 1 },
        {
          type: "tool-result",
          toolUseId: "bash-1",
          toolName: "bash",
          content: "x".repeat(600),
          exactResultBytes: qualifyingResultBytes(),
          durationMs: qualifyingDuration(1000),
          isError: false,
          ts: 7001,
        },
      ],
    }),
  );
  store.dispatch(turnRunning("source"));
  const source = store.getState().sessions.byId[1];
  const { result } = renderHookWithProviders(
    () => {
      const openPiSession = useOpenPiSession({
        dispatch: store.dispatch,
        workspaceSummary: store.getState().workspace.summary,
        aiSessionDefaults: store.getState().uiPrefs.aiSessionDefaults,
        setPiTabs: vi.fn(),
        setPiFocusCounter: vi.fn(),
        responseReadinessBySessionIdRef: { current: new Map() },
      });
      return useCockpitWidgetAnalysisAction({ canOpenPiSession: true, openPiSession });
    },
    { store },
  );
  act(() => {
    void result.current.onAnalyze("largestToolResults");
  });
  await act(async () => {
    await result.current.confirmation!.onStart();
  });
  await waitFor(() => expect(piRpcSendInput).toHaveBeenCalledTimes(1));
  const destination = vi.mocked(piRpcStartSession).mock.calls[0][0];
  expect(destination).not.toBe("source");
  expect(piRpcStartSession).toHaveBeenCalledExactlyOnceWith(destination, undefined, {
    sessionContext: null,
    displayType: "other",
    freshConversation: true,
  });
  const prompt = vi.mocked(piRpcSendInput).mock.calls[0][1];
  expect(prompt).toContain(taskPath);
  expect(prompt).toContain("/exact/source.jsonl");
  expect(store.getState().sessions.byId[1]).toEqual(source);
  expect(store.getState().sessions.byId[3]?.taskPath).toBeFalsy();
  expect(store.getState().piRpc.sessions.source.isRunning).toBe(true);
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
});
