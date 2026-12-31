import { describe, expect, it, beforeEach, vi } from "vitest";
import { LIVE_COCKPIT_TAB_ID } from "../shared/editorTabs";
import { type TaskSummary } from "../types";
import type { KanbanMetadata } from "../shared/kanban";
import type { AppDispatch } from "../store/store";
import { createTestStore } from "./factories/store";
import { kanbanStartClaim } from "../services/kanbanStartClaim";
import { taskStartOperation } from "../services/taskStart";
import {
  makeKanbanMetadata,
  makeTaskSummary,
  makeWorkspaceSummary,
  makeEpicSummary,
} from "./factories/index";
import { refreshWorkspaceSummary } from "../features/workspace/state/workspaceThunks";
import {
  backgroundTaskJobActions,
  selectBackgroundTaskJobs,
} from "../features/kanban/state/backgroundTaskJobsSlice";
import {
  resumeKanbanSchedulerDispatcher,
  startKanbanSchedulerDispatcher,
} from "../features/kanban/state/kanbanThunks";
import {
  createWorkspaceFile,
  readWorkspaceFile,
  writeWorkspaceFile,
  scanCurrentWorkspace,
} from "../services/workspace";
import {
  piRpcBuildKanbanSessionPath,
  piRpcGetAvailableModelsSnapshot,
  piRpcGetAvailableThinkingLevels,
  piRpcGetSettingsSnapshot,
  piRpcLoadSessionActivity,
  piRpcResolveSessionPath,
  piRpcSendInput,
  piRpcSendRaw,
  piRpcSendRawAndWaitForResponse,
  piRpcSendRawAndWaitForResponsePayload,
  piRpcStartSession,
} from "../services/piRpc";
import { piRpcSessionRegistered, userLiveSessionChanged } from "../store/slices/harnessSlice";
import { selectActivePiRpcCockpitSessionIds } from "../store/selectors/harnessSelectors";
import { deriveKanbanSessionTraceability } from "../features/kanban/model/kanbanScheduler";
import { userNavigated, userTabActivated } from "../features/editor/state/tabsSlice";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import {
  sessionConnecting,
  sessionConnected,
  sessionDisconnected,
  sessionPathUpdated,
} from "../features/session-interaction/state/piRpcSlice";
import { selectSessionPaths } from "../features/session-launch/hooks/usePinnedSessions";
import {
  cockpitRailPanelSet,
  aiSessionDefaultChanged,
  sidebarViewChanged,
} from "../store/slices/uiPrefsSlice";

vi.mock("../services/kanbanStartClaim", () => ({
  kanbanStartClaim: vi.fn(async () => "claim-token"),
}));

vi.mock("../services/taskStart", () => ({ taskStartOperation: vi.fn() }));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

vi.mock("../services/promptTemplates", () => {
  const contentFor = (id: string) => {
    switch (id) {
      case "kanban-dispatcher":
        return "{{taskId}} {{taskSlug}} {{taskPath}} {{taskStatePath}} {{runId}} {{lane}}{{startedBy}} {{policySummary}} {{hitlGateSummary}} {{transitionCommand}} {{smokeAssetCommand}}";
      default:
        return "{{taskId}}";
    }
  };
  return {
    readBundledPromptTemplate: vi.fn(async (id: string) => ({
      id,
      relativePath: `.agents/prompts/${id}.md`,
      path: `/ws/.agents/prompts/${id}.md`,
      content: contentFor(id),
    })),
  };
});

vi.mock("../services/workspace", () => ({
  readWorkspaceFile: vi.fn(async (path: string) => {
    if (path.endsWith("trace.md")) return "# Trace\n";
    throw new Error(`missing ${path}`);
  }),
  writeWorkspaceFile: vi.fn(async () => undefined),
  createWorkspaceFile: vi.fn(async () => undefined),
  scanCurrentWorkspace: vi.fn(async () => ({ root: "/ws", epics: [], repos: [] })),
}));

const { mockProcessTaskActivatedForLivePiRpcSession } = vi.hoisted(() => ({
  mockProcessTaskActivatedForLivePiRpcSession: vi.fn((_payload: unknown) =>
    Object.assign(Promise.resolve(), { unwrap: () => Promise.resolve() }),
  ),
}));

vi.mock("../services/piRpc", () => ({
  piRpcGetAvailableThinkingLevels: vi.fn(async () => ({
    levels: ["off", "low", "medium", "high", "xhigh"],
  })),
  piRpcStartSession: vi.fn(async () => 12),
  piRpcCloseSession: vi.fn(async () => undefined),
  piRpcReleaseLaunchModelHold: vi.fn(async () => undefined),
  piRpcBuildKanbanSessionPath: vi.fn(
    async () => "/Users/test/.pi/agent/sessions/kanban-workflow-1-epic.md.jsonl",
  ),
  piRpcSendRaw: vi.fn(async () => undefined),
  piRpcSendRawAndWaitForResponse: vi.fn(async () => undefined),
  piRpcSendRawAndWaitForResponsePayload: vi.fn(async () => ({
    sessionId: "kanban-task-workflow-1",
    command: "get_state",
    data: {
      sessionName: "T0207 preserved operator name",
      model: { provider: "fixture", id: "saved" },
      thinkingLevel: "off",
      levels: ["off"],
    },
  })),
  piRpcSendInput: vi.fn(async () => undefined),
  piRpcGetAvailableModelsSnapshot: vi.fn(async () => ({ models: [] })),
  piRpcGetSettingsSnapshot: vi.fn(async () => ({
    settings: { thinkingLevels: ["off", "minimal", "low", "medium", "high", "xhigh"] },
  })),
  piRpcResolveSessionPath: vi.fn(async () => "/Users/test/.pi/agent/sessions/workflow-1.jsonl"),
  piRpcLoadSessionActivity: vi.fn(async () => ({ sessionPath: "/session.jsonl", entries: [] })),
  piRpcSendAbort: vi.fn(async () => undefined),
}));

vi.mock("../features/kanban/adapters/sessionOperations", async (importOriginal) => {
  const real =
    await importOriginal<typeof import("../features/kanban/adapters/sessionOperations")>();
  const rpc = await import("../services/piRpc");
  return {
    kanbanSessionOperations: { ...real.kanbanSessionOperations, startInput: rpc.piRpcSendInput },
  };
});

vi.mock("../store/thunks/harnessThunks", () => ({
  refreshCockpitContentForTouchedFiles: () => () =>
    Object.assign(Promise.resolve(), { unwrap: () => Promise.resolve() }),
  processTaskActivatedForLivePiRpcSession: (payload: unknown) => () =>
    mockProcessTaskActivatedForLivePiRpcSession(payload),
}));

function metadata(overrides: Partial<KanbanMetadata> = {}): KanbanMetadata {
  return makeKanbanMetadata({
    ownerSession: "gui-kanban-one-click",
    lastUpdated: "2026-06-08T19:52:00Z",
    lanePersona: "Implementer",
    handoffNextAction: "Resume task.",
    handoffResumePrompt: "Resume task.",
    handoffEvidence: "session started",
    scheduler: {
      runState: "running",
      runId: "workflow-1",
      attempt: 1,
      controller: "gui-kanban-one-click",
      taskPath: "/ws/epics/E0007/T0207",
      version: null,
      piSession: "kanban-task-workflow-1 cockpit:7",
      piSessionName: "T0207 workflow-1 kanban-cockpit-open-resume-fixes",
      piSessionPath: "/Users/test/.pi/agent/sessions/workflow-1.jsonl",
      continuationOf: null,
      executionModel: "openai/gpt-5 (App Settings default)",
      sessionCostUsd: null,
      started: "2026-06-08T19:52:00Z",
      lastHeartbeat: "2026-06-08T19:52:00Z",
      pauseRequested: false,
      stopRequested: false,
      stopReason: null,
      lastOutcome: "Pi RPC session started",
    },
    ...overrides,
  });
}

function task(overrides: Partial<TaskSummary> = {}) {
  return makeTaskSummary({
    id: "T0207",
    slug: "kanban-cockpit-open-resume-fixes",
    path: "/ws/epics/E0007-repohub-gui/T0207-kanban-cockpit-open-resume-fixes",
    statusText: "🟡 In progress",
    kanban: metadata(),
    ...overrides,
  });
}

const resumedRpcId = expect.stringMatching(/^kanban-task-workflow-1-resume-2-[0-9a-f]{8}$/);
const startedRpcId = () => vi.mocked(piRpcStartSession).mock.calls.at(-1)![0];
const persistedFiles = new Map<string, string>();
function latestKanbanCreateContent() {
  return persistedFiles.get(`${task().path}/kanban.json`) ?? "";
}

function latestKanbanMetadata() {
  return JSON.parse(latestKanbanCreateContent()) as KanbanMetadata;
}

describe("kanbanThunks — scheduler dispatchers", () => {
  beforeEach(() => {
    vi.mocked(scanCurrentWorkspace).mockResolvedValue(
      makeWorkspaceSummary({
        root: "/ws",
        epics: [
          makeEpicSummary({
            tasks: [task({ kanban: metadata({ scheduler: null, substate: "Ready" }) })],
          }),
        ],
      }),
    );
    vi.clearAllMocks();
    persistedFiles.clear();
    persistedFiles.set(
      `${task().path}/kanban.json`,
      JSON.stringify(metadata({ scheduler: null, substate: "Ready" })),
    );
    vi.mocked(piRpcSendInput).mockReset().mockResolvedValue(undefined);
    vi.mocked(readWorkspaceFile).mockImplementation(async (path: string) => {
      if (persistedFiles.has(path)) return persistedFiles.get(path)!;
      if (path.endsWith("trace.md")) return "# Trace\n";
      if (path.endsWith("checklist.md")) return "# Task\n## Status: 🟡 In progress\n";
      throw new Error(`missing ${path}`);
    });
    vi.mocked(writeWorkspaceFile).mockImplementation(async (path, content) => {
      persistedFiles.set(path, content);
    });
    vi.mocked(createWorkspaceFile).mockImplementation(async (parent, name, content) => {
      const path = `${parent}/${name}`;
      persistedFiles.set(path, content);
      return path;
    });
    vi.mocked(piRpcGetAvailableModelsSnapshot).mockResolvedValue({ models: [] });
    vi.mocked(piRpcGetSettingsSnapshot).mockResolvedValue({
      settings: { thinkingLevels: ["off", "minimal", "low", "medium", "high", "xhigh"] },
    });
    vi.mocked(piRpcGetAvailableThinkingLevels).mockResolvedValue({
      levels: ["off", "low", "medium", "high", "xhigh"],
    });
    vi.mocked(piRpcSendRawAndWaitForResponse).mockImplementation(
      async (sessionId: string, json: string) => {
        await vi.mocked(piRpcSendRaw)(sessionId, json);
      },
    );
    vi.mocked(piRpcBuildKanbanSessionPath).mockResolvedValue(
      "/Users/test/.pi/agent/sessions/kanban-workflow-1-epic.md.jsonl",
    );
    vi.mocked(piRpcSendRawAndWaitForResponsePayload).mockResolvedValue({
      sessionId: "kanban-task-workflow-1",
      command: "get_state",
      data: { sessionName: "T0207 preserved operator name" },
    });
    vi.mocked(piRpcResolveSessionPath).mockResolvedValue(
      "/Users/test/.pi/agent/sessions/workflow-1.jsonl",
    );
    vi.mocked(piRpcLoadSessionActivity).mockResolvedValue({
      sessionPath: "/session.jsonl",
      entries: [],
    });
    mockProcessTaskActivatedForLivePiRpcSession.mockClear();
  });

  it("shows a start until the workflow settles and keeps it tied to its original workspace", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/ws" })));
    const launch = store.dispatch(startKanbanSchedulerDispatcher({ task: task() }));
    expect(selectBackgroundTaskJobs(store.getState())).toMatchObject([
      { id: launch.requestId, workspaceRoot: "/ws", kind: "start", label: "Starting T0207" },
    ]);
    store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/other" })));
    expect(selectBackgroundTaskJobs(store.getState())).toEqual([]);
    expect(store.getState().backgroundTaskJobs.jobs).toHaveLength(1);
    await launch.unwrap();
    expect(store.getState().backgroundTaskJobs.jobs).toEqual([]);
  });

  it("relabels the caller-owned repair job without creating or removing another slot", async () => {
    const store = createTestStore();
    store.dispatch(
      backgroundTaskJobActions.added({
        id: "repair",
        workspaceRoot: "/ws",
        kind: "repair",
        label: "Creating CI repair · owner/repo",
        startedAt: 0,
      }),
    );
    const launch = store.dispatch(
      startKanbanSchedulerDispatcher({ task: task(), backgroundRepairJobId: "repair" }),
    );
    expect(store.getState().backgroundTaskJobs.jobs).toMatchObject([
      { id: "repair", label: "Starting T0207" },
    ]);
    await launch.unwrap();
    expect(store.getState().backgroundTaskJobs.jobs).toHaveLength(1);
  });

  it("removes a start even when workflow cleanup throws past its normal rejection path", async () => {
    vi.mocked(scanCurrentWorkspace).mockRejectedValueOnce(new Error("scan unavailable"));
    vi.mocked(kanbanStartClaim)
      .mockResolvedValueOnce("claim-token")
      .mockRejectedValueOnce(new Error("release failed"));
    const store = createTestStore();
    const launch = store.dispatch(startKanbanSchedulerDispatcher({ task: task() }));
    expect(store.getState().backgroundTaskJobs.jobs).toHaveLength(1);
    await expect(launch.unwrap()).rejects.toMatchObject({ message: "release failed" });
    expect(store.getState().backgroundTaskJobs.jobs).toEqual([]);
  });

  it("refuses a concurrent or uncertain native startup claim before creating a worker", async () => {
    vi.mocked(kanbanStartClaim).mockRejectedValueOnce(new Error("Startup already claimed"));
    const store = createTestStore();
    await expect(
      store.dispatch(startKanbanSchedulerDispatcher({ task: task() })).unwrap(),
    ).rejects.toContain("Startup already claimed");
    expect(piRpcStartSession).not.toHaveBeenCalled();
    expect(kanbanStartClaim).toHaveBeenCalledTimes(1);
    expect(store.getState().backgroundTaskJobs.jobs).toEqual([]);
  });

  it("refuses Start without an existing classified record before starting a worker", async () => {
    persistedFiles.delete(`${task().path}/kanban.json`);
    const store = createTestStore();
    await expect(
      store.dispatch(startKanbanSchedulerDispatcher({ task: task() })).unwrap(),
    ).rejects.toContain("requires an existing, readable kanban.json with task classification");
    expect(piRpcStartSession).not.toHaveBeenCalled();
    expect(createWorkspaceFile).not.toHaveBeenCalled();
    expect(writeWorkspaceFile).not.toHaveBeenCalled();
  });

  it("does not mistake a superseded UI refresh for a missing task", async () => {
    const store = createTestStore();
    const snapshot = await scanCurrentWorkspace();
    vi.mocked(scanCurrentWorkspace).mockImplementationOnce(async () => {
      await store.dispatch(refreshWorkspaceSummary()).unwrap();
      return snapshot;
    });
    await store.dispatch(startKanbanSchedulerDispatcher({ task: task() })).unwrap();
    expect(piRpcStartSession).toHaveBeenCalledTimes(1);
    expect(piRpcSendInput).toHaveBeenCalledTimes(1);
  });

  it("retains the shared claim and deterministic session evidence after partial startup", async () => {
    vi.mocked(piRpcSendInput).mockRejectedValueOnce(new Error("transport outcome unknown"));
    const store = createTestStore();
    await expect(
      store.dispatch(startKanbanSchedulerDispatcher({ task: task() })).unwrap(),
    ).rejects.toContain("transport outcome unknown");
    expect(piRpcStartSession).toHaveBeenCalledTimes(1);
    expect(kanbanStartClaim).toHaveBeenCalledTimes(1);
    expect(latestKanbanCreateContent()).toContain("kanban-workflow-1-epic.md.jsonl");
    expect(writeWorkspaceFile).toHaveBeenCalledWith(
      expect.stringContaining("kanban.json"),
      expect.stringContaining("cockpit:12"),
      expect.any(String),
    );
  });

  it("verifies persisted launch evidence before releasing the startup claim", async () => {
    const store = createTestStore();
    await store.dispatch(startKanbanSchedulerDispatcher({ task: task() })).unwrap();
    expect(piRpcSendInput).toHaveBeenCalledTimes(1);
    expect(latestKanbanMetadata().transitions).toContainEqual(
      expect.objectContaining({ phase: "implementation" }),
    );
    expect(kanbanStartClaim).toHaveBeenLastCalledWith(task().path, "claim-token");
  });

  it.each(["missing", "invalid", "other-run", "write-failed"])(
    "surfaces %s launch persistence without releasing ownership or retrying",
    async (failure) => {
      const defaultRead = vi.mocked(readWorkspaceFile).getMockImplementation()!;
      vi.mocked(readWorkspaceFile).mockImplementation(async (path) => {
        const content = await defaultRead(path);
        if (!path.endsWith("kanban.json")) return content;
        const persisted = JSON.parse(content);
        if (persisted.scheduler?.runState !== "running") return content;
        if (failure === "missing") delete persisted.implementationStartedAt;
        if (failure === "invalid") persisted.implementationStartedAt = "2026-02-30T12:00:00Z";
        if (failure === "other-run") persisted.scheduler.runId = "competing-run";
        return JSON.stringify(persisted);
      });
      if (failure === "write-failed") {
        const originalWrite = vi.mocked(writeWorkspaceFile).getMockImplementation()!;
        vi.mocked(writeWorkspaceFile).mockImplementation(async (path, content, expected) => {
          if (path.endsWith("kanban.json") && JSON.parse(content).scheduler?.runState === "running")
            throw new Error("disk full");
          return originalWrite(path, content, expected);
        });
      }
      const store = createTestStore();
      await expect(
        store.dispatch(startKanbanSchedulerDispatcher({ task: task() })).unwrap(),
      ).rejects.toContain(
        failure === "write-failed" ? "disk full" : "persistence invariant failed",
      );
      expect(piRpcStartSession).toHaveBeenCalledTimes(1);
      expect(piRpcSendInput).toHaveBeenCalledTimes(1);
      expect(kanbanStartClaim).toHaveBeenCalledTimes(1);
      expect(store.getState().uiPrefs.workspaceError).toBeNull();
    },
  );

  it("writes selected Start task HITL gates to kanban.json and the initial prompt", async () => {
    const store = createTestStore();

    await (store.dispatch as AppDispatch)(
      startKanbanSchedulerDispatcher({
        task: task({ kanban: metadata({ scheduler: null, substate: "Ready" }) }),
        hitlGates: { qaManualSmoke: true, reviewPr: true, deployRelease: true },
      }),
    ).unwrap();

    const kanbanWrites = vi
      .mocked(writeWorkspaceFile)
      .mock.calls.filter(([path]) => path.endsWith("/kanban.json"));
    expect(kanbanWrites.length).toBeGreaterThan(0);
    const persisted = JSON.parse(latestKanbanCreateContent());
    expect(persisted.transitions).toContainEqual(
      expect.objectContaining({
        phase: "implementation",
        toLane: "Coding",
        at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/),
      }),
    );
    const start = persisted.transitions.find(
      (entry: { phase?: string }) => entry.phase === "implementation",
    );
    expect(Math.abs(Date.now() - Date.parse(start.at))).toBeLessThan(5000);
    expect(persisted.implementationStartedAt).toBe(start.at);
    expect(persisted.hitlGates).toEqual({
      qaManualSmoke: true,
      reviewPr: true,
      deployRelease: true,
    });

    expect(piRpcBuildKanbanSessionPath).toHaveBeenCalledWith(
      "/ws/epics/E0007-repohub-gui/T0207-kanban-cockpit-open-resume-fixes",
      expect.stringMatching(/^workflow-/),
      1,
    );
    expect(piRpcStartSession).toHaveBeenCalledWith(
      expect.stringMatching(/^kanban-task-workflow-/),
      undefined,
      {
        sessionPath: "/Users/test/.pi/agent/sessions/kanban-workflow-1-epic.md.jsonl",
        displayType: "task",
        freshConversation: true,
        taskGuidanceRole: "task-worker",
        sessionContext: {
          taskPath: "/ws/epics/E0007-repohub-gui/T0207-kanban-cockpit-open-resume-fixes",
          epicId: "E0007",
          epicPath: "/ws/epics/E0007-repohub-gui",
        },
      },
    );
    const [, prompt] = vi.mocked(piRpcSendInput).mock.calls[0];
    expect(prompt).not.toMatch(/deadline/i);
    expect(prompt).toContain("Selected HITL gates for this run");
    expect(prompt).toContain("QA manual smoke gate: run required validation");
    expect(prompt).toContain(
      "Review/PR gate: open or update the PR, capture bounded one-shot PR/check metadata",
    );
    expect(prompt).toContain("Deploy/release gate: terminalize as needs-operator");
  });

  it("lands explicit Start task launch in Sidebar Pi Sessions and Cockpit Session over an existing Pi tab", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/ws" })));
    store.dispatch(
      piRpcSessionRegistered({
        cockpitSessionId: 9,
        rpcSessionId: "pi-session-existing",
        label: "Existing Pi",
      }),
    );
    store.dispatch(userLiveSessionChanged(9));
    store.dispatch(sidebarViewChanged("project"));
    store.dispatch(cockpitRailPanelSet("trace"));
    store.dispatch(userTabActivated("project-file:/ws/README.md"));

    await (store.dispatch as AppDispatch)(
      startKanbanSchedulerDispatcher({
        task: task({ kanban: metadata({ scheduler: null, substate: "Ready" }) }),
      }),
    ).unwrap();

    const state = store.getState();
    expect(state.harness.liveCockpitSessionId).toBe(12);
    expect(state.uiPrefs.sidebarView).toBe("pi-sessions");
    expect(state.uiPrefs.cockpitVisible).toBe(true);
    expect(state.uiPrefs.activeCockpitRailPanel).toBe("session");
    expect(state.tabs.activeTabId).toBe(LIVE_COCKPIT_TAB_ID);
  });

  it("keeps later Kanban navigation without dropping Start registration, activation or input", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/ws" })));
    store.dispatch(userLiveSessionChanged(9));
    store.dispatch(sidebarViewChanged("project"));
    store.dispatch(cockpitRailPanelSet("trace"));
    const file = "project-file:/ws/README.md";
    store.dispatch(userTabActivated(file));
    const activation = store.getState().tabs.activationRequestId;
    vi.mocked(piRpcStartSession).mockImplementationOnce(async () => {
      store.dispatch(userNavigated());
      return 12;
    });

    await store
      .dispatch(
        startKanbanSchedulerDispatcher({
          task: task({ kanban: metadata({ scheduler: null, substate: "Ready" }) }),
          navigation: { stayInKanban: false },
        }),
      )
      .unwrap();

    const state = store.getState();
    expect(state.harness.liveCockpitSessionId).toBe(9);
    expect(state.harness.piRpcSessionContextByCockpitId[12]?.taskPath).toBe(task().path);
    expect(state.tabs).toMatchObject({ activeTabId: file, activationRequestId: activation });
    expect(state.uiPrefs).toMatchObject({
      sidebarView: "project",
      activeCockpitRailPanel: "trace",
      cockpitVisible: false,
    });
    const rpcId = state.harness.piRpcSessionIdByCockpitId[12];
    expect(state.piRpc.sessions[rpcId].status).toBe("running");
    expect(mockProcessTaskActivatedForLivePiRpcSession).toHaveBeenCalledWith({
      sessionId: 12,
      taskPath: task().path,
    });
    expect(piRpcSendInput).toHaveBeenCalledWith(rpcId, expect.stringContaining(task().id));
    expect(latestKanbanMetadata().handoffEvidence).toContain("without changing the active view");
  });

  it.each([null, 9])(
    "starts in the background without transient foreground intent (previous session %s)",
    async (previousSession) => {
      const store = createTestStore();
      store.dispatch(userLiveSessionChanged(previousSession));
      store.dispatch(sidebarViewChanged("project"));
      store.dispatch(cockpitRailPanelSet("trace"));
      store.dispatch(userTabActivated("project-file:/ws/README.md"));
      const anchor = store.getState().tabs.activationRequestId;
      const foregroundStates: unknown[] = [];
      const unsubscribe = store.subscribe(() => {
        const state = store.getState();
        foregroundStates.push([
          state.harness.liveCockpitSessionId,
          state.tabs.activeTabId,
          state.tabs.activationRequestId,
          state.uiPrefs.sidebarView,
          state.uiPrefs.activeCockpitRailPanel,
          state.uiPrefs.cockpitVisible,
        ]);
      });
      await store
        .dispatch(
          startKanbanSchedulerDispatcher({
            task: task({ kanban: metadata({ scheduler: null, substate: "Ready" }) }),
            navigation: { stayInKanban: true },
          }),
        )
        .unwrap();
      unsubscribe();
      expect(foregroundStates.length).toBeGreaterThan(0);
      for (const state of foregroundStates) {
        expect(state).toEqual([
          previousSession,
          "project-file:/ws/README.md",
          anchor,
          "project",
          "trace",
          false,
        ]);
      }
      expect(store.getState().harness.piRpcSessionIds).toContain(12);
      expect(store.getState().harness.piRpcSessionContextByCockpitId[12]?.taskPath).toBe(
        task().path,
      );
      expect(piRpcStartSession).toHaveBeenCalledOnce();
      expect(piRpcSendInput).toHaveBeenCalledOnce();
      expect(latestKanbanMetadata().handoffEvidence).toContain("stayed in Kanban");
    },
  );

  it("does not send model or thinking override commands when Start uses defaults", async () => {
    const store = createTestStore();

    await (store.dispatch as AppDispatch)(
      startKanbanSchedulerDispatcher({
        task: task({ kanban: metadata({ scheduler: null, substate: "Ready" }) }),
        hitlGates: { qaManualSmoke: false, reviewPr: false },
      }),
    ).unwrap();

    const rawPayloads = vi.mocked(piRpcSendRaw).mock.calls.map(([, payload]) => payload);
    expect(rawPayloads.some((payload) => payload.includes("set_model"))).toBe(false);
    expect(rawPayloads.some((payload) => payload.includes("set_thinking_level"))).toBe(false);
    expect(piRpcSendRawAndWaitForResponsePayload).toHaveBeenCalledWith(
      expect.stringMatching(/^kanban-task-workflow-/),
      JSON.stringify({ type: "get_state" }),
      ["get_state"],
      3000,
    );
  });

  it("records the current Pi model from get_state when no override or saved default is applied", async () => {
    vi.mocked(piRpcSendRawAndWaitForResponsePayload).mockResolvedValueOnce({
      sessionId: "kanban-task-workflow-1",
      command: "get_state",
      data: { model: { provider: "anthropic", id: "claude-sonnet" } },
    });
    const store = createTestStore();

    await (store.dispatch as AppDispatch)(
      startKanbanSchedulerDispatcher({
        task: task({ kanban: metadata({ scheduler: null, substate: "Ready" }) }),
      }),
    ).unwrap();

    expect(latestKanbanMetadata().scheduler?.executionModel).toBe(
      "anthropic/claude-sonnet (Pi current model)",
    );
  });

  it("applies the Implementation model before the initial Start prompt", async () => {
    vi.mocked(piRpcGetAvailableModelsSnapshot).mockResolvedValueOnce({
      models: [{ provider: "openai", id: "gpt-5" }],
    });
    const store = createTestStore();
    store.dispatch(
      aiSessionDefaultChanged({
        role: "planner",
        field: "model",
        value: { provider: "openai", id: "planner" },
      }),
    );
    store.dispatch(
      aiSessionDefaultChanged({
        role: "implementation",
        field: "model",
        value: { provider: "openai", id: "gpt-5" },
      }),
    );
    await (store.dispatch as AppDispatch)(
      startKanbanSchedulerDispatcher({
        task: task({ kanban: metadata({ scheduler: null, substate: "Ready" }) }),
      }),
    ).unwrap();

    const [sessionId] = vi.mocked(piRpcStartSession).mock.calls[0];
    expect(piRpcSendRaw).toHaveBeenCalledWith(
      sessionId,
      JSON.stringify({ type: "set_model", provider: "openai", modelId: "gpt-5" }),
    );
    const modelCallOrder = vi
      .mocked(piRpcSendRaw)
      .mock.calls.findIndex(([, payload]) => payload.includes("set_model"));
    expect(vi.mocked(piRpcSendRaw).mock.invocationCallOrder[modelCallOrder]).toBeLessThan(
      vi.mocked(piRpcSendInput).mock.invocationCallOrder[0],
    );
    expect(latestKanbanMetadata().scheduler?.executionModel).toBe(
      "openai/gpt-5 (App Settings default)",
    );
  });

  it("falls back to Pi default and records a warning when the saved default model is missing", async () => {
    const store = createTestStore();
    store.dispatch(
      aiSessionDefaultChanged({
        role: "implementation",
        field: "model",
        value: { provider: "openai", id: "missing" },
      }),
    );

    await (store.dispatch as AppDispatch)(
      startKanbanSchedulerDispatcher({
        task: task({ kanban: metadata({ scheduler: null, substate: "Ready" }) }),
      }),
    ).unwrap();

    const rawPayloads = vi.mocked(piRpcSendRaw).mock.calls.map(([, payload]) => payload);
    expect(rawPayloads.some((payload) => payload.includes("set_model"))).toBe(false);
    expect(store.getState().uiPrefs.workspaceError).toContain(
      "Default Pi model openai/missing is unavailable; using Pi default.",
    );
    expect(latestKanbanMetadata().scheduler?.executionModel).toBe(
      "Pi default/configured model — unresolved (Default Pi model openai/missing is unavailable; using Pi default.; get_state returned no model)",
    );
  });

  it("applies Implementation thinking before the initial Kanban prompt when no explicit override is selected", async () => {
    const store = createTestStore();
    store.dispatch(aiSessionDefaultChanged({ role: "planner", field: "thinking", value: "low" }));
    store.dispatch(
      aiSessionDefaultChanged({ role: "implementation", field: "thinking", value: "high" }),
    );

    await (store.dispatch as AppDispatch)(
      startKanbanSchedulerDispatcher({
        task: task({ kanban: metadata({ scheduler: null, substate: "Ready" }) }),
      }),
    ).unwrap();

    const [sessionId] = vi.mocked(piRpcStartSession).mock.calls[0];
    expect(piRpcSendRaw).toHaveBeenCalledWith(
      sessionId,
      JSON.stringify({ type: "set_thinking_level", level: "high" }),
    );
    const thinkingCallOrder = vi
      .mocked(piRpcSendRaw)
      .mock.calls.findIndex(([, payload]) => payload.includes("set_thinking_level"));
    expect(vi.mocked(piRpcSendRaw).mock.invocationCallOrder[thinkingCallOrder]).toBeLessThan(
      vi.mocked(piRpcSendInput).mock.invocationCallOrder[0],
    );
  });

  it("explicit per-run thinking override wins over the saved default thinking level", async () => {
    const store = createTestStore();
    store.dispatch(
      aiSessionDefaultChanged({ role: "implementation", field: "thinking", value: "high" }),
    );

    await (store.dispatch as AppDispatch)(
      startKanbanSchedulerDispatcher({
        task: task({ kanban: metadata({ scheduler: null, substate: "Ready" }) }),
        sessionOverrides: { thinkingLevel: "low" },
      }),
    ).unwrap();

    const rawPayloads = vi.mocked(piRpcSendRaw).mock.calls.map(([, payload]) => payload);
    expect(rawPayloads).toContain(JSON.stringify({ type: "set_thinking_level", level: "low" }));
    expect(rawPayloads).not.toContain(
      JSON.stringify({ type: "set_thinking_level", level: "high" }),
    );
  });

  it("sends no thinking command when the saved default is cleared and no override is selected", async () => {
    const store = createTestStore();

    await (store.dispatch as AppDispatch)(
      startKanbanSchedulerDispatcher({
        task: task({ kanban: metadata({ scheduler: null, substate: "Ready" }) }),
      }),
    ).unwrap();

    const rawPayloads = vi.mocked(piRpcSendRaw).mock.calls.map(([, payload]) => payload);
    expect(rawPayloads.some((payload) => payload.includes("set_thinking_level"))).toBe(false);
  });

  it("falls back to Pi default and records a warning when the saved thinking level is unavailable", async () => {
    vi.mocked(piRpcGetAvailableThinkingLevels).mockResolvedValueOnce({
      levels: ["off", "low", "medium"],
    });
    const store = createTestStore();
    store.dispatch(
      aiSessionDefaultChanged({ role: "implementation", field: "thinking", value: "xhigh" }),
    );

    await (store.dispatch as AppDispatch)(
      startKanbanSchedulerDispatcher({
        task: task({ kanban: metadata({ scheduler: null, substate: "Ready" }) }),
      }),
    ).unwrap();

    const rawPayloads = vi.mocked(piRpcSendRaw).mock.calls.map(([, payload]) => payload);
    expect(rawPayloads.some((payload) => payload.includes("set_thinking_level"))).toBe(false);
    expect(store.getState().uiPrefs.workspaceError).toContain(
      "Default Pi thinking level xhigh is unavailable",
    );
    expect(store.getState().uiPrefs.workspaceError).toContain("using Pi default");
  });

  it("applies explicit session overrides before the initial Kanban prompt", async () => {
    const store = createTestStore();
    const selection = { model: { provider: "openai", id: "gpt-5" }, thinkingLevel: "high" };
    const confirmed = vi.mocked(piRpcSendRawAndWaitForResponsePayload);
    confirmed.mockResolvedValue({
      sessionId: "fixture",
      command: "get_state",
      success: true,
      data: { model: selection.model },
    });
    await (store.dispatch as AppDispatch)(
      startKanbanSchedulerDispatcher({
        task: task({ kanban: metadata({ scheduler: null, substate: "Ready" }) }),
        sessionOverrides: selection,
      }),
    ).unwrap();

    const [sessionId] = vi.mocked(piRpcStartSession).mock.calls[0];
    expect(sessionId).toMatch(/^kanban-task-workflow-/);
    expect(confirmed.mock.calls.map(([, json]) => JSON.parse(json))).toContainEqual(
      expect.objectContaining({ type: "set_model", provider: "openai", modelId: "gpt-5" }),
    );
    expect(piRpcSendRaw).toHaveBeenCalledWith(
      sessionId,
      JSON.stringify({ type: "set_thinking_level", level: "high" }),
    );
    const modelIndex = confirmed.mock.calls.findIndex(([, json]) => json.includes("set_model"));
    const thinkingIndex = vi
      .mocked(piRpcSendRaw)
      .mock.calls.findIndex(([, json]) => json.includes("set_thinking_level"));
    const capabilityOrder = vi.mocked(piRpcGetAvailableThinkingLevels).mock.invocationCallOrder[0];
    expect(confirmed.mock.invocationCallOrder[modelIndex]).toBeLessThan(capabilityOrder);
    expect(capabilityOrder).toBeLessThan(
      vi.mocked(piRpcSendRaw).mock.invocationCallOrder[thinkingIndex],
    );
    const rawOrder = vi.mocked(piRpcSendRaw).mock.invocationCallOrder;
    const inputOrder = vi.mocked(piRpcSendInput).mock.invocationCallOrder;
    expect(Math.max(...rawOrder)).toBeLessThan(inputOrder[0]);
    expect(latestKanbanMetadata().scheduler?.executionModel).toBe(
      "openai/gpt-5 (explicit Start override)",
    );
  });

  it("records a failed board startup with no input when the chosen model is refused", async () => {
    const confirmed = vi.mocked(piRpcSendRawAndWaitForResponsePayload);
    confirmed.mockResolvedValue({
      sessionId: "fixture",
      command: "set_model",
      success: false,
      error: "model unavailable",
      data: null,
    });
    const store = createTestStore();
    await expect(
      store
        .dispatch(
          startKanbanSchedulerDispatcher({
            task: task({ kanban: metadata({ scheduler: null, substate: "Ready" }) }),
            sessionOverrides: { model: { provider: "openai", id: "gpt-5" } },
          }),
        )
        .unwrap(),
    ).rejects.toContain("model unavailable");
    expect(
      confirmed.mock.calls.filter(([, json]) => JSON.parse(json).type === "set_model"),
    ).toHaveLength(2);
    expect(piRpcSendInput).not.toHaveBeenCalled();
    expect(store.getState().harness.piRpcSessionIds).toEqual([]);
    expect(store.getState().uiPrefs.workspaceError).toBeNull();
    expect(latestKanbanMetadata().scheduler).toMatchObject({
      runState: "failed",
      lastOutcome: expect.stringContaining("No prompt was sent"),
    });
  });

  describe("Resume from a freshly scanned recorded task", () => {
    beforeEach(() => {
      vi.mocked(piRpcSendRawAndWaitForResponsePayload).mockResolvedValue({
        sessionId: "kanban-task-workflow-1",
        command: "get_state",
        success: true,
        data: {
          sessionName: "T0207 preserved operator name",
          model: { provider: "fixture", id: "saved" },
          thinkingLevel: "off",
          levels: ["off"],
        },
      });
      vi.mocked(readWorkspaceFile).mockImplementation(async (path) =>
        path.endsWith("kanban.json") ? JSON.stringify(metadata()) : "# Trace\n",
      );
      vi.mocked(scanCurrentWorkspace).mockResolvedValue(
        makeWorkspaceSummary({ epics: [makeEpicSummary({ tasks: [task()] })] }),
      );
    });

    it.each(["initial", "after-file-lookup"])(
      "refuses a new-identity exact-file duplicate %s without startup/input or writes",
      async (when) => {
        const store = createTestStore();
        const connectExactFile = () => {
          store.dispatch(sessionConnecting("selected-resume"));
          store.dispatch(sessionConnected("selected-resume"));
          store.dispatch(
            piRpcSessionRegistered({ cockpitSessionId: 37, rpcSessionId: "selected-resume" }),
          );
          store.dispatch(
            sessionPathUpdated({
              sessionId: "selected-resume",
              sessionPath: metadata().scheduler!.piSessionPath,
            }),
          );
        };
        let resolveLookup: ((path: string) => void) | undefined;
        if (when === "initial") connectExactFile();
        else
          vi.mocked(piRpcResolveSessionPath).mockImplementationOnce(
            () =>
              new Promise((resolve) => {
                resolveLookup = resolve;
              }),
          );
        const pending = store.dispatch(resumeKanbanSchedulerDispatcher({ task: task() }));
        if (when === "after-file-lookup") {
          await vi.waitFor(() => expect(resolveLookup).toBeDefined());
          connectExactFile();
          resolveLookup!(metadata().scheduler!.piSessionPath!);
        }
        await expect(pending.unwrap()).rejects.toContain("already live");
        expect(piRpcStartSession).not.toHaveBeenCalled();
        expect(piRpcSendInput).not.toHaveBeenCalled();
        expect(writeWorkspaceFile).not.toHaveBeenCalled();
        expect(createWorkspaceFile).not.toHaveBeenCalled();
        expect(store.getState().harness.piRpcSessionIds).toEqual([37]);
      },
    );

    it("lands explicit Kanban Resume in Sidebar Pi Sessions and Cockpit Session over an existing tab", async () => {
      const store = createTestStore();
      store.dispatch(sidebarViewChanged("project"));
      store.dispatch(cockpitRailPanelSet("trace"));
      store.dispatch(userTabActivated("project-file:/ws/README.md"));

      await (store.dispatch as AppDispatch)(
        resumeKanbanSchedulerDispatcher({ task: task() }),
      ).unwrap();

      const state = store.getState();
      expect(state.harness.liveCockpitSessionId).toBe(12);
      expect(state.harness.piRpcSessionLabelByCockpitId[12]).toBe("T0207 preserved operator name");
      expect(state.uiPrefs.sidebarView).toBe("pi-sessions");
      expect(state.uiPrefs.cockpitVisible).toBe(true);
      expect(state.uiPrefs.activeCockpitRailPanel).toBe("session");
      expect(state.tabs.activeTabId).toBe(LIVE_COCKPIT_TAB_ID);
    });

    it.each([null, "off"])(
      "uses Implementation thinking only if saved Resume thinking is missing (%s)",
      async (savedThinking) => {
        const store = createTestStore();
        store.dispatch(
          aiSessionDefaultChanged({ role: "planner", field: "thinking", value: "low" }),
        );
        store.dispatch(
          aiSessionDefaultChanged({ role: "implementation", field: "thinking", value: "high" }),
        );
        const model = { provider: "fixture", id: "saved" };
        vi.mocked(piRpcLoadSessionActivity).mockResolvedValueOnce({
          sessionPath: metadata().scheduler!.piSessionPath!,
          entries: [],
          savedSettings: { model, thinkingLevel: savedThinking },
        });
        const payload = vi.mocked(piRpcSendRawAndWaitForResponsePayload);
        payload.mockImplementation(async (sessionId, json) => ({
          sessionId,
          command: JSON.parse(json).type,
          success: true,
          data: {
            sessionName: "Preserved task",
            model,
            thinkingLevel: "off",
            levels: ["off", "low", "high"],
          },
        }));

        await store.dispatch(resumeKanbanSchedulerDispatcher({ task: task() })).unwrap();
        const configs = payload.mock.calls
          .map(([, json]) => JSON.parse(json))
          .filter(({ type }) => type.startsWith("set_"));
        expect(configs).toEqual(
          savedThinking === null
            ? [expect.objectContaining({ type: "set_thinking_level", level: "high" })]
            : [],
        );
        if (savedThinking === null) {
          const thinkingIndex = payload.mock.calls.findIndex(
            ([, json]) => JSON.parse(json).type === "set_thinking_level",
          );
          expect(payload.mock.invocationCallOrder[thinkingIndex]).toBeLessThan(
            vi.mocked(piRpcSendInput).mock.invocationCallOrder[0],
          );
        }
      },
    );

    it("reopens a restored task session in the background without input when asked not to continue", async () => {
      const store = createTestStore();
      store.dispatch(sidebarViewChanged("project"));
      store.dispatch(userTabActivated("project-file:/ws/README.md"));

      await (store.dispatch as AppDispatch)(
        resumeKanbanSchedulerDispatcher({ task: task(), restore: { sendContinue: false } }),
      ).unwrap();

      const state = store.getState();
      expect(piRpcStartSession).toHaveBeenCalledTimes(1);
      expect(piRpcSendInput).not.toHaveBeenCalled();
      expect(state.harness.piRpcSessionIds).toEqual([12]);
      expect(state.harness.liveCockpitSessionId).toBeNull();
      expect(state.uiPrefs.sidebarView).toBe("project");
      expect(state.tabs.activeTabId).toBe("project-file:/ws/README.md");
    });

    it.each([false, true])(
      "applies native Resume choices before confirming registration (model refused: %s)",
      async (refused) => {
        const target = task();
        const model = { provider: "fixture", id: "chosen" };
        const claim = { sessionId: "coordinator", requestId: "resume-request" };
        vi.mocked(taskStartOperation).mockResolvedValueOnce({
          status: "claimed",
          taskPath: target.path,
          selection: { model, thinkingLevel: "high" },
        });
        let active = { id: "saved", provider: "fixture" };
        let thinkingLevel = "off";
        const operations: string[] = [];
        vi.mocked(piRpcSendRawAndWaitForResponsePayload).mockImplementation(
          async (sessionId, raw) => {
            const { type, modelId, provider, level } = JSON.parse(raw);
            operations.push(type);
            if (type === "set_model" && refused)
              return { sessionId, command: type, success: false, data: null };
            if (type === "set_model") active = { id: modelId, provider };
            if (type === "set_thinking_level") thinkingLevel = level;
            return {
              sessionId,
              command: type,
              success: true,
              data: {
                sessionName: "Retained worker",
                model: active,
                thinkingLevel,
                levels: ["off", "high"],
              },
            };
          },
        );
        const store = createTestStore();
        const pending = store
          .dispatch(
            resumeKanbanSchedulerDispatcher({
              task: target,
              taskStartClaim: claim,
              restore: { sendContinue: false },
            }),
          )
          .unwrap();
        if (refused) {
          await expect(pending).rejects.toContain("No prompt was sent");
          expect(operations.filter((command) => command === "set_model")).toHaveLength(2);
          expect(operations).not.toContain("set_thinking_level");
          expect(writeWorkspaceFile).not.toHaveBeenCalled();
          expect(store.getState().harness.piRpcSessionIds).toEqual([]);
        } else {
          await pending;
          expect(operations.indexOf("set_model")).toBeLessThan(
            operations.indexOf("set_thinking_level"),
          );
          expect(active).toEqual(model);
          expect(thinkingLevel).toBe("high");
          expect(store.getState().harness.piRpcSessionIds).toEqual([12]);
        }
        expect(taskStartOperation).toHaveBeenLastCalledWith(claim, "verify");
        expect(piRpcSendInput).not.toHaveBeenCalled();
      },
    );

    it("sends exactly one continue for a restored running task session and keeps the view", async () => {
      const store = createTestStore();
      store.dispatch(sidebarViewChanged("project"));

      await (store.dispatch as AppDispatch)(
        resumeKanbanSchedulerDispatcher({ task: task(), restore: { sendContinue: true } }),
      ).unwrap();

      expect(piRpcSendInput).toHaveBeenCalledTimes(1);
      expect(piRpcSendInput).toHaveBeenCalledWith(
        resumedRpcId,
        "Continue from where you left off.",
      );
      expect(store.getState().uiPrefs.sidebarView).toBe("project");
    });

    it("keeps one live worker when resumed again with the ended tab still open", async () => {
      vi.mocked(piRpcStartSession).mockResolvedValueOnce(12).mockResolvedValueOnce(13);
      persistedFiles.set(`${task().path}/kanban.json`, JSON.stringify(metadata()));
      const store = createTestStore();
      const resume = () =>
        (store.dispatch as AppDispatch)(
          resumeKanbanSchedulerDispatcher({ task: task({ kanban: latestKanbanMetadata() }) }),
        ).unwrap();
      const traceability = () => {
        const state = store.getState();
        return deriveKanbanSessionTraceability(
          task({ kanban: latestKanbanMetadata() }),
          selectActivePiRpcCockpitSessionIds(state),
          { localSessionPath: latestKanbanMetadata().scheduler!.piSessionPath },
          state.harness.piRpcSessionIdByCockpitId,
          selectSessionPaths(state),
        );
      };
      const endWorker = (cockpitSessionId: number) =>
        store.dispatch(
          sessionDisconnected(store.getState().harness.piRpcSessionIdByCockpitId[cockpitSessionId]),
        );

      await resume();
      endWorker(12);
      expect(traceability().resumeAvailable).toBe(true);
      await resume();

      expect(traceability()).toMatchObject({ liveLinkedSession: true, resumeAvailable: false });
      expect(selectActivePiRpcCockpitSessionIds(store.getState())).toEqual([13]);
      endWorker(13);
      expect(traceability().resumeAvailable).toBe(true);
    });

    it("persists a generated Pi N name when a resumed legacy session is unnamed", async () => {
      vi.mocked(piRpcSendRawAndWaitForResponsePayload).mockResolvedValue({
        sessionId: resumedRpcId,
        command: "get_state",
        data: {
          model: { provider: "fixture", id: "saved" },
          thinkingLevel: "off",
          levels: ["off"],
        },
        success: true,
      });
      const store = createTestStore();

      await (store.dispatch as AppDispatch)(
        resumeKanbanSchedulerDispatcher({ task: task() }),
      ).unwrap();

      expect(piRpcSendRawAndWaitForResponse).toHaveBeenCalledWith(
        resumedRpcId,
        JSON.stringify({ type: "set_session_name", name: "Pi 12" }),
        ["set_session_name"],
      );
      expect(store.getState().harness.piRpcSessionLabelByCockpitId[12]).toBe("Pi 12");
    });

    it("preserves explicit Kanban task context and loads cockpit task artifacts on Resume", async () => {
      const store = createTestStore();
      const resumedTask = task();

      await (store.dispatch as AppDispatch)(
        resumeKanbanSchedulerDispatcher({ task: resumedTask }),
      ).unwrap();

      const context = store.getState().harness.piRpcSessionContextByCockpitId[12];
      expect(context).toMatchObject({
        rpcSessionId: resumedRpcId,
        runId: "workflow-1",
        taskId: "T0207",
        taskSlug: "kanban-cockpit-open-resume-fixes",
        taskPath: resumedTask.path,
      });
      expect(mockProcessTaskActivatedForLivePiRpcSession).toHaveBeenCalledWith({
        sessionId: 12,
        taskPath: resumedTask.path,
      });
    });

    it("suppresses continuation input when old session history ends with assistant output", async () => {
      vi.mocked(piRpcLoadSessionActivity).mockResolvedValueOnce({
        sessionPath: "/session.jsonl",
        entries: [
          { type: "user-input", text: "resume work", ts: 1000 },
          { type: "status", status: "connected", ts: 1001 },
          { type: "text", delta: "Done. Please review the PR.", ts: 1002 },
        ],
      });
      const store = createTestStore();

      await (store.dispatch as AppDispatch)(
        resumeKanbanSchedulerDispatcher({ task: task() }),
      ).unwrap();

      expect(piRpcStartSession).toHaveBeenCalledWith(
        resumedRpcId,
        undefined,
        expect.objectContaining({ sessionPath: "/Users/test/.pi/agent/sessions/workflow-1.jsonl" }),
      );
      expect(piRpcSendRawAndWaitForResponse).not.toHaveBeenCalledWith(
        expect.any(String),
        expect.stringContaining("resume_session"),
        expect.anything(),
      );
      expect(piRpcSendInput).not.toHaveBeenCalled();

      const state = store.getState();
      expect(state.harness.sessionStatuses[12]).toBeUndefined();
      expect(state.piRpc.sessions[startedRpcId()]).toMatchObject({
        isConnected: true,
        isRunning: false,
      });
      expect(selectActivePiRpcCockpitSessionIds(state)).toEqual([12]);
      const resumedTask = task({ kanban: latestKanbanMetadata() });
      expect(
        deriveKanbanSessionTraceability(
          resumedTask,
          selectActivePiRpcCockpitSessionIds(state),
          { localSessionPath: "/Users/test/.pi/agent/sessions/workflow-1.jsonl" },
          state.harness.piRpcSessionIdByCockpitId,
        ),
      ).toMatchObject({ liveLinkedSession: true, resumeAvailable: false });
      vi.mocked(scanCurrentWorkspace).mockResolvedValueOnce(
        makeWorkspaceSummary({ epics: [makeEpicSummary({ tasks: [resumedTask] })] }),
      );
      await expect(
        store.dispatch(resumeKanbanSchedulerDispatcher({ task: resumedTask })).unwrap(),
      ).rejects.toContain("already live");
      expect(piRpcStartSession).toHaveBeenCalledTimes(1);
      expect(piRpcSendInput).not.toHaveBeenCalled();
      expect(state.harness.liveCockpitSessionId).toBe(12);
      expect(state.uiPrefs.sidebarView).toBe("pi-sessions");
      expect(state.uiPrefs.cockpitVisible).toBe(true);
      expect(state.uiPrefs.activeCockpitRailPanel).toBe("session");
      expect(state.tabs.activeTabId).toBe(LIVE_COCKPIT_TAB_ID);
      const piState = state.piRpc.sessions[startedRpcId()];
      expect(
        piState?.activityLog.filter(
          (entry: { type: string; text?: string }) =>
            entry.type === "user-input" && entry.text === "resume work",
        ),
      ).toHaveLength(1);
    });

    it("fails Kanban Resume before starting a new Pi session when no session path is recorded", async () => {
      vi.mocked(piRpcResolveSessionPath).mockResolvedValueOnce(null);
      const store = createTestStore();
      const noPathScheduler = { ...metadata().scheduler!, piSessionPath: null };
      vi.mocked(readWorkspaceFile).mockImplementation(async (path) =>
        path.endsWith("kanban.json")
          ? JSON.stringify(metadata({ scheduler: noPathScheduler }))
          : "# Trace\n",
      );
      vi.mocked(scanCurrentWorkspace).mockResolvedValueOnce(
        makeWorkspaceSummary({
          epics: [
            makeEpicSummary({
              tasks: [task({ kanban: metadata({ scheduler: noPathScheduler }) })],
            }),
          ],
        }),
      );

      await expect(
        (store.dispatch as AppDispatch)(
          resumeKanbanSchedulerDispatcher({
            task: task({ kanban: metadata({ scheduler: noPathScheduler }) }),
          }),
        ).unwrap(),
      ).rejects.toContain(
        "Could not locate preserved AI session file for run workflow-1 on this machine",
      );

      expect(piRpcResolveSessionPath).toHaveBeenCalledWith(null);
      expect(store.getState().uiPrefs.workspaceError).toBeNull();
      expect(piRpcStartSession).not.toHaveBeenCalled();
      expect(piRpcSendRawAndWaitForResponse).not.toHaveBeenCalled();
    });

    it("fails Kanban Resume before starting a new Pi session when the session file is missing", async () => {
      vi.mocked(piRpcResolveSessionPath).mockResolvedValueOnce(null);
      const store = createTestStore();

      await expect(
        (store.dispatch as AppDispatch)(resumeKanbanSchedulerDispatcher({ task: task() })).unwrap(),
      ).rejects.toContain(
        "Could not locate preserved AI session file for run workflow-1 on this machine",
      );

      expect(piRpcStartSession).not.toHaveBeenCalled();
      expect(piRpcSendRawAndWaitForResponse).not.toHaveBeenCalled();
    });

    it("explicitly resumes timeout metadata", async () => {
      const store = createTestStore();
      const data = metadata();
      data.scheduler!.runState = "timeout";
      const existing = JSON.stringify(data);
      vi.mocked(readWorkspaceFile).mockImplementation(async (path) =>
        path.endsWith("kanban.json") ? existing : "# Trace\n\nEarlier evidence.\n",
      );
      expect(piRpcStartSession).not.toHaveBeenCalled();
      await (store.dispatch as AppDispatch)(
        resumeKanbanSchedulerDispatcher({ task: task({ kanban: data }) }),
      ).unwrap();
      const writes = vi
        .mocked(writeWorkspaceFile)
        .mock.calls.filter(([path]) => path.endsWith("kanban.json"));
      expect(writes).toHaveLength(1);
      const output = JSON.parse(writes[0][1]);
      expect(output.scheduler.runState).toBe("running");
      expect(piRpcSendInput).toHaveBeenCalledWith(
        resumedRpcId,
        "Continue from where you left off.",
      );
      expect(
        vi.mocked(writeWorkspaceFile).mock.calls.find(([path]) => path.endsWith("trace.md"))?.[1],
      ).toContain("Earlier evidence.");
    });

    it("admits the exact preserved session before sending only the exact continuation input", async () => {
      const store = createTestStore();

      await (store.dispatch as AppDispatch)(
        resumeKanbanSchedulerDispatcher({ task: task() }),
      ).unwrap();

      expect(piRpcStartSession).toHaveBeenCalledWith(
        resumedRpcId,
        undefined,
        expect.objectContaining({ sessionPath: "/Users/test/.pi/agent/sessions/workflow-1.jsonl" }),
      );
      expect(piRpcSendRawAndWaitForResponse).not.toHaveBeenCalledWith(
        expect.any(String),
        expect.stringContaining("resume_session"),
        expect.anything(),
      );
      expect(vi.mocked(piRpcStartSession).mock.calls[0]?.[2]).not.toHaveProperty(
        "freshConversation",
      );
      expect(piRpcSendInput).toHaveBeenCalledTimes(1);
      const [sessionId, message] = vi.mocked(piRpcSendInput).mock.calls[0];
      expect(sessionId).toEqual(resumedRpcId);
      expect(message).toBe("Continue from where you left off.");
      const switchReadyCallOrder = vi.mocked(piRpcStartSession).mock.invocationCallOrder;
      const inputCallOrder = vi.mocked(piRpcSendInput).mock.invocationCallOrder;
      expect(switchReadyCallOrder[0]).toBeLessThan(inputCallOrder[0]);

      const piState = store.getState().piRpc.sessions[startedRpcId()];
      expect(
        piState?.activityLog.filter(
          (entry: { type: string; text?: string }) =>
            entry.type === "user-input" && entry.text === "Continue from where you left off.",
        ),
      ).toHaveLength(1);
    });

    it("waits for exact-file native startup readiness before sending continuation input", async () => {
      const store = createTestStore();
      let markSwitchReady: () => void = () => {
        throw new Error("startup readiness resolver was not initialized");
      };
      vi.mocked(piRpcStartSession).mockImplementationOnce(
        () =>
          new Promise<number>((resolve) => {
            markSwitchReady = () => resolve(12);
          }),
      );

      const dispatched = (store.dispatch as AppDispatch)(
        resumeKanbanSchedulerDispatcher({ task: task() }),
      ).unwrap();
      await vi.waitFor(() => expect(piRpcStartSession).toHaveBeenCalledTimes(1));

      expect(piRpcSendInput).not.toHaveBeenCalled();
      expect(piRpcLoadSessionActivity).toHaveBeenCalledExactlyOnceWith(
        "/Users/test/.pi/agent/sessions/workflow-1.jsonl",
      );
      markSwitchReady();
      await dispatched;

      expect(piRpcSendInput).toHaveBeenCalledWith(
        resumedRpcId,
        "Continue from where you left off.",
      );
    });
  });
});
