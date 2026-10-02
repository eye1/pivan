import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTestStore } from "./factories/store";
import {
  makeEpicSummary,
  makeKanbanMetadata,
  makeTaskSummary,
  makeWorkspaceSummary,
} from "./factories/index";
import {
  startKanbanSchedulerDispatcher,
  resumeKanbanSchedulerDispatcher,
} from "../features/kanban/state/kanbanThunks";
import { kanbanStartClaim } from "../services/taskReady";
import {
  piRpcSendInput,
  piRpcStartSession,
  piRpcResolveSessionPath,
  piRpcLoadSessionActivity,
} from "../services/piRpc";
import {
  sessionConnected,
  sessionDisconnected,
} from "../features/session-interaction/state/piRpcSlice";
import { scanCurrentWorkspace } from "../services/workspace";
import {
  agentBusy,
  harnessSessionEnded,
  piRpcSessionRegistered,
} from "../store/slices/harnessSlice";
import type { KanbanMetadata } from "../shared/kanban";
import { deriveKanbanCards } from "../features/kanban/model/kanbanBoard";

// Real workflows, semantic session adapter, policy, codecs, preferences, activation and reducers.
// Only native/RPC/filesystem/template transport is replaced. This is NOT disk evidence.
const boundary = vi.hoisted(() => ({ files: new Map<string, string>(), order: [] as string[] }));
const task = makeTaskSummary({
  id: "T0995",
  slug: "fixture",
  path: "/ws/epics/E0005-fixture/T0995-fixture",
  statusText: "🟡 Not started",
  taskCreationState: "finalized",
  kanban: makeKanbanMetadata({
    schemaVersion: 3,
    phaseDeclaredAt: null,
    localValidation: { version: 2, legacyFailure: null, requirements: [], observations: [] },
    currentLane: "Intake",
    substate: "Ready",
    scheduler: null,
    successor: "epics/E0005-fixture/T0996-fixture",
  }),
});
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null) }));
vi.mock("../services/taskReady", () => ({
  kanbanStartClaim: vi.fn(async (_path: string, token?: string) => {
    boundary.order.push(token ? "release" : "claim");
    return "claim-token";
  }),
  taskReadyOperation: vi.fn(async () => ({ status: "claimed" })),
}));
vi.mock("../services/workspace", () => ({
  scanCurrentWorkspace: vi.fn(async () => {
    boundary.order.push("scan");
    const persisted = boundary.files.get(`${task.path}/kanban.json`);
    return makeWorkspaceSummary({
      root: "/ws",
      epics: [
        makeEpicSummary({
          tasks: [{ ...task, kanban: persisted ? JSON.parse(persisted) : task.kanban }],
        }),
      ],
    });
  }),
  readWorkspaceFile: vi.fn(async (path: string) => {
    if (!boundary.files.has(path)) throw new Error(`missing ${path}`);
    return boundary.files.get(path)!;
  }),
  writeWorkspaceFile: vi.fn(async (path: string, text: string, expected?: string) => {
    if (expected !== undefined && boundary.files.get(path) !== expected) {
      throw new Error("Workspace file changed since read; reread current state");
    }
    boundary.order.push(`write:${path.split("/").pop()}`);
    boundary.files.set(path, text);
  }),
  createWorkspaceFile: vi.fn(async (path: string, name: string, text: string) => {
    boundary.order.push(`create:${name}`);
    boundary.files.set(`${path}/${name}`, text);
    return `${path}/${name}`;
  }),
}));
vi.mock("../services/promptTemplates", () => ({
  readWorkspacePromptTemplate: vi.fn(async (id: string) => ({
    id,
    relativePath: id,
    path: `/ws/${id}`,
    content:
      {
        "kanban-dispatcher":
          "{{taskId}} {{taskSlug}} {{taskPath}} {{taskStatePath}} {{runId}} {{lane}} {{policySummary}} {{hitlGateSummary}} {{executionNotesBlock}} {{pivanTaskBacklinkBlock}} {{terminalVerifierCommand}}",
        "kanban-preflight-resume": "{{taskId}} {{runId}}",
        "kanban-running-resume": "{{taskId}} {{cockpitSessionId}} {{rpcSessionId}} {{runId}}",
        "kanban-interrupted-resume": "{{taskId}} {{runId}}",
        "kanban-clean-session-resume":
          "{{taskId}} {{rpcSessionId}} {{sessionPath}} {{resumeInstruction}}",
      }[id] ?? "{{taskId}}",
  })),
}));
vi.mock("../services/piRpc", () => ({
  piRpcStartSession: vi.fn(async () => {
    boundary.order.push("launch");
    return 12;
  }),
  piRpcBuildKanbanSessionPath: vi.fn(async () => "/fixture/session.jsonl"),
  piRpcSendInput: vi.fn(async () => {
    boundary.order.push("input");
  }),
  piRpcSendRawAndWaitForResponse: vi.fn(async (_id: string, raw: string) => {
    boundary.order.push(JSON.parse(raw).type);
  }),
  piRpcSendRawAndWaitForResponsePayload: vi.fn(async () => {
    boundary.order.push("get_state");
    return {
      command: "get_state",
      data: { sessionName: "Fixture retained name", model: { provider: "fixture", id: "model" } },
    };
  }),
  piRpcGetAvailableModelsSnapshot: vi.fn(async () => ({ models: [] })),
  piRpcGetAvailableThinkingLevels: vi.fn(async () => ({ levels: [] })),
  piRpcGetSettingsSnapshot: vi.fn(async () => ({ settings: {} })),
  piRpcUpdateSessionShellContext: vi.fn(async () => undefined),
  piRpcResolveSessionPath: vi.fn(async () => "/fixture/session.jsonl"),
  piRpcLoadSessionActivity: vi.fn(async () => ({
    entries: [],
    sessionPath: "/fixture/session.jsonl",
  })),
}));
function persisted(): KanbanMetadata {
  return JSON.parse(boundary.files.get(`${task.path}/kanban.json`)!);
}
function disconnectRecordedSession(store: ReturnType<typeof createTestStore>) {
  const rpc = persisted().scheduler!.piSession!.split(/\s+/)[0]!;
  // The native exit path supplies both transport and activity facts.
  store.dispatch(sessionDisconnected(rpc));
  store.dispatch(harnessSessionEnded({ sessionId: 12 }));
}
describe("connected Kanban workflow baseline", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    boundary.files.clear();
    boundary.order.length = 0;
    boundary.files.set(`${task.path}/kanban.json`, JSON.stringify(task.kanban));
    for (const name of ["trace.md", "checklist.md", "plan.md"])
      boundary.files.set(`${task.path}/${name}`, `# ${name}\n`);
  });
  it("connects admitted background Start, task artifacts and explicit Resume without losing identity or consent fields", async () => {
    const store = createTestStore();
    const selection = store.getState().selection;
    await store
      .dispatch(
        startKanbanSchedulerDispatcher({
          task,
          hitlGates: { reviewPr: true },
          navigation: { stayInKanban: true },
        }),
      )
      .unwrap();
    const running = persisted();
    expect(running.scheduler?.runState).toBe("running");
    expect(running.scheduler?.taskPath).toBe(task.path);
    expect(running.successor).toBe(task.kanban?.successor);
    expect(running.hitlGates).toEqual({
      qaManualSmoke: false,
      reviewPr: true,
      deployRelease: false,
    });
    expect(store.getState().selection).toEqual(selection);
    expect(store.getState().harness.liveCockpitSessionId).toBeNull();
    expect(store.getState().sessions.byId[12]?.taskPath).toBe(task.path);
    expect(boundary.order[0]).toBe("claim");
    expect(boundary.order.indexOf("launch")).toBeGreaterThan(
      boundary.order.indexOf("write:kanban.json"),
    );
    expect(boundary.order.indexOf("input")).toBeGreaterThan(
      boundary.order.indexOf("set_session_name"),
    );
    expect(piRpcSendInput).toHaveBeenCalledTimes(1);
    await expect(
      store
        .dispatch(resumeKanbanSchedulerDispatcher({ task: { ...task, kanban: running } }))
        .unwrap(),
    ).rejects.toMatchObject({ message: expect.stringContaining("already live") });
    expect(boundary.order).not.toContain("resume_session");
    disconnectRecordedSession(store);
    await store
      .dispatch(resumeKanbanSchedulerDispatcher({ task: { ...task, kanban: running } }))
      .unwrap();
    expect(store.getState().harness.liveCockpitSessionId).toBe(12);
    expect(store.getState().sessions.byId[12]?.taskPath).toBe(task.path);
    expect(store.getState().uiPrefs.sidebarView).toBe("pi-sessions");
    expect(persisted().scheduler?.piSessionName).toBe("Fixture retained name");
    expect(persisted().successor).toBe(running.successor);
    expect(persisted().hitlGates).toEqual(running.hitlGates);
    expect(piRpcSendInput).toHaveBeenLastCalledWith(expect.any(String), "resume work");
    expect(boundary.order.lastIndexOf("input")).toBeGreaterThan(
      boundary.order.lastIndexOf("get_state"),
    );
    expect(piRpcStartSession).toHaveBeenLastCalledWith(
      expect.any(String),
      undefined,
      expect.objectContaining({ sessionPath: "/fixture/session.jsonl" }),
    );
    expect(boundary.order).not.toContain("resume_session");
    expect(
      boundary.order.filter((event) =>
        ["set_session_name", "get_state", "resume_session", "input"].includes(event),
      ),
    ).toEqual(["set_session_name", "get_state", "input", "get_state", "input"]);
  });
  it.each(
    (["Coding", "QA", "Review/PR", "Integrate"] as const).flatMap((lane) =>
      Array.from({ length: 8 }, (_, mask) => ({
        lane,
        gates: {
          qaManualSmoke: Boolean(mask & 1),
          reviewPr: Boolean(mask & 2),
          deployRelease: Boolean(mask & 4),
        },
      })),
    ),
  )(
    "Resume preserves saved $lane and gates $gates over stale projections",
    async ({ lane, gates }) => {
      const store = createTestStore();
      await store.dispatch(startKanbanSchedulerDispatcher({ task, hitlGates: gates })).unwrap();
      disconnectRecordedSession(store);
      const running = persisted();
      const before = {
        ...running,
        currentLane: lane,
        substate: "Needs operator",
        hitlGates: gates,
        forbiddenActions: ["No manual production changes"],
        scheduler: { ...running.scheduler!, runState: "needs-operator", stopRequested: true },
      };
      boundary.files.set(`${task.path}/kanban.json`, JSON.stringify(before));
      // Even the fresh scan can precede a newer metadata read. The disk snapshot wins.
      vi.mocked(scanCurrentWorkspace).mockResolvedValueOnce(
        makeWorkspaceSummary({
          epics: [makeEpicSummary({ tasks: [{ ...task, kanban: running }] })],
        }),
      );
      await store
        .dispatch(
          resumeKanbanSchedulerDispatcher({
            task: {
              ...task,
              kanban: {
                ...running,
                hitlGates: {
                  qaManualSmoke: !gates.qaManualSmoke,
                  reviewPr: !gates.reviewPr,
                  deployRelease: !gates.deployRelease,
                },
              },
            },
          }),
        )
        .unwrap();
      expect(persisted().hitlGates).toEqual(gates);
      expect(persisted().currentLane).toBe(lane);
      expect(persisted().substate).toBe(before.substate);
      expect(persisted().phaseDeclaredAt).toBe(before.phaseDeclaredAt);
      expect(persisted().localValidation).toEqual(before.localValidation);
      expect(persisted().forbiddenActions).toEqual(before.forbiddenActions);
      expect(persisted().scheduler?.stopRequested).toBe(false);
      expect(persisted().transitions).toEqual(before.transitions);
      expect(persisted().scheduler?.started).toBe(before.scheduler.started);
      const [card] = deriveKanbanCards(store.getState().workspace.summary!.epics);
      expect(card?.laneId).toBe(
        { Coding: "coding", QA: "qa", "Review/PR": "review-pr", Integrate: "integrate" }[lane],
      );
      expect(persisted().successor).toBe(before.successor);
      expect(persisted().implementationStartedAt).toBe(before.implementationStartedAt);
    },
  );
  async function succeededFixture() {
    const store = createTestStore();
    await store
      .dispatch(startKanbanSchedulerDispatcher({ task, hitlGates: { reviewPr: true } }))
      .unwrap();
    disconnectRecordedSession(store);
    const saved = persisted();
    saved.scheduler!.runState = "succeeded";
    saved.currentLane = "Review/PR";
    saved.substate = "Blocked";
    boundary.files.set(`${task.path}/kanban.json`, JSON.stringify(saved));
    vi.clearAllMocks();
    boundary.order.length = 0;
    return { store, saved };
  }
  it.each([false, true])(
    "resumes succeeded-unfinalized exact history with gates/name retained (awaiting input: %s)",
    async (awaitingInput) => {
      const { store, saved } = await succeededFixture();
      if (awaitingInput)
        vi.mocked(piRpcLoadSessionActivity).mockResolvedValueOnce({
          sessionPath: "/fixture/session.jsonl",
          entries: [{ type: "text", delta: "Please review the PR.", ts: 1 }],
        });
      await store
        .dispatch(resumeKanbanSchedulerDispatcher({ task: { ...task, kanban: saved } }))
        .unwrap();
      expect(piRpcResolveSessionPath).toHaveBeenCalledExactlyOnceWith("/fixture/session.jsonl");
      expect(piRpcStartSession).toHaveBeenCalledTimes(1);
      expect(persisted().hitlGates).toEqual(saved.hitlGates);
      expect(persisted().currentLane).toBe("Review/PR");
      expect(persisted().substate).toBe(saved.substate);
      expect(persisted().phaseDeclaredAt).toBe(saved.phaseDeclaredAt);
      expect(persisted().localValidation).toEqual(saved.localValidation);
      expect(persisted().scheduler?.started).toBe(saved.scheduler?.started);
      expect(persisted().scheduler?.continuationOf).toBe(saved.scheduler?.piSession);
      expect(persisted().scheduler?.piSessionName).toBe("Fixture retained name");
      expect(piRpcSendInput).toHaveBeenCalledTimes(awaitingInput ? 0 : 1);
      expect(boundary.order).not.toContain("resume_session");
      expect(piRpcStartSession).toHaveBeenCalledWith(
        expect.any(String),
        undefined,
        expect.objectContaining({ sessionPath: "/fixture/session.jsonl" }),
      );
      expect(boundary.order).not.toContain("set_session_name");
    },
  );
  it("cold UI cannot bypass native ownership, change saved gates or replay a prompt", async () => {
    const { saved } = await succeededFixture();
    const coldStore = createTestStore();
    const before = [...boundary.files];
    vi.mocked(piRpcStartSession).mockRejectedValueOnce(
      new Error("Resume refused: existing live Pivan worker"),
    );
    await expect(
      coldStore
        .dispatch(resumeKanbanSchedulerDispatcher({ task: { ...task, kanban: saved } }))
        .unwrap(),
    ).rejects.toBe("Failed to resume Kanban task run: Resume refused: existing live Pivan worker");
    expect(piRpcStartSession).toHaveBeenCalledWith(
      expect.any(String),
      undefined,
      expect.objectContaining({ sessionPath: "/fixture/session.jsonl" }),
    );
    expect(piRpcSendInput).not.toHaveBeenCalled();
    expect(piRpcLoadSessionActivity).not.toHaveBeenCalled();
    expect([...boundary.files]).toEqual(before);
    expect(persisted().hitlGates).toEqual(saved.hitlGates);
    expect(coldStore.getState().harness.piRpcSessionIds).toEqual([]);
  });
  it.each(["done", "cancelled task", "cancelled run", "live", "missing file"])(
    "rejects stale Resume for %s before launch or writes",
    async (negative) => {
      const { store, saved } = await succeededFixture();
      const fresh = { ...task, kanban: saved };
      if (negative === "done") fresh.statusText = "✅ Done";
      if (negative === "cancelled task") fresh.statusText = "❌ Cancelled";
      if (negative === "cancelled run") fresh.kanban.scheduler!.runState = "cancelled";
      if (negative === "live") {
        store.dispatch(sessionConnected(saved.scheduler!.piSession!.split(/\s+/)[0]!));
        store.dispatch(agentBusy({ sessionId: 12, now: 1 }));
      }
      if (negative === "missing file")
        vi.mocked(piRpcResolveSessionPath).mockResolvedValueOnce(null);
      vi.mocked(scanCurrentWorkspace).mockResolvedValueOnce(
        makeWorkspaceSummary({ epics: [makeEpicSummary({ tasks: [fresh] })] }),
      );
      const before = [...boundary.files];
      await expect(
        store.dispatch(resumeKanbanSchedulerDispatcher({ task })).unwrap(),
      ).rejects.toBeDefined();
      expect(piRpcStartSession).not.toHaveBeenCalled();
      expect(piRpcSendInput).not.toHaveBeenCalled();
      expect([...boundary.files]).toEqual(before);
    },
  );
  it("rechecks live identity after delayed file lookup without confusing a reused cockpit ID", async () => {
    const { store, saved } = await succeededFixture();
    vi.mocked(piRpcResolveSessionPath).mockImplementationOnce(async () => {
      store.dispatch(sessionConnected(saved.scheduler!.piSession!.split(/\s+/)[0]!));
      store.dispatch(agentBusy({ sessionId: 12, now: 1 }));
      return "/fixture/session.jsonl";
    });
    await expect(
      store.dispatch(resumeKanbanSchedulerDispatcher({ task })).unwrap(),
    ).rejects.toBeDefined();
    expect(piRpcStartSession).not.toHaveBeenCalled();
    store.dispatch(piRpcSessionRegistered({ cockpitSessionId: 12, rpcSessionId: "unrelated-rpc" }));
    await store
      .dispatch(resumeKanbanSchedulerDispatcher({ task: { ...task, kanban: saved } }))
      .unwrap();
    expect(piRpcStartSession).toHaveBeenCalledTimes(1);
  });

  it("rejects a newer checkpoint during Resume without overwriting or retrying", async () => {
    const { store, saved } = await succeededFixture();
    const newer = {
      ...saved,
      currentLane: "QA",
      substate: "Running",
      scheduler: { ...saved.scheduler!, runState: "running" },
    };
    vi.mocked(piRpcSendInput).mockImplementationOnce(async () => {
      boundary.files.set(`${task.path}/kanban.json`, JSON.stringify(newer));
    });
    const trace = boundary.files.get(`${task.path}/trace.md`);
    await expect(
      store.dispatch(resumeKanbanSchedulerDispatcher({ task })).unwrap(),
    ).rejects.toContain("Workspace file changed since read");
    expect(persisted()).toEqual(newer);
    expect(boundary.files.get(`${task.path}/trace.md`)).toBe(trace);
    expect(piRpcStartSession).toHaveBeenCalledTimes(1);
    expect(piRpcSendInput).toHaveBeenCalledTimes(1);
  });

  it("native refusal leaves files, selection and session facts unchanged", async () => {
    vi.mocked(kanbanStartClaim).mockRejectedValueOnce(new Error("native admission refused"));
    const store = createTestStore();
    const before = store.getState();
    const files = [...boundary.files];
    await expect(
      store.dispatch(startKanbanSchedulerDispatcher({ task })).unwrap(),
    ).rejects.toContain("native admission refused");
    expect([...boundary.files]).toEqual(files);
    expect(store.getState().selection).toEqual(before.selection);
    expect(store.getState().harness).toEqual(before.harness);
    expect(store.getState().piRpc).toEqual(before.piRpc);
    expect(piRpcStartSession).not.toHaveBeenCalled();
    expect(piRpcSendInput).not.toHaveBeenCalled();
  });
  it("uncertain input preserves linked startup, task facts and claim, with no automatic retry", async () => {
    vi.mocked(piRpcSendInput).mockRejectedValueOnce(new Error("unknown transport outcome"));
    const store = createTestStore();
    await expect(
      store.dispatch(startKanbanSchedulerDispatcher({ task })).unwrap(),
    ).rejects.toContain("unknown transport outcome");
    expect(persisted().scheduler?.runState).toBe("preflight");
    expect(persisted().scheduler?.piSession).toContain("cockpit:12");
    expect(persisted().scheduler?.piSessionPath).toBe("/fixture/session.jsonl");
    expect(persisted().successor).toBe(task.kanban?.successor);
    expect(store.getState().sessions.byId[12]?.taskPath).toBe(task.path);
    expect(piRpcStartSession).toHaveBeenCalledTimes(1);
    expect(piRpcSendInput).toHaveBeenCalledTimes(1);
    expect(kanbanStartClaim).toHaveBeenCalledTimes(1);
  });
});
