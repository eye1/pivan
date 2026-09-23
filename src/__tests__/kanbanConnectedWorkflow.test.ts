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
import { piRpcSendInput, piRpcStartSession } from "../services/piRpc";
import type { KanbanMetadata } from "../shared/kanban";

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
    currentLane: "Intake",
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
  writeWorkspaceFile: vi.fn(async (path: string, text: string) => {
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
      boundary.order.indexOf("resume_session"),
    );
    expect(
      boundary.order.filter((event) =>
        ["set_session_name", "get_state", "resume_session", "input"].includes(event),
      ),
    ).toEqual(["set_session_name", "get_state", "input", "resume_session", "get_state", "input"]);
  });
  it.each(
    Array.from({ length: 8 }, (_, mask) => ({
      qaManualSmoke: Boolean(mask & 1),
      reviewPr: Boolean(mask & 2),
      deployRelease: Boolean(mask & 4),
    })),
  )("Resume preserves saved gates %j even with a stale task projection", async (gates) => {
    const store = createTestStore();
    await store.dispatch(startKanbanSchedulerDispatcher({ task, hitlGates: gates })).unwrap();
    const running = persisted();
    const before = { ...running, hitlGates: gates };
    boundary.files.set(`${task.path}/kanban.json`, JSON.stringify(before));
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
    expect(persisted().successor).toBe(before.successor);
    expect(persisted().implementationStartedAt).toBe(before.implementationStartedAt);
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
