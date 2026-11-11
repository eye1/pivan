import { beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { render, screen } from "@testing-library/react";
import { TaskStatusBadge } from "../sharedComponents";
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
  piRpcSendRawAndWaitForResponsePayload,
} from "../services/piRpc";
import { scanCurrentWorkspace, readWorkspaceFile } from "../services/workspace";
import { processPiRpcFileEdited } from "../store/thunks/harnessThunks";
import { harnessSessionEnded, piRpcSessionRegistered } from "../store/slices/harnessSlice";
import {
  sessionConnecting,
  sessionConnected,
  sessionDisconnected,
} from "../features/session-interaction/state/piRpcSlice";
import type { KanbanMetadata } from "../shared/kanban";
import type { PiRpcActivityEntry } from "../shared/piActivity";
import {
  selectCockpitSessionFiles,
  selectCockpitCapturedFiles as selectCockpitSessionFilesIncludingHarness,
} from "../features/cockpit/state/cockpitSelectors";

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
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (command: string) =>
    command === "get_about_info" ? { version: "2.7.0" } : null,
  ),
}));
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
          tasks: [
            {
              ...task,
              statusText:
                boundary.files.get(`${task.path}/checklist.md`)?.match(/^## Status: (.+)$/m)?.[1] ??
                task.statusText,
              kanban: persisted ? JSON.parse(persisted) : task.kanban,
            },
          ],
        }),
      ],
    });
  }),
  readWorkspaceFile: vi.fn(async (path: string) => {
    if (!boundary.files.has(path)) throw new Error(`missing ${path}`);
    return boundary.files.get(path)!;
  }),
  writeWorkspaceFile: vi.fn(async (path: string, text: string, expected?: string) => {
    if (expected !== undefined && boundary.files.get(path) !== expected)
      throw new Error("concurrent edit");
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
          "{{taskId}} {{taskSlug}} {{taskPath}} {{taskStatePath}} {{runId}} {{lane}} {{policySummary}} {{hitlGateSummary}} {{workerControlsBlock}} {{executionNotesBlock}} {{pivanTaskBacklinkBlock}} {{terminalVerifierCommand}}",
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
  piRpcSendRawAndWaitForResponsePayload: vi.fn(async (_id: string, json: string) => {
    const command = JSON.parse(json).type;
    boundary.order.push(command);
    return {
      command,
      success: true,
      data:
        command === "get_available_thinking_levels"
          ? { levels: ["off", "medium"] }
          : {
              sessionName: "Fixture retained name",
              model: { provider: "fixture", id: "model" },
              thinkingLevel: "off",
            },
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
function disconnectFixtureSession(store: ReturnType<typeof createTestStore>) {
  const rpcId = store.getState().harness.piRpcSessionIdByCockpitId[12];
  store.dispatch(sessionDisconnected(rpcId));
  store.dispatch(harnessSessionEnded({ sessionId: 12 }));
}
function persisted(): KanbanMetadata {
  return JSON.parse(boundary.files.get(`${task.path}/kanban.json`)!);
}
describe("connected Kanban workflow baseline", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    boundary.files.clear();
    boundary.order.length = 0;
    boundary.files.set(`${task.path}/kanban.json`, JSON.stringify(task.kanban));
    for (const name of ["trace.md", "plan.md"])
      boundary.files.set(`${task.path}/${name}`, `# ${name}\n`);
    boundary.files.set(
      `${task.path}/checklist.md`,
      "# Task\n## Status: 🟡 Not started\n- [ ] Preserve work\n",
    );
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
    expect(boundary.order.indexOf("prompt")).toBeGreaterThan(
      boundary.order.indexOf("set_session_name"),
    );
    expect(piRpcSendInput).not.toHaveBeenCalled(); // Start uses confirmed input; Resume retains ordinary input.
    expect(boundary.order).toContain("prompt");
    expect(boundary.files.get(`${task.path}/checklist.md`)).toContain("## Status: 🟡 In progress");
    expect(store.getState().sessions.byId[12]?.cockpitChecklistContent).toContain(
      "## Status: 🟡 In progress",
    );
    const refreshedTask = store.getState().workspace.summary!.epics[0].tasks[0];
    expect(refreshedTask.statusText).toBe("🟡 In progress");
    const badge = render(createElement(TaskStatusBadge, { task: refreshedTask }));
    expect(screen.getByText("Active")).toBeInTheDocument();
    badge.unmount();
    disconnectFixtureSession(store);
    await store
      .dispatch(resumeKanbanSchedulerDispatcher({ task: { ...task, kanban: running } }))
      .unwrap();
    expect(store.getState().harness.liveCockpitSessionId).toBe(12);
    expect(store.getState().sessions.byId[12]?.taskPath).toBe(task.path);
    expect(store.getState().uiPrefs.sidebarView).toBe("pi-sessions");
    expect(persisted().scheduler?.piSessionName).toBe("Fixture retained name");
    expect(persisted().firstImplementationPivanVersion).toBe("2.7.0");
    expect(running.firstImplementationPivanVersion).toBe("2.7.0");
    expect(persisted().successor).toBe(running.successor);
    expect(persisted().hitlGates).toEqual(running.hitlGates);
    expect(piRpcSendInput).toHaveBeenLastCalledWith(
      expect.any(String),
      "Continue from where you left off.",
    );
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
        ["set_session_name", "get_state", "resume_session", "input", "prompt"].includes(event),
      ),
    ).toEqual([
      "set_session_name",
      "get_state",
      "prompt",
      "get_state",
      "get_state",
      "get_state",
      "input",
    ]);
  });
  it("restores recorded source-alias diffs on the incident's clean-shell Kanban Resume route", async () => {
    const store = createTestStore();
    await store.dispatch(startKanbanSchedulerDispatcher({ task })).unwrap();
    const running = persisted();
    disconnectFixtureSession(store);
    const editEntries: PiRpcActivityEntry[] = [
      { type: "user-input", text: `Work on ${task.path}`, ts: 1 },
      {
        type: "tool-use",
        id: "edit",
        name: "edit",
        input: {
          path: "tmp/E0005/T0995/source-worktree/src/example.ts",
          edits: [{ oldText: "old", newText: "new" }],
        },
        ts: 2,
      },
      {
        type: "tool-result",
        toolUseId: "edit",
        toolName: "edit",
        content: "ok",
        isError: false,
        ts: 3,
        diffPayload: { before: "exact old", after: "exact new", source: "pi-rpc-tool-result-diff" },
      },
      {
        type: "tool-use",
        id: "write",
        name: "write",
        input: {
          path: "tmp/E0005/T0995/source-worktrees/pivan/src/created.ts",
          content: "created",
        },
        ts: 4,
      },
      {
        type: "tool-result",
        toolUseId: "write",
        toolName: "write",
        content: "ok",
        isError: false,
        ts: 5,
      },
      {
        type: "tool-use",
        id: "task",
        name: "edit",
        input: {
          path: `${task.path}/checklist.md`,
          edits: [{ oldText: "pending", newText: "complete" }],
        },
        ts: 6,
      },
      {
        type: "tool-result",
        toolUseId: "task",
        toolName: "edit",
        content: "ok",
        isError: false,
        ts: 7,
      },
    ];
    vi.mocked(piRpcLoadSessionActivity).mockResolvedValueOnce({
      sessionPath: "/fixture/session.jsonl",
      entries: [{ type: "text", delta: "Recent assistant output", ts: 1000 }],
      editEntries,
    });
    vi.mocked(piRpcSendInput).mockClear();
    await store
      .dispatch(resumeKanbanSchedulerDispatcher({ task: { ...task, kanban: running } }))
      .unwrap();
    expect(piRpcSendInput).not.toHaveBeenCalled();
    const files = selectCockpitSessionFiles(store.getState());
    expect(files.map((file) => file.path).sort()).toEqual([
      "/ws/tmp/E0005/T0995/source-worktree/src/example.ts",
      "/ws/tmp/E0005/T0995/source-worktrees/pivan/src/created.ts",
    ]);
    expect(selectCockpitSessionFilesIncludingHarness(store.getState())).toHaveLength(3);
    expect(files.find((file) => file.path.endsWith("example.ts"))?.edits[0]).toMatchObject({
      before: "exact old",
      after: "exact new",
    });
    const records = Object.values(store.getState().diffRecords.byId);
    expect(records).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          source: "pi-rpc-tool-result-diff",
          before: "exact old",
          after: "exact new",
        }),
        expect.objectContaining({ source: "pi-rpc-input-preview", before: "", after: "created" }),
      ]),
    );
    const rpcId = persisted().scheduler!.piSession!.split(" ")[0];
    expect(store.getState().piRpc.sessions[rpcId]?.activeSessionPath).toBe(
      "/fixture/session.jsonl",
    );
    expect(store.getState().sessions.byId[12]?.taskPath).toBe(task.path);
    await store
      .dispatch(
        processPiRpcFileEdited({
          sessionId: 12,
          rpcSessionId: rpcId,
          filePath: "/ws/tmp/E0005/T0995/source-worktree/src/example.ts",
          toolCallId: "live",
          toolName: "edit",
          diffPayload: {
            before: "exact new",
            after: "live new",
            source: "pi-rpc-tool-result-diff",
          },
        }),
      )
      .unwrap();
    expect(
      selectCockpitSessionFiles(store.getState()).find((file) => file.path.endsWith("example.ts"))
        ?.editCount,
    ).toBe(2);
  });
  it("publishes legacy history before pending task artifact IO and before continuation input", async () => {
    const store = createTestStore();
    await store.dispatch(startKanbanSchedulerDispatcher({ task })).unwrap();
    const running = persisted();
    disconnectFixtureSession(store);
    vi.mocked(piRpcLoadSessionActivity).mockResolvedValueOnce({
      sessionPath: "/fixture/session.jsonl",
      entries: [
        {
          type: "tool-use",
          id: "write",
          name: "write",
          input: { path: "src/example.ts", content: "restored" },
          ts: 1,
        },
        {
          type: "tool-result",
          toolUseId: "write",
          toolName: "write",
          content: "ok",
          isError: false,
          ts: 2,
        },
      ],
    });
    const read = vi.mocked(readWorkspaceFile).getMockImplementation()!;
    let release!: (text: string) => void;
    const pending = new Promise<string>((resolve) => {
      release = resolve;
    });
    vi.mocked(readWorkspaceFile).mockImplementation((path) =>
      path.endsWith("checklist.md") ? pending : read(path),
    );
    vi.mocked(piRpcSendInput).mockClear();
    const resumed = store
      .dispatch(resumeKanbanSchedulerDispatcher({ task: { ...task, kanban: running } }))
      .unwrap();
    try {
      await vi.waitFor(() =>
        expect(selectCockpitSessionFilesIncludingHarness(store.getState())).toHaveLength(1),
      );
      expect(piRpcSendInput).not.toHaveBeenCalled();
      expect(selectCockpitSessionFilesIncludingHarness(store.getState())[0].path).toBe(
        "/ws/src/example.ts",
      );
      expect(selectCockpitSessionFiles(store.getState())).toEqual([]); // Captured, but not a task worktree.
    } finally {
      release("# checklist\n");
      await resumed;
      vi.mocked(readWorkspaceFile).mockImplementation(read);
    }
    expect(piRpcSendInput).toHaveBeenCalledWith(
      expect.any(String),
      "Continue from where you left off.",
    );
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
    disconnectFixtureSession(store);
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
  async function succeededFixture() {
    const store = createTestStore();
    await store
      .dispatch(startKanbanSchedulerDispatcher({ task, hitlGates: { reviewPr: true } }))
      .unwrap();
    disconnectFixtureSession(store);
    const saved = persisted();
    saved.scheduler!.runState = "succeeded";
    saved.currentLane = "Review/PR";
    saved.substate = "Done evidence pending";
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
  it.each([2, 3])(
    "refuses newer schema %s before Resume launch or any file write",
    async (schemaVersion) => {
      const { store, saved } = await succeededFixture();
      const newer = {
        ...saved,
        schemaVersion,
        phaseDeclaredAt: null,
        localValidation: { version: 2, requirements: [], observations: [{ outcome: "failed" }] },
        retainedFutureField: { keep: true },
      };
      const bytes = JSON.stringify(newer, null, 2) + "\n";
      boundary.files.set(`${task.path}/kanban.json`, bytes);
      const before = [...boundary.files];
      await expect(
        store
          .dispatch(resumeKanbanSchedulerDispatcher({ task: { ...task, kanban: saved } }))
          .unwrap(),
      ).rejects.toContain("unsupported or missing Kanban record");
      expect(piRpcStartSession).not.toHaveBeenCalled();
      expect(piRpcSendInput).not.toHaveBeenCalled();
      expect([...boundary.files]).toEqual(before);
    },
  );
  it("refuses Start/Resume for a completed migrated record despite stale executable fields", async () => {
    const snapshot = {
      ...task,
      statusText: "✅ Done",
      kanban: makeKanbanMetadata({ currentLane: "Done", substate: "Complete" }),
    };
    const before = [...boundary.files];
    vi.mocked(scanCurrentWorkspace).mockResolvedValueOnce(
      makeWorkspaceSummary({
        epics: [makeEpicSummary({ tasks: [snapshot] })],
      }),
    );
    const store = createTestStore();
    await expect(store.dispatch(startKanbanSchedulerDispatcher({ task })).unwrap()).rejects.toMatch(
      /Done|finalized|terminal|completed/i,
    );
    vi.mocked(scanCurrentWorkspace).mockResolvedValueOnce(
      makeWorkspaceSummary({
        epics: [makeEpicSummary({ tasks: [snapshot] })],
      }),
    );
    await expect(
      store.dispatch(resumeKanbanSchedulerDispatcher({ task: snapshot })).unwrap(),
    ).rejects.toMatchObject({
      name: "Error",
      message: "Task is finalized, cancelled, already live, or has no recorded session to resume.",
    });
    expect(piRpcStartSession).not.toHaveBeenCalled();
    expect(piRpcSendInput).not.toHaveBeenCalled();
    expect([...boundary.files]).toEqual(before);
  });
  it("cold UI cannot bypass native ownership, change gates or replay a prompt", async () => {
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
    expect(piRpcLoadSessionActivity).toHaveBeenCalledExactlyOnceWith("/fixture/session.jsonl");
    // Read-only capture precedes attempted startup; no configuration or input follows refusal.
    expect(boundary.order).not.toContain("get_available_thinking_levels");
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
      if (negative === "live")
        store.dispatch(sessionConnected(store.getState().harness.piRpcSessionIdByCockpitId[12]));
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
      store.dispatch(sessionConnected(store.getState().harness.piRpcSessionIdByCockpitId[12]));
      expect(store.getState().harness.sessionStatuses[12]).toBeUndefined();
      return "/fixture/session.jsonl";
    });
    await expect(
      store.dispatch(resumeKanbanSchedulerDispatcher({ task })).unwrap(),
    ).rejects.toBeDefined();
    expect(piRpcStartSession).not.toHaveBeenCalled();
    store.dispatch(piRpcSessionRegistered({ cockpitSessionId: 12, rpcSessionId: "unrelated-rpc" }));
    store.dispatch(sessionConnecting("unrelated-rpc"));
    store.dispatch(sessionConnected("unrelated-rpc"));
    await store
      .dispatch(resumeKanbanSchedulerDispatcher({ task: { ...task, kanban: saved } }))
      .unwrap();
    expect(piRpcStartSession).toHaveBeenCalledTimes(1);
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
    const respond = vi.mocked(piRpcSendRawAndWaitForResponsePayload).getMockImplementation()!;
    vi.mocked(piRpcSendRawAndWaitForResponsePayload).mockImplementation(
      async (id, json, ...rest) => {
        if (JSON.parse(json).type === "prompt") throw new Error("unknown transport outcome");
        return respond(id, json, ...rest);
      },
    );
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
    expect(piRpcSendInput).not.toHaveBeenCalled();
    expect(boundary.files.get(`${task.path}/checklist.md`)).toContain("🟡 Not started");
    vi.mocked(piRpcSendRawAndWaitForResponsePayload).mockImplementation(respond);
    expect(kanbanStartClaim).toHaveBeenCalledTimes(1);
  });
});
