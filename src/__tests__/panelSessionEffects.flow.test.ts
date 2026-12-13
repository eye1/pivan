import { openUrl } from "@tauri-apps/plugin-opener";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import {
  activityLoaded,
  sessionConnected,
  sessionConnecting,
  sessionPathUpdated,
} from "../features/session-interaction/state/piRpcSlice";
import {
  createActivityReferenceRefresh,
  inspectLiveSessionActivity,
  openSessionActivityLink,
} from "../features/session-interaction/state/panelActivityEffects";
import {
  createPanelSessionChangeGuard,
  startPanelResume,
} from "../features/session-interaction/state/panelSessionResume";
import {
  refreshAfterSessionAuth,
  sessionStatusEvents,
} from "../features/session-interaction/state/panelSessionStatus";
import { selectPiSessionStatusSnapshotForSession } from "../features/session-interaction/state/piRpcSelectors";
import * as rpc from "../services/piRpc";
import { readWorkspaceFile, scanCurrentWorkspace } from "../services/workspace";
import { piRpcSessionRegistered, userLiveSessionChanged } from "../store/slices/harnessSlice";
import { cockpitContentLoaded, taskRemembered } from "../store/slices/sessionsSlice";
import { workspaceErrorSet } from "../store/slices/uiPrefsSlice";
import type { PiSessionHistory } from "../shared/piActivity";
import {
  createTestStore,
  makeEpicSummary,
  makeTaskSummary,
  makeWorkspaceSummary,
} from "./factories/index";

vi.mock("../services/piRpc", () => ({
  piRpcLoadSessionActivity: vi.fn(),
  piRpcSendRaw: vi.fn(async () => {}),
  piRpcSendRawAndWaitForResponse: vi.fn(async () => {}),
  piRpcSendRawAndWaitForResponsePayload: vi.fn(async () => ({
    success: true,
    data: { model: { provider: "fixture", id: "saved" }, thinkingLevel: "off", levels: ["off"] },
  })),
  piRpcSendInput: vi.fn(),
  piRpcUpdateSessionShellContext: vi.fn(async () => {}),
}));
vi.mock("../services/workspace", () => ({
  scanCurrentWorkspace: vi.fn(),
  readWorkspaceFile: vi.fn(),
  openOutsidePreviewInDefaultApp: vi.fn(async () => false),
}));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn(async () => {}) }));

const sessionId = "s1";
const cockpitSessionId = 7;
const path = "/tmp/saved.jsonl";
const task = makeTaskSummary({ id: "T0356", path: "/ws/epics/E0007-epic/T0356-resume" });
const epic = makeEpicSummary({ id: "E0007", path: "/ws/epics/E0007-epic", tasks: [task] });
const workspace = makeWorkspaceSummary({ root: "/ws", epics: [epic] });
const history: PiSessionHistory = {
  sessionPath: path,
  entries: [{ type: "user-input", text: "prior input", ts: 1 }],
};
const loadHistory = vi.mocked(rpc.piRpcLoadSessionActivity);

beforeEach(() => {
  vi.clearAllMocks();
  loadHistory.mockResolvedValue(history);
  vi.mocked(readWorkspaceFile).mockResolvedValue("# Task artifact");
  vi.mocked(scanCurrentWorkspace).mockResolvedValue(workspace);
});

function defer<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

function connectedStore() {
  const store = createTestStore();
  store.dispatch(sessionConnecting(sessionId));
  store.dispatch(sessionConnected(sessionId));
  store.dispatch(workspaceLoaded(workspace));
  store.dispatch(piRpcSessionRegistered({ cockpitSessionId, rpcSessionId: sessionId }));
  store.dispatch(userLiveSessionChanged(cockpitSessionId));
  return store;
}

function resumeFixture(store = connectedStore()) {
  const guard = createPanelSessionChangeGuard();
  const connection = store.getState().piRpc.sessions[sessionId]?.connectionGeneration;
  const beginChange = () => guard.begin(store.dispatch, sessionId, connection);
  const setActiveSessionPath = vi.fn<(path: string) => void>();
  return {
    store,
    guard,
    setActiveSessionPath,
    run: (label = "Saved work", isRestoringSession = false) =>
      startPanelResume({
        dispatch: store.dispatch,
        sessionId,
        cockpitSessionId,
        session: { id: "saved", path, label, timestamp: "2026-06-22T08:57:00Z" },
        workspace: store.getState().workspace.summary,
        defaultModel: null,
        defaultThinking: null,
        isRestoringSession,
        beginChange,
        setActiveSessionPath,
      }),
  };
}

const commands = () =>
  vi.mocked(rpc.piRpcSendRaw).mock.calls.map(([id, json]) => [id, JSON.parse(json)]);

describe("selecting a saved session", () => {
  it.each([
    ["recognized task", "T0356 workflow-20260622 resume", task.path],
    ["saved epic assistant", "Code analytics", null],
    ["unmatched", "scratch exploration", null],
    ["ambiguous references", "T0356 old run", null],
  ])("restores %s without renaming or navigation", async (kind, label, expectedTask) => {
    const { store, run, setActiveSessionPath } = resumeFixture();
    if (kind === "saved epic assistant") {
      loadHistory.mockResolvedValue({
        ...history,
        entries: [{ type: "user-input", text: `Review ${task.path}`, ts: 1 }],
        savedEpicGrouping: { workspaceRoot: "/ws", epicId: "E0007", displayType: "epic" },
      });
    } else if (kind === "ambiguous references") {
      const other = makeEpicSummary({
        id: "E0008",
        path: "/ws/epics/E0008-other",
        tasks: [makeTaskSummary({ id: task.id, path: "/ws/epics/E0008-other/T0356-other" })],
      });
      store.dispatch(workspaceLoaded({ ...workspace, epics: [epic, other] }));
    }
    if (kind === "unmatched") {
      store.dispatch(taskRemembered({ sessionId: cockpitSessionId, taskPath: task.path }));
      store.dispatch(
        cockpitContentLoaded({
          sessionId: cockpitSessionId,
          checklistPath: `${task.path}/checklist.md`,
          checklistContent: "stale",
          tracePath: `${task.path}/trace.md`,
          traceContent: "stale",
          frictionPath: `${task.path}/friction.md`,
          frictionContent: "stale",
          planPath: `${task.path}/plan.md`,
          planContent: "stale",
        }),
      );
    }
    const pending = run(label);
    expect(store.getState().piRpc.sessions[sessionId].isRestoringSession).toBe(true);
    await pending;
    expect(rpc.piRpcSendRawAndWaitForResponse).toHaveBeenCalledWith(sessionId, expect.any(String), [
      "resume_session",
      "switch_session",
    ]);
    const [, switchJson] = vi.mocked(rpc.piRpcSendRawAndWaitForResponse).mock.lastCall!;
    expect(JSON.parse(switchJson)).toEqual({
      type: "switch_session",
      sessionPath: path,
      id: expect.any(String),
    });
    expect(vi.mocked(rpc.piRpcSendRawAndWaitForResponse).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(rpc.piRpcSendRaw).mock.invocationCallOrder.at(-1)!,
    );
    expect(commands().slice(-2)).toEqual([
      [sessionId, expect.objectContaining({ type: "get_state" })],
      [sessionId, expect.objectContaining({ type: "get_session_stats" })],
    ]);
    expect(commands().some(([, command]) => command.type === "set_session_name")).toBe(false);
    expect(rpc.piRpcSendInput).not.toHaveBeenCalled();
    expect(setActiveSessionPath).toHaveBeenCalledWith(path);
    const state = store.getState();
    expect(state.piRpc.sessions[sessionId]).toMatchObject({
      isRestoringSession: false,
      activeSessionPath: path,
    });
    expect(state.sessions.byId[cockpitSessionId]?.taskPath ?? null).toBe(expectedTask);
    expect(state.uiPrefs.cockpitVisible).toBe(false);
    expect(state.tabs.activeTabId).not.toBe("task-cockpit:live");
    if (expectedTask)
      expect(state.sessions.byId[cockpitSessionId]?.cockpitChecklistPath).toBe(
        `${task.path}/checklist.md`,
      );
    if (kind === "unmatched")
      expect(state.sessions.byId[cockpitSessionId]?.cockpitChecklistContent).toBe("");
    if (kind === "saved epic assistant") expect(scanCurrentWorkspace).not.toHaveBeenCalled();
  });

  it("ignores a second selection while restoration is active", () => {
    const { run } = resumeFixture();
    expect(run("already restoring", true)).toBeNull();
    expect(loadHistory).not.toHaveBeenCalled();
  });

  it.each(["generation", "connection"])(
    "drops late switch results after a %s change",
    async (kind) => {
      const { store, run, guard, setActiveSessionPath } = resumeFixture();
      const switchResult = defer<void>();
      vi.mocked(rpc.piRpcSendRawAndWaitForResponse).mockReturnValueOnce(switchResult.promise);
      const pending = run();
      await vi.waitFor(() => expect(rpc.piRpcSendRawAndWaitForResponse).toHaveBeenCalledOnce());
      if (kind === "generation") guard.invalidate();
      else store.dispatch(sessionConnecting(sessionId));
      switchResult.resolve();
      await pending;
      expect(loadHistory).toHaveBeenCalledOnce();
      expect(rpc.piRpcSendRaw).not.toHaveBeenCalled();
      expect(setActiveSessionPath).not.toHaveBeenCalled();
      expect(store.getState().piRpc.sessions[sessionId].activeSessionPath).toBeNull();
    },
  );

  it("reports a current read failure without switching or refreshing", async () => {
    const { store, run } = resumeFixture();
    loadHistory.mockRejectedValueOnce(new Error("fixture history unavailable"));
    await run();
    expect(store.getState().piRpc.sessions[sessionId].error).toContain(
      "fixture history unavailable",
    );
    expect(rpc.piRpcSendRawAndWaitForResponse).not.toHaveBeenCalled();
    expect(rpc.piRpcSendRaw).not.toHaveBeenCalled();
  });
});

it("routes status and path-bound counters only to the session that reported them", () => {
  const store = connectedStore();
  store.dispatch(sessionPathUpdated({ sessionId, sessionPath: path }));
  const events = sessionStatusEvents(store.dispatch, sessionId);
  events.setCurrentModel("fixture/model", 200_000);
  events.setCurrentThinkingLevel("medium");
  events.setContextPct(13.4);
  events.setSessionCost(0.25);
  events.setTurnCount(5);
  const usage = { input: 1, cacheRead: 3, cacheWrite: 4 };
  events.setSessionUsage(usage, path);
  events.setSessionCompactionCount(6, path);
  events.setSessionUserMessageCount(7, path);
  events.setSessionUsage({ ...usage, input: 20 }, "/wrong.jsonl");
  events.setSessionCompactionCount(20, "/wrong.jsonl");
  events.setSessionUserMessageCount(20, "/wrong.jsonl");
  expect(selectPiSessionStatusSnapshotForSession(store.getState(), sessionId)).toMatchObject({
    currentModel: "fixture/model",
    currentThinkingLevel: "medium",
    contextWindow: 200_000,
    contextPct: 13.4,
    sessionCost: 0.25,
    turnCount: 5,
    sessionUsage: usage,
    sessionCompactionCount: 6,
    sessionUserMessageCount: 7,
  });
  expect(store.getState().piRpc.sessions.other).toBeUndefined();
});

it.each(["Signed in", null])("refreshes the live catalog and state after auth (%s)", (message) => {
  const store = connectedStore();
  refreshAfterSessionAuth(store.dispatch, sessionId, "fixture/model", message);
  expect(commands()).toEqual([
    [sessionId, { type: "get_available_models" }],
    [sessionId, { type: "get_state" }],
  ]);
  expect(store.getState().piRpc.sessions[sessionId].currentModel).toBe("fixture/model");
  expect(store.getState().uiPrefs.workspaceError).toBe(message);
});

it("keeps native Session-link read errors until a file opens successfully", async () => {
  const store = connectedStore();
  const link =
    "/ws/scratch.noindex/E0009/T0008/source-worktrees/assessment-workflow/local-code-word.md";
  vi.mocked(readWorkspaceFile).mockRejectedValueOnce(
    new Error("Path is outside configured preview roots"),
  );
  await openSessionActivityLink(store.dispatch, "/ws", link);
  expect(store.getState().uiPrefs.workspaceError).toContain("outside configured preview roots");
  expect(Object.values(store.getState().tabs.byId)).toHaveLength(0);
  await openSessionActivityLink(store.dispatch, "/ws", link);
  expect(Object.values(store.getState().tabs.byId)).toHaveLength(1);
  expect(store.getState().uiPrefs.workspaceError).toBeNull();
});

it("routes URLs, preserves an external-open failure and never opens unsupported or fragment targets", async () => {
  const { dispatch, getState } = connectedStore();
  const error = () => getState().uiPrefs.workspaceError;
  const open = (href?: string) => openSessionActivityLink(dispatch, "/ws", href);
  dispatch(workspaceErrorSet("earlier"));
  await open();
  await open("#anchor");
  expect(error()).toBe("earlier");
  await open("ftp://example.invalid/file");
  expect(error()).toContain("Unsupported Pi markdown link protocol");
  expect(openUrl).not.toHaveBeenCalled();
  vi.mocked(openUrl).mockRejectedValueOnce(new Error("fixture denial"));
  await open("https://example.invalid/");
  expect(openUrl).toHaveBeenCalledWith("https://example.invalid/");
  expect(error()).toContain("fixture denial");
  await open("https://example.invalid/");
  expect(error()).toBeNull();
  expect(readWorkspaceFile).not.toHaveBeenCalled();
});

it.each([true, false])(
  "refreshes durable references only for a current busy-to-idle settle (cancelled=%s)",
  async (cancelled) => {
    const { dispatch, getState } = connectedStore();
    const ref = { sessionPath: path, lineNumber: 8, messageId: "m1" };
    dispatch(
      activityLoaded({
        sessionId,
        sessionPath: path,
        entries: [
          {
            type: "compact",
            id: "text:1",
            title: "Assistant",
            detail: "preview",
            meta: "1 line · 7 chars",
            originalType: "text",
            ts: 1,
          },
        ],
      }),
    );
    const refresh = createActivityReferenceRefresh();
    const observe = (active: boolean, busy: boolean) =>
      refresh(dispatch, sessionId, path, active, busy);
    observe(true, false);
    observe(true, true);
    observe(false, false);
    expect(loadHistory).not.toHaveBeenCalled();
    observe(true, true);
    const historyReply = defer<PiSessionHistory>();
    loadHistory.mockReturnValueOnce(historyReply.promise);
    const dispose = observe(true, false)!;
    expect(loadHistory).toHaveBeenCalledExactlyOnceWith(path);
    if (cancelled) dispose();
    historyReply.resolve({
      sessionPath: path,
      entries: [{ type: "text", delta: "preview", ts: 1, hydrateRef: ref }],
    });
    await historyReply.promise;
    const entry = getState().piRpc.sessions[sessionId].activityLog[0];
    expect(entry.type === "compact" && entry.hydrateRef).toEqual(cancelled ? undefined : ref);
  },
);

it.each([true, false])("forwards exact message and tool inspection only when live (%s)", (live) => {
  const { dispatch, getState } = connectedStore();
  if (!live) dispatch(piRpcSessionRegistered({ cockpitSessionId, rpcSessionId: "other" }));
  dispatch(
    activityLoaded({
      sessionId,
      sessionPath: path,
      entries: [
        {
          type: "tool-result",
          toolUseId: "exact-result-only",
          toolName: "bash",
          content: "done",
          isError: false,
          ts: 1,
        },
      ],
    }),
  );
  inspectLiveSessionActivity(dispatch, sessionId, path, {
    itemId: "assistant:exact",
    category: "assistant",
  });
  expect(getState().uiPrefs.cockpitAiSelection).toEqual(
    live ? { sessionId, sessionPath: path, itemId: "assistant:exact" } : null,
  );
  inspectLiveSessionActivity(dispatch, sessionId, path, "exact-result-only");
  expect(getState().uiPrefs.cockpitAiSelection).toEqual(
    live ? { sessionId, sessionPath: path, itemId: "tool:exact-result-only" } : null,
  );
  expect(getState().uiPrefs.activeCockpitRailPanel).toBe(live ? "ai" : "session");
});
