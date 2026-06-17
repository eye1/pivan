import { describe, expect, it, beforeEach, vi } from "vitest";
import type { KanbanMetadata, TaskSummary } from "../types";
import type { AppDispatch } from "../store/store";
import { createTestStore } from "./factories/store";
import { makeTaskSummary } from "./factories";
import {
  resumeKanbanSchedulerDispatcher,
  startKanbanSchedulerDispatcher,
} from "../store/thunks/kanbanThunks";
import { createWorkspaceFile } from "../services/workspace";
import { piRpcSendInput, piRpcSendRaw, piRpcStartSession } from "../services/piRpc";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

vi.mock("../services/workspace", () => ({
  readWorkspaceFile: vi.fn(async (path: string) => {
    if (path.endsWith("trace.md")) return "# Trace\n";
    throw new Error(`missing ${path}`);
  }),
  writeWorkspaceFile: vi.fn(async () => undefined),
  createWorkspaceFile: vi.fn(async () => undefined),
  scanCurrentWorkspace: vi.fn(async () => ({ root: "/ws", epics: [], repos: [] })),
}));

vi.mock("../services/piRpc", () => ({
  piRpcStartSession: vi.fn(async () => 12),
  piRpcSendRaw: vi.fn(async () => undefined),
  piRpcSendInput: vi.fn(async () => undefined),
  piRpcFindSessionPathByName: vi.fn(async () => "/Users/test/.pi/agent/sessions/workflow-1.jsonl"),
  piRpcLoadSessionActivity: vi.fn(async () => ({ sessionPath: "/session.jsonl", entries: [] })),
  piRpcSendAbort: vi.fn(async () => undefined),
}));

vi.mock("../store/thunks/harnessThunks", () => ({
  processTaskActivatedForLivePiRpcSession: () => () =>
    Object.assign(Promise.resolve(), { unwrap: () => Promise.resolve() }),
}));

function metadata(overrides: Partial<KanbanMetadata> = {}): KanbanMetadata {
  return {
    modeType: "Dispatcher-managed",
    autonomyLevel: "A3",
    ownerSession: "gui-kanban-one-click",
    lastUpdated: "2026-06-08 19:52",
    allowedActions: [],
    forbiddenActions: [],
    timeBudget: null,
    stopConditions: [],
    lanePersona: "Implementer",
    currentLane: "Coding",
    substate: "Running",
    returnCount: 0,
    targetReturnLane: null,
    repos: [],
    baseBranch: null,
    featureBranch: null,
    pr: null,
    deployTarget: "none",
    guardrails: [],
    handoffNextAction: "Resume task.",
    handoffResumePrompt: "Resume task.",
    handoffEvidence: "session started",
    transitions: [],
    pushback: null,
    scheduler: {
      runState: "running",
      runId: "workflow-1",
      attempt: 1,
      controller: "gui-kanban-one-click",
      piSession: "kanban-task-workflow-1 cockpit:7",
      piSessionName: "T207 workflow-1 kanban-cockpit-open-resume-fixes",
      piSessionPath: "/Users/test/.pi/agent/sessions/workflow-1.jsonl",
      started: "2026-06-08 19:52",
      deadline: "2026-06-08 20:22",
      lastHeartbeat: "2026-06-08 19:52",
      pauseRequested: "no",
      stopRequested: "no",
      stopReason: "none",
      lastOutcome: "Pi RPC session started",
    },
    warnings: [],
    ...overrides,
  };
}

function task(overrides: Partial<TaskSummary> = {}) {
  return makeTaskSummary({
    id: "T207",
    slug: "kanban-cockpit-open-resume-fixes",
    path: "/ws/epics/E0007-repohub-gui/T207-kanban-cockpit-open-resume-fixes",
    latestVersion: "v1",
    statusText: "🟡 In progress",
    kanban: metadata(),
    ...overrides,
  });
}

describe("kanbanThunks — scheduler dispatchers", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("writes selected Start task HITL gates to kanban.md and the initial prompt", async () => {
    const store = createTestStore();

    await (store.dispatch as AppDispatch)(
      startKanbanSchedulerDispatcher({
        task: task({ kanban: metadata({ scheduler: null, substate: "Ready" }) }),
        hitlGates: { qaManualSmoke: true, reviewPr: true },
      }),
    ).unwrap();

    const kanbanWrites = vi
      .mocked(createWorkspaceFile)
      .mock.calls.filter(([, fileName]) => fileName === "kanban.md");
    expect(kanbanWrites.length).toBeGreaterThan(0);
    const latestKanbanWrite = kanbanWrites[kanbanWrites.length - 1];
    expect(latestKanbanWrite?.[2]).toContain("## HITL Gates");
    expect(latestKanbanWrite?.[2]).toContain("**QA manual smoke:** selected");
    expect(latestKanbanWrite?.[2]).toContain("**Review/PR approval:** selected");

    const [, prompt] = vi.mocked(piRpcStartSession).mock.calls[0];
    expect(prompt).toContain("Selected HITL gates for this run");
    expect(prompt).toContain("QA manual smoke gate: run required validation");
    expect(prompt).toContain("Review/PR gate: open or update the PR and wait for green CI");
  });

  it("switches to the preserved session before sending only the minimal resume work input", async () => {
    const store = createTestStore();

    await (store.dispatch as AppDispatch)(
      resumeKanbanSchedulerDispatcher({ task: task() }),
    ).unwrap();

    expect(piRpcSendRaw).toHaveBeenCalledWith(
      "kanban-task-workflow-1-resume-2",
      JSON.stringify({
        type: "resume_session",
        sessionPath: "/Users/test/.pi/agent/sessions/workflow-1.jsonl",
      }),
    );
    expect(piRpcSendInput).toHaveBeenCalledTimes(1);
    const [sessionId, message] = vi.mocked(piRpcSendInput).mock.calls[0];
    expect(sessionId).toBe("kanban-task-workflow-1-resume-2");
    expect(message).toBe("resume work");
    const rawCallOrder = vi.mocked(piRpcSendRaw).mock.invocationCallOrder;
    const inputCallOrder = vi.mocked(piRpcSendInput).mock.invocationCallOrder;
    expect(rawCallOrder[rawCallOrder.length - 1]).toBeLessThan(inputCallOrder[0]);

    const piState = store.getState().piRpc.sessions["kanban-task-workflow-1-resume-2"];
    expect(
      piState?.activityLog.some(
        (entry: { type: string; text?: string }) =>
          entry.type === "user-input" && entry.text === "resume work",
      ),
    ).toBe(true);
  });
});
