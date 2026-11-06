import { describe, it, expect, vi, beforeEach } from "vitest";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { diffRecordUpserted } from "../store/slices/diffRecordsSlice";
import {
  comparisonOpened,
  comparisonReadStarted,
  comparisonReadFinished,
} from "../features/git/state/gitSlice";
import {
  processGuidedTaskCreationEvidence,
  reconcileTaskCreatedReceipts,
  processPiRpcFileEdited,
  processTaskActivatedForLivePiRpcSession,
  refreshCockpitContentForTouchedFiles,
} from "../store/thunks/harnessThunks";
import { selectVisibleTabs } from "../features/editor/state/tabsSelectors";
import { selectCockpitTaskPath } from "../features/cockpit/state/cockpitSelectors";
import { diffPayloadIdentity } from "../shared/diffRecords";
import { createTestStore, makeWorkspaceSummary } from "./factories/index";
import type { RootState } from "../store/store";

const {
  mockScan,
  mockReadFile,
  mockWriteFile,
  mockCreateFile,
  mockReadAssetDataUrl,
  mockStatsResponse,
  mockUpdateShellContext,
} = vi.hoisted(() => ({
  mockScan: vi.fn(),
  mockReadFile: vi.fn(),
  mockWriteFile: vi.fn(),
  mockCreateFile: vi.fn(),
  mockReadAssetDataUrl: vi.fn(),
  mockStatsResponse: vi.fn(),
  mockUpdateShellContext: vi.fn(),
}));

vi.mock("../services/workspace", () => ({
  scanCurrentWorkspace: () => mockScan(),
  readWorkspaceFile: (path: string) => mockReadFile(path),
  writeWorkspaceFile: (path: string, content: string) => mockWriteFile(path, content),
  createWorkspaceFile: (dir: string, filename: string, content: string) =>
    mockCreateFile(dir, filename, content),
  readWorkspaceAssetDataUrl: (path: string) => mockReadAssetDataUrl(path),
}));

vi.mock("../services/taskCreated", () => ({
  acknowledgeTaskCreated: vi.fn().mockResolvedValue(undefined),
  taskCreatedSnapshot: vi.fn().mockResolvedValue({
    capable: false,
    origin: null,
    acknowledgedSequence: 0,
    receipts: [],
    diagnostics: [],
  }),
}));

vi.mock("../services/piRpc", () => ({
  piRpcSendRawAndWaitForResponsePayload: (
    sessionId: string,
    json: string,
    commands: string[],
    timeoutMs?: number,
  ) => mockStatsResponse(sessionId, json, commands, timeoutMs),
  piRpcUpdateSessionShellContext: (sessionId: string, context: unknown) =>
    mockUpdateShellContext(sessionId, context),
}));

import { taskCreationDeliveryRecorded } from "../store/slices/sessionsSlice";
import {
  acknowledgeTaskCreated,
  taskCreatedSnapshot,
  type TaskCreatedReceipt,
} from "../services/taskCreated";
import receiptFixture from "../../tools/pivan-harness/tests/fixtures/task-created-v1.json";
import { rememberAutomaticSessionName } from "../features/session-launch/adapters/sessionNaming";
import { invalidatePiSessionMutation } from "../services/piRpcMutations";

const TASK_PATH = "/ws/epics/E0001-test-epic/T0001-test-task";
const OTHER_TASK_PATH = "/ws/epics/E0001-test-epic/T0002-other-task";
const WS = makeWorkspaceSummary({
  root: "/ws",
  epics: [
    {
      id: "E0001",
      slug: "test-epic",
      path: "/ws/epics/E0001-test-epic",
      statusText: "In progress",
      tasks: [
        {
          id: "T0001",
          slug: "test-task",
          path: TASK_PATH,
          hasChecklist: true,
          statusText: "In progress",
          progressText: "60%",
          progressPercent: 60,
          lock: null,
        },
        {
          id: "T0002",
          slug: "other-task",
          path: OTHER_TASK_PATH,
          hasChecklist: true,
          statusText: "In progress",
          progressText: "10%",
          progressPercent: 10,
          lock: null,
        },
      ],
    },
  ],
});

const RECEIPT = receiptFixture as TaskCreatedReceipt;
function processTaskCreatedReceipt(payload: {
  sessionId: number;
  rpcSessionId: string;
  receipt: TaskCreatedReceipt;
  acknowledgedSequence?: number;
}) {
  vi.mocked(taskCreatedSnapshot).mockResolvedValueOnce({
    capable: true,
    origin: payload.receipt.origin,
    acknowledgedSequence: payload.acknowledgedSequence ?? 0,
    receipts: [payload.receipt],
    diagnostics: [],
  });
  return reconcileTaskCreatedReceipts(payload);
}

describe("explicit task-created delivery", () => {
  function setup() {
    const store = createHarnessStore();
    invalidatePiSessionMutation("guided-create-task-current");
    store.dispatch({
      type: "harness/piRpcSessionRegistered",
      payload: {
        cockpitSessionId: 2,
        rpcSessionId: "guided-create-task-current",
        label: "Create task",
      },
    });
    store.dispatch(
      taskCreationDeliveryRecorded({
        rpcSessionId: "guided-create-task-current",
        delivery: { capable: true, status: "awaiting-publication" },
      }),
    );
    mockScan.mockResolvedValue(WS);
    mockReadFile.mockResolvedValue("final artifact");
    mockUpdateShellContext.mockResolvedValue(undefined);
    mockStatsResponse.mockResolvedValue({ data: {} });
    return store;
  }
  const payload = { sessionId: 2, rpcSessionId: "guided-create-task-current", receipt: RECEIPT };
  it("keeps typed pending publication separate from assignment, cost, naming and Start", async () => {
    const store = setup();
    const before = store.getState();
    vi.mocked(taskCreatedSnapshot).mockResolvedValueOnce({
      capable: true,
      origin: RECEIPT.origin,
      acknowledgedSequence: 0,
      receipts: [],
      diagnostics: [],
      pendingPublications: [
        {
          requestId: RECEIPT.eventId,
          taskPath: RECEIPT.taskPath,
          state: "pending",
          owner: "creator",
          handoff: "refused",
          message: "workspace sync Off",
        },
      ],
    });
    await store.dispatch(reconcileTaskCreatedReceipts(payload)).unwrap();
    expect(store.getState().sessions.byId[2]?.taskPath).toBe(before.sessions.byId[2]?.taskPath);
    const delivery = store.getState().sessions.taskCreationByRpcId?.[payload.rpcSessionId];
    expect(delivery?.status).toBe("awaiting-publication");
    expect(delivery?.channelDiagnostic).toContain("workspace sync Off");
    expect(store.getState().uiPrefs).toEqual({
      ...before.uiPrefs,
      notifications: [
        expect.objectContaining({
          type: "warning",
          message: expect.stringContaining("Publication pending"),
        }),
      ],
    });
    expect(store.getState().harness.liveCockpitSessionId).toBe(before.harness.liveCockpitSessionId);
    expect(mockWriteFile).not.toHaveBeenCalled();
    expect(mockUpdateShellContext).not.toHaveBeenCalled();
    expect(mockStatsResponse).not.toHaveBeenCalled();
  });
  it("does not retry a retained pending fact superseded by its verified publication receipt", async () => {
    const store = setup();
    vi.mocked(taskCreatedSnapshot).mockResolvedValueOnce({
      capable: true,
      origin: RECEIPT.origin,
      acknowledgedSequence: 0,
      receipts: [RECEIPT],
      diagnostics: [],
      pendingPublications: [
        {
          requestId: RECEIPT.eventId,
          taskPath: RECEIPT.taskPath,
          state: "pending",
          owner: "creator",
          handoff: "refused",
          message: "native sync Off",
        },
      ],
    });
    await expect(store.dispatch(reconcileTaskCreatedReceipts(payload)).unwrap()).resolves.toEqual({
      capable: true,
      outstanding: false,
    });
    expect(
      store.getState().sessions.taskCreationByRpcId?.[payload.rpcSessionId]?.channelDiagnostic,
    ).toBeUndefined();
    expect(store.getState().sessions.byId[2]?.taskPath).toBe(OTHER_TASK_PATH);
  });

  async function namingSetup() {
    const store = setup();
    let name = "Create task · Feature · E0001";
    mockStatsResponse.mockImplementation(async (_sid: string, json: string) => {
      const command = JSON.parse(json);
      if (command.type === "set_session_name") name = command.name;
      return { success: true, data: { sessionName: name, sessionFile: "/session.jsonl" } };
    });
    await rememberAutomaticSessionName(payload.rpcSessionId, name);
    return { store, savedName: () => name };
  }
  it("renames the accepted originating background session with persisted confirmed labels, without replay writes", async () => {
    const { store, savedName } = await namingSetup();
    const ui = store.getState().uiPrefs;
    await store.dispatch(processTaskCreatedReceipt(payload)).unwrap();
    expect(savedName()).toBe("Create task · E0001/T0002 · other-task");
    expect(store.getState().harness.piRpcSessionLabelByCockpitId[2]).toBe(savedName());
    expect(store.getState().harness.liveCockpitSessionId).toBeNull();
    expect(store.getState().uiPrefs).toEqual(ui);
    const calls = mockStatsResponse.mock.calls.length;
    await store.dispatch(processTaskCreatedReceipt(payload)).unwrap();
    expect(mockStatsResponse.mock.calls).toHaveLength(calls);
  });
  it("isolates rename failure from accepted assignment and artifact loading, with bounded replay diagnostics", async () => {
    const { store } = await namingSetup();
    mockStatsResponse.mockRejectedValue(new Error("Pi unavailable"));
    await store.dispatch(processTaskCreatedReceipt(payload)).unwrap();
    expect(store.getState().sessions.byId[2].taskPath).toBe(OTHER_TASK_PATH);
    expect(store.getState().sessions.byId[2].cockpitChecklistContent).toBe("final artifact");
    expect(store.getState().harness.piRpcSessionLabelByCockpitId[2]).toBe("Create task");
    const calls = mockStatsResponse.mock.calls.length;
    await store.dispatch(processTaskCreatedReceipt(payload)).unwrap();
    expect(mockStatsResponse.mock.calls).toHaveLength(calls);
  });
  it("assigns without any tool metadata, refreshes artifacts, and preserves UI and other sessions", async () => {
    const store = setup();
    const ui = store.getState().uiPrefs;
    await store.dispatch(processTaskCreatedReceipt(payload)).unwrap();
    expect(acknowledgeTaskCreated).toHaveBeenCalledWith(
      payload.rpcSessionId,
      RECEIPT.origin,
      RECEIPT.eventId,
    );
    expect(store.getState().sessions.byId[2].taskPath).toBe(OTHER_TASK_PATH);
    expect(store.getState().sessions.byId[2].cockpitChecklistContent).toBe("final artifact");
    expect(store.getState().sessions.byId[1]).toBeUndefined();
    expect(store.getState().uiPrefs).toEqual(ui);
    const calls = mockStatsResponse.mock.calls.length;
    expect(calls).toBeGreaterThan(0);
    await store.dispatch(processTaskCreatedReceipt(payload)).unwrap();
    expect(mockStatsResponse.mock.calls.length).toBe(calls);
  });
  it("recovers the explicit acknowledgment tail without replaying assignment or costs", async () => {
    const store = setup();
    vi.mocked(acknowledgeTaskCreated).mockRejectedValueOnce(new Error("ack write failed"));
    await expect(store.dispatch(processTaskCreatedReceipt(payload)).unwrap()).rejects.toThrow(
      "ack write failed",
    );
    const accepted = store.getState().sessions.taskCreationByRpcId?.[payload.rpcSessionId];
    expect(accepted?.status).toBe("accepted");
    const calls = mockStatsResponse.mock.calls.length;
    await store.dispatch(processTaskCreatedReceipt(payload)).unwrap();
    expect(mockStatsResponse.mock.calls).toHaveLength(calls);
    expect(acknowledgeTaskCreated).toHaveBeenLastCalledWith(
      payload.rpcSessionId,
      RECEIPT.origin,
      RECEIPT.eventId,
    );
  });

  it("retries delayed workspace visibility and does not replay over a task switch", async () => {
    const store = setup();
    mockScan.mockResolvedValueOnce(makeWorkspaceSummary({ root: "/ws", epics: [] }));
    await store.dispatch(processTaskCreatedReceipt(payload)).unwrap();
    expect(store.getState().sessions.byId[2]?.taskPath).toBeFalsy();
    await store.dispatch(processTaskCreatedReceipt(payload)).unwrap();
    expect(store.getState().sessions.byId[2].taskPath).toBe(OTHER_TASK_PATH);
    store.dispatch({
      type: "sessions/taskRemembered",
      payload: { sessionId: 2, taskPath: TASK_PATH },
    });
    await store.dispatch(processTaskCreatedReceipt(payload)).unwrap();
    expect(store.getState().sessions.byId[2].taskPath).toBe(TASK_PATH);
  });
  it("rehydrates acknowledged native receipts without recording planning cost again", async () => {
    const store = setup();
    const calls = mockStatsResponse.mock.calls.length;
    await store
      .dispatch(processTaskCreatedReceipt({ ...payload, acknowledgedSequence: 1 }))
      .unwrap();
    expect(store.getState().sessions.byId[2].taskPath).toBe(OTHER_TASK_PATH);
    expect(store.getState().sessions.byId[2].cockpitChecklistContent).toBe("final artifact");
    expect(mockStatsResponse.mock.calls.length).toBe(calls);
  });
  it("allows explicit same-session activation and prevents replay from undoing it", async () => {
    const store = setup();
    await store.dispatch(processTaskCreatedReceipt(payload)).unwrap();
    await store
      .dispatch(processTaskActivatedForLivePiRpcSession({ sessionId: 2, taskPath: TASK_PATH }))
      .unwrap();
    expect(store.getState().sessions.byId[2].taskPath).toBe(TASK_PATH);
    await store.dispatch(processTaskCreatedReceipt(payload)).unwrap();
    expect(store.getState().sessions.byId[2].taskPath).toBe(TASK_PATH);
  });
  it("reports exhausted visibility recovery once with no assignment", async () => {
    const store = setup();
    mockScan.mockResolvedValue(makeWorkspaceSummary({ root: "/ws", epics: [] }));
    for (let attempt = 0; attempt < 31; attempt++)
      await store.dispatch(processTaskCreatedReceipt(payload)).unwrap();
    expect(store.getState().sessions.byId[2]?.taskPath).toBeFalsy();
    expect(store.getState().sessions.taskCreationByRpcId?.[payload.rpcSessionId]?.status).toBe(
      "recovery-exhausted",
    );
    expect(store.getState().sessions.taskCreationByRpcId?.[payload.rpcSessionId]?.attempts).toBe(
      30,
    );
  });
  it("a later publication supersedes the prior created task", async () => {
    const store = setup();
    await store.dispatch(processTaskCreatedReceipt(payload)).unwrap();
    await store
      .dispatch(
        processTaskCreatedReceipt({
          ...payload,
          receipt: {
            ...RECEIPT,
            sequence: 2,
            eventId: "b".repeat(40),
            commit: "b".repeat(40),
            taskId: "T0001",
            taskPath: "epics/E0001-test-epic/T0001-test-task",
          },
        }),
      )
      .unwrap();
    expect(store.getState().sessions.byId[2].taskPath).toBe(TASK_PATH);
  });
  it("rejects foreign workspace and changed mapping during refresh", async () => {
    const store = setup();
    await store
      .dispatch(
        processTaskCreatedReceipt({
          ...payload,
          receipt: { ...RECEIPT, workspaceRoot: "/foreign" },
        }),
      )
      .unwrap();
    expect(store.getState().sessions.byId[2]?.taskPath).toBeFalsy();
    mockScan.mockImplementationOnce(async () => {
      store.dispatch({
        type: "harness/piRpcSessionRegistered",
        payload: { cockpitSessionId: 2, rpcSessionId: "other" },
      });
      return WS;
    });
    await store.dispatch(processTaskCreatedReceipt(payload)).unwrap();
    expect(store.getState().sessions.byId[2]?.taskPath).toBeFalsy();
  });
});

function createHarnessStore() {
  const store = createTestStore();
  store.dispatch(workspaceLoaded(WS));
  return store;
}

function setupLivePiRpcSession(store: ReturnType<typeof createHarnessStore>, sessionId: number) {
  store.dispatch({ type: "sessions/sessionCreated", payload: sessionId });
  store.dispatch({
    type: "harness/piRpcSessionRegistered",
    payload: { cockpitSessionId: sessionId, rpcSessionId: `rpc-${sessionId}` },
  });
  store.dispatch({ type: "harness/liveSessionChanged", payload: sessionId });
}

function setupLiveSession(
  store: ReturnType<typeof createHarnessStore>,
  sessionId: number,
  taskPath = TASK_PATH,
) {
  store.dispatch({ type: "harness/liveSessionChanged", payload: sessionId });
  store.dispatch({ type: "harness/agentBusy", payload: { sessionId, now: Date.now() } });
  store.dispatch({ type: "sessions/taskRemembered", payload: { sessionId, taskPath } });
}

describe("harness thunks — Pi RPC-native cockpit activation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockScan.mockResolvedValue(WS);
    mockReadFile.mockResolvedValue("# Test checklist\n\n- [ ] item");
    mockWriteFile.mockResolvedValue(undefined);
    mockCreateFile.mockResolvedValue("/ws/kanban.json");
    mockUpdateShellContext.mockResolvedValue(undefined);
    mockStatsResponse.mockResolvedValue({ command: "get_session_stats", data: { cost: 0.019876 } });
    mockReadAssetDataUrl.mockResolvedValue("data:image/png;base64,refreshed");
  });

  it("activates a task only for the live Pi RPC cockpit session", async () => {
    const store = createHarnessStore();
    setupLivePiRpcSession(store, 1);

    await store.dispatch(processTaskActivatedForLivePiRpcSession({ taskPath: TASK_PATH }));

    const state = store.getState() as RootState;
    expect(state.sessions.byId[1]?.taskPath).toBe(TASK_PATH);
    expect(state.harness.sessionActivity[1]).toBeDefined();
    expect(state.sessions.byId[1]?.cockpitChecklistContent).toContain("# Test checklist");
    expect(state.sessions.byId[1]?.cockpitFrictionPath).toBe(`${TASK_PATH}/friction.md`);
    expect(state.sessions.byId[1]?.cockpitFrictionContent).toContain("# Test checklist");
    expect(state.sessions.byId[1]?.cockpitPlanPath).toBe(`${TASK_PATH}/plan.md`);
    expect(state.sessions.byId[1]?.cockpitPlanContent).toContain("# Test checklist");
    expect(state.sessions.byId[1]?.cockpitTechSpecPath).toBe(`${TASK_PATH}/tech-spec.md`);
    expect(state.sessions.byId[1]?.cockpitTechSpecContent).toContain("# Test checklist");
    expect(mockUpdateShellContext).toHaveBeenCalledWith("rpc-1", {
      taskPath: TASK_PATH,
      epicId: "E0001",
      epicPath: "/ws/epics/E0001-test-epic",
    });
    expect(state.uiPrefs.cockpitVisible).toBe(false);
  });

  it("does not recreate a removed originating session after pending task activation", async () => {
    const store = createHarnessStore();
    setupLivePiRpcSession(store, 1);
    let resolveScan!: (workspace: typeof WS) => void;
    mockScan.mockImplementationOnce(
      () => new Promise<typeof WS>((resolve) => (resolveScan = resolve)),
    );

    const activation = store.dispatch(
      processTaskActivatedForLivePiRpcSession({ taskPath: TASK_PATH, sessionId: 1 }),
    );
    await vi.waitFor(() => expect(mockScan).toHaveBeenCalledOnce());
    store.dispatch({ type: "harness/piRpcSessionUnregistered", payload: 1 });
    store.dispatch({ type: "harness/harnessSessionEnded", payload: { sessionId: 1 } });
    store.dispatch({ type: "sessions/sessionRemoved", payload: 1 });
    const ui = store.getState().uiPrefs;
    const selection = store.getState().selection;

    resolveScan(WS);
    await activation.unwrap();

    expect(store.getState().sessions.byId[1]).toBeUndefined();
    expect(store.getState().harness.sessionActivity[1]).toBeUndefined();
    expect(store.getState().uiPrefs).toEqual(ui);
    expect(store.getState().selection).toEqual(selection);
    expect(mockReadFile).not.toHaveBeenCalled();
    expect(mockUpdateShellContext).not.toHaveBeenCalled();
  });

  it("does not assign a task to a foreign RPC mapping after pending task activation", async () => {
    const store = createHarnessStore();
    setupLivePiRpcSession(store, 1);
    let resolveScan!: (workspace: typeof WS) => void;
    mockScan.mockImplementationOnce(
      () => new Promise<typeof WS>((resolve) => (resolveScan = resolve)),
    );

    const activation = store.dispatch(
      processTaskActivatedForLivePiRpcSession({ taskPath: TASK_PATH, sessionId: 1 }),
    );
    await vi.waitFor(() => expect(mockScan).toHaveBeenCalledOnce());
    store.dispatch({
      type: "harness/piRpcSessionRegistered",
      payload: { cockpitSessionId: 1, rpcSessionId: "foreign-rpc" },
    });
    const session = store.getState().sessions.byId[1];
    const ui = store.getState().uiPrefs;
    const selection = store.getState().selection;

    resolveScan(WS);
    await activation.unwrap();

    expect(store.getState().sessions.byId[1]).toEqual(session);
    expect(store.getState().uiPrefs).toEqual(ui);
    expect(store.getState().selection).toEqual(selection);
    expect(mockReadFile).not.toHaveBeenCalled();
    expect(mockUpdateShellContext).not.toHaveBeenCalled();
  });

  it("treats a missing friction artifact as absent while retaining its refresh path", async () => {
    const store = createHarnessStore();
    setupLivePiRpcSession(store, 1);
    mockReadFile.mockImplementation((path: string) => {
      if (path.endsWith("/friction.md")) return Promise.reject(new Error("missing"));
      if (path.endsWith("/tech-spec.md")) return Promise.reject(new Error("missing"));
      return Promise.resolve(`# content for ${path}`);
    });

    await store.dispatch(processTaskActivatedForLivePiRpcSession({ taskPath: TASK_PATH }));

    const state = store.getState() as RootState;
    expect(state.sessions.byId[1]?.cockpitFrictionPath).toBe(`${TASK_PATH}/friction.md`);
    expect(state.sessions.byId[1]?.cockpitFrictionContent).toBeNull();
    expect(state.sessions.byId[1]?.cockpitTechSpecPath).toBe(`${TASK_PATH}/tech-spec.md`);
    expect(state.sessions.byId[1]?.cockpitTechSpecContent).toBeNull();
  });

  it("clears stale task content instead of assigning .lock changes to guided Create task sessions", async () => {
    const store = createHarnessStore();
    store.dispatch({ type: "sessions/sessionCreated", payload: 1 });
    store.dispatch({
      type: "harness/piRpcSessionRegistered",
      payload: {
        cockpitSessionId: 1,
        rpcSessionId: "guided-create-task-20260622-140000Z",
        label: "Create task · bug fix · E0007",
      },
    });
    store.dispatch({ type: "harness/liveSessionChanged", payload: 1 });
    store.dispatch({
      type: "sessions/taskRemembered",
      payload: { sessionId: 1, taskPath: OTHER_TASK_PATH },
    });
    store.dispatch({
      type: "sessions/cockpitContentLoaded",
      payload: {
        sessionId: 1,
        checklistPath: `${OTHER_TASK_PATH}/checklist.md`,
        checklistContent: "# stale checklist",
        tracePath: `${OTHER_TASK_PATH}/trace.md`,
        traceContent: "# stale trace",
        frictionPath: `${OTHER_TASK_PATH}/friction.md`,
        frictionContent: "# stale friction",
        planPath: `${OTHER_TASK_PATH}/plan.md`,
        planContent: "# stale plan",
      },
    });

    await store.dispatch(processTaskActivatedForLivePiRpcSession({ taskPath: TASK_PATH }));

    const state = store.getState() as RootState;
    expect(state.sessions.byId[1]?.taskPath).toBeNull();
    expect(state.sessions.byId[1]?.cockpitChecklistPath).toBeNull();
    expect(state.sessions.byId[1]?.cockpitChecklistContent).toBe("");
    expect(state.sessions.byId[1]?.cockpitFrictionPath).toBeNull();
    expect(state.sessions.byId[1]?.cockpitFrictionContent).toBeNull();
    expect(selectCockpitTaskPath(state)).toBeNull();
    expect(mockReadFile).not.toHaveBeenCalled();
  });

  it("associates captured guided stub shell evidence only with its originating guided session", async () => {
    const store = createHarnessStore();
    setupLivePiRpcSession(store, 1);
    store.dispatch({ type: "sessions/sessionCreated", payload: 2 });
    store.dispatch({
      type: "harness/piRpcSessionRegistered",
      payload: {
        cockpitSessionId: 2,
        rpcSessionId: "guided-create-task-20260710-150000Z",
        label: "Create task · feature · E0001",
      },
    });
    store.dispatch({ type: "uiPrefs/cockpitRailPanelSet", payload: "plan" });

    await store.dispatch(
      processGuidedTaskCreationEvidence({
        sessionId: 2,
        rpcSessionId: "guided-create-task-20260710-150000Z",
        toolName: "functions.bash",
        toolInput: JSON.stringify({
          command:
            'cd "/ws" && pivan-harness create-task-stub "epics/E0001-test-epic" other-task --title "Other task" --json',
        }),
        resultContent: JSON.stringify({
          attempts: [{ attempt: 1, commit: "a".repeat(40), result: "pushed", task_id: "T0002" }],
          base_sha: "b".repeat(40),
          task_id: "T0002",
          task_dir: OTHER_TASK_PATH,
          version: null,
          version_dir: OTHER_TASK_PATH,
          commit: "a".repeat(40),
          push_status: "pushed",
        }),
        isError: false,
      }),
    );

    const state = store.getState() as RootState;
    expect(state.sessions.byId[2]?.taskPath).toBe(OTHER_TASK_PATH);
    expect(state.sessions.byId[2]?.cockpitChecklistPath).toBe(`${OTHER_TASK_PATH}/checklist.md`);
    expect(state.sessions.byId[1]?.taskPath).toBeNull();
    expect(state.harness.liveCockpitSessionId).toBe(1);
    expect(state.uiPrefs.activeCockpitRailPanel).toBe("plan");
    expect(state.harness.sessionActivity[2]).toBeUndefined();
  });

  it("persists guided Create planning cost after validated stub evidence resolves the exact created task", async () => {
    const store = createHarnessStore();
    store.dispatch({ type: "sessions/sessionCreated", payload: 2 });
    store.dispatch({
      type: "harness/piRpcSessionRegistered",
      payload: {
        cockpitSessionId: 2,
        rpcSessionId: "guided-create-task-20260813-150000Z",
        label: "Create task · feature · E0001",
      },
    });
    mockReadFile.mockImplementation((path: string) => {
      if (path.endsWith("/kanban.json")) return Promise.reject(new Error("missing kanban"));
      return Promise.resolve(`# created ${path.split("/").pop()}`);
    });
    mockStatsResponse.mockResolvedValue({
      command: "get_session_stats",
      data: { cost: 0.0198764 },
    });

    await store.dispatch(
      processGuidedTaskCreationEvidence({
        sessionId: 2,
        rpcSessionId: "guided-create-task-20260813-150000Z",
        toolName: "functions.bash",
        toolInput: JSON.stringify({
          command:
            'cd "/ws" && pivan-harness create-task-stub "epics/E0001-test-epic" other-task --title "Other task" --json',
        }),
        resultContent: JSON.stringify({
          task_id: "T0002",
          task_dir: OTHER_TASK_PATH,
          version: null,
          version_dir: OTHER_TASK_PATH,
          commit: "b".repeat(40),
          push_status: "pushed",
        }),
        isError: false,
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(mockStatsResponse).toHaveBeenCalledWith(
      "guided-create-task-20260813-150000Z",
      JSON.stringify({ type: "get_session_stats" }),
      ["get_session_stats"],
      3_000,
    );
    expect(mockCreateFile).toHaveBeenCalledWith(
      OTHER_TASK_PATH,
      "kanban.json",
      expect.stringContaining('"planningSessionCostUsd": 0.019876'),
    );
    expect(mockWriteFile).not.toHaveBeenCalledWith(
      expect.stringContaining("trace.md"),
      expect.any(String),
    );
  });

  it("loads the T0615 created task artifacts from deterministic safe-prelude stub evidence", async () => {
    const t0615Path = "/ws/epics/E0007-repohub-gui/T0615-current-webcontent-memory-bucket-rca-fix";
    const t0615Workspace = makeWorkspaceSummary({
      root: "/ws",
      epics: [
        {
          id: "E0007",
          slug: "repohub-gui",
          path: "/ws/epics/E0007-repohub-gui",
          statusText: "In progress",
          tasks: [
            {
              id: "T0615",
              slug: "current-webcontent-memory-bucket-rca-fix",
              path: t0615Path,
              hasChecklist: true,
              statusText: "Not started",
              progressText: "0%",
              progressPercent: 0,
              lock: null,
            },
          ],
        },
      ],
    });
    const store = createTestStore();
    store.dispatch(workspaceLoaded(t0615Workspace));
    mockScan.mockResolvedValue(t0615Workspace);
    mockReadFile.mockImplementation((path: string) =>
      Promise.resolve(`# T0615 ${path.split("/").pop()}`),
    );
    store.dispatch({ type: "sessions/sessionCreated", payload: 3 });
    store.dispatch({
      type: "harness/piRpcSessionRegistered",
      payload: {
        cockpitSessionId: 3,
        rpcSessionId: "guided-create-task-20260717-081753Z",
        label: "Create task · general task · E0007",
      },
    });

    await store.dispatch(
      processGuidedTaskCreationEvidence({
        sessionId: 3,
        rpcSessionId: "guided-create-task-20260717-081753Z",
        toolName: "bash",
        toolInput: {
          command:
            'set -euo pipefail\npivan-harness create-task-stub "/ws/epics/E0007-repohub-gui" "current-webcontent-memory-bucket-rca-fix" --title "Profile current WebContent memory and fix if proven" --json',
        },
        resultContent: [
          "warning: leaving unrelated tracked paths unstaged while publishing task stub:",
          " M epics/E0007-repohub-gui/T0613-new-ai-session-dialog-epic-under-task-type/plan.md",
          JSON.stringify({
            attempts: [{ attempt: 1, commit: "c".repeat(40), result: "pushed", task_id: "T0615" }],
            base_sha: "d".repeat(40),
            commit: "c".repeat(40),
            push_status: "pushed",
            task_dir: t0615Path,
            task_id: "T0615",
            version: null,
            version_dir: t0615Path,
          }),
        ].join("\n"),
        isError: false,
      }),
    );

    const state = store.getState() as RootState;
    expect(state.sessions.byId[3]?.taskPath).toBe(t0615Path);
    expect(state.sessions.byId[3]?.cockpitChecklistContent).toBe("# T0615 checklist.md");
    expect(state.sessions.byId[3]?.cockpitTraceContent).toBe("# T0615 trace.md");
    expect(state.sessions.byId[3]?.cockpitFrictionContent).toBe("# T0615 friction.md");
    expect(state.sessions.byId[3]?.cockpitPlanContent).toBe("# T0615 plan.md");
    expect(state.sessions.byId[3]?.cockpitTechSpecContent).toBe("# T0615 tech-spec.md");
    expect(state.harness.sessionActivity[3]).toBeUndefined();
  });

  it("refreshes all guided Create artifacts from direct Pi writes on the originating session", async () => {
    const store = createHarnessStore();
    const guidedWorkspace = {
      ...WS,
      epics: WS.epics.map((epic) => ({
        ...epic,
        tasks: epic.tasks.map((task) =>
          task.path === OTHER_TASK_PATH
            ? { ...task, statusText: "Not started", progressText: "0%", progressPercent: 0 }
            : task,
        ),
      })),
    };
    store.dispatch(workspaceLoaded(guidedWorkspace));
    mockScan.mockResolvedValue(guidedWorkspace);
    setupLivePiRpcSession(store, 1);
    store.dispatch({ type: "sessions/sessionCreated", payload: 2 });
    store.dispatch({
      type: "harness/piRpcSessionRegistered",
      payload: {
        cockpitSessionId: 2,
        rpcSessionId: "guided-create-task-20260715-093000Z",
        label: "Create task · bug fix · E0001",
      },
    });
    store.dispatch({ type: "uiPrefs/cockpitRailPanelSet", payload: "plan" });
    store.dispatch({
      type: "selection/taskOpened",
      payload: { epicId: "E0001", taskPath: TASK_PATH },
    });
    mockReadFile.mockImplementation((path: string) => {
      if (path.endsWith("/friction.md")) return Promise.reject(new Error("missing"));
      return Promise.resolve(`# stub ${path.split("/").pop()}`);
    });

    await store.dispatch(
      processGuidedTaskCreationEvidence({
        sessionId: 2,
        rpcSessionId: "guided-create-task-20260715-093000Z",
        toolName: "bash",
        toolInput: {
          command:
            'pivan-harness create-task-stub epics/E0001-test-epic other-task --title "Other task" --json',
        },
        resultContent: JSON.stringify({
          task_id: "T0002",
          task_dir: OTHER_TASK_PATH,
          version: null,
          version_dir: OTHER_TASK_PATH,
          commit: "b".repeat(40),
          push_status: "pushed",
        }),
        isError: false,
      }),
    );

    expect((store.getState() as RootState).sessions.byId[2]?.cockpitFrictionContent).toBeNull();
    mockReadFile.mockImplementation((path: string) =>
      Promise.resolve(`# final ${path.split("/").pop()}`),
    );

    await Promise.all(
      ["checklist.md", "trace.md", "friction.md", "plan.md", "tech-spec.md"].map((filename) =>
        store.dispatch(
          processPiRpcFileEdited({
            sessionId: 2,
            filePath: `${OTHER_TASK_PATH}/${filename}`,
            diffPayload: { before: "stub", after: `final ${filename}` },
            rpcSessionId: "guided-create-task-20260715-093000Z",
            toolCallId: `write-${filename}`,
            toolName: "write",
          }),
        ),
      ),
    );

    const state = store.getState() as RootState;
    expect(state.sessions.byId[2]?.cockpitChecklistContent).toBe("# final checklist.md");
    expect(state.sessions.byId[2]?.cockpitTraceContent).toBe("# final trace.md");
    expect(state.sessions.byId[2]?.cockpitFrictionContent).toBe("# final friction.md");
    expect(state.sessions.byId[2]?.cockpitPlanContent).toBe("# final plan.md");
    expect(state.sessions.byId[2]?.cockpitTechSpecContent).toBe("# final tech-spec.md");
    expect(state.sessions.byId[1]?.taskPath).toBeNull();
    expect(state.harness.liveCockpitSessionId).toBe(1);
    expect(state.uiPrefs.activeCockpitRailPanel).toBe("plan");
    expect(state.selection.taskPath).toBe(TASK_PATH);
    expect(state.tabs.order).toEqual([]);
    const createdTask = state.workspace.summary?.epics[0]?.tasks.find(
      (task) => task.path === OTHER_TASK_PATH,
    );
    expect(createdTask?.statusText).toBe("Not started");
    expect(createdTask?.progressPercent).toBe(0);
    expect(createdTask?.lock).toBeNull();
  });

  it("ignores failed or unrelated task-shaped evidence for a guided session", async () => {
    const store = createHarnessStore();
    store.dispatch({ type: "sessions/sessionCreated", payload: 2 });
    store.dispatch({
      type: "harness/piRpcSessionRegistered",
      payload: {
        cockpitSessionId: 2,
        rpcSessionId: "guided-create-task-20260710-150000Z",
        label: "Create task · feature · E0001",
      },
    });

    await store.dispatch(
      processGuidedTaskCreationEvidence({
        sessionId: 2,
        rpcSessionId: "guided-create-task-20260710-150000Z",
        toolName: "bash",
        toolInput: { command: "printf task-shaped-output" },
        resultContent: JSON.stringify({ task_id: "T0002", task_dir: OTHER_TASK_PATH }),
        isError: false,
      }),
    );

    const state = store.getState() as RootState;
    expect(state.sessions.byId[2]?.taskPath).toBeNull();
    expect(mockReadFile).not.toHaveBeenCalled();
  });

  it("does not let watcher-only heuristic activation overwrite explicit Kanban session context", async () => {
    const store = createHarnessStore();
    store.dispatch({ type: "sessions/sessionCreated", payload: 1 });
    store.dispatch({
      type: "harness/piRpcSessionRegistered",
      payload: {
        cockpitSessionId: 1,
        rpcSessionId: "kanban-task-workflow-1",
        context: {
          runId: "workflow-1",
          epicId: "E0001",
          taskId: "T0001",
          taskSlug: "test-task",
          taskPath: TASK_PATH,
        },
      },
    });
    store.dispatch({ type: "harness/liveSessionChanged", payload: 1 });

    await store.dispatch(processTaskActivatedForLivePiRpcSession({ taskPath: TASK_PATH }));
    await store.dispatch(processTaskActivatedForLivePiRpcSession({ taskPath: OTHER_TASK_PATH }));

    const state = store.getState() as RootState;
    expect(state.sessions.byId[1]?.taskPath).toBe(TASK_PATH);
    expect(selectCockpitTaskPath(state)).toBe(TASK_PATH);
  });

  it("lets explicit same-session task switch evidence replace a Kanban launch assignment", async () => {
    const store = createHarnessStore();
    store.dispatch({ type: "sessions/sessionCreated", payload: 1 });
    store.dispatch({
      type: "harness/piRpcSessionRegistered",
      payload: {
        cockpitSessionId: 1,
        rpcSessionId: "kanban-task-workflow-1",
        context: {
          runId: "workflow-1",
          epicId: "E0001",
          taskId: "T0001",
          taskSlug: "test-task",
          taskPath: TASK_PATH,
        },
      },
    });
    store.dispatch({ type: "harness/liveSessionChanged", payload: 1 });

    await store.dispatch(
      processTaskActivatedForLivePiRpcSession({ sessionId: 1, taskPath: TASK_PATH }),
    );
    await store.dispatch(
      processTaskActivatedForLivePiRpcSession({ sessionId: 1, taskPath: OTHER_TASK_PATH }),
    );

    const state = store.getState() as RootState;
    expect(state.sessions.byId[1]?.taskPath).toBe(OTHER_TASK_PATH);
    expect(state.sessions.byId[1]?.cockpitChecklistPath).toBe(`${OTHER_TASK_PATH}/checklist.md`);
    expect(selectCockpitTaskPath(state)).toBe(OTHER_TASK_PATH);
  });

  it("does not activate a task for a plain embedded Pi session", async () => {
    const store = createHarnessStore();
    store.dispatch({ type: "sessions/sessionCreated", payload: 1 });
    store.dispatch({ type: "harness/liveSessionChanged", payload: 1 });

    await store.dispatch(processTaskActivatedForLivePiRpcSession({ taskPath: TASK_PATH }));

    const state = store.getState() as RootState;
    expect(state.sessions.byId[1]?.taskPath).toBeNull();
    expect(state.sessions.byId[1]?.cockpitChecklistContent).toBe("");
  });

  it("can associate a specific registered Pi RPC cockpit session without changing live UI intent", async () => {
    const store = createHarnessStore();
    setupLivePiRpcSession(store, 1);
    store.dispatch({ type: "sessions/sessionCreated", payload: 2 });
    store.dispatch({ type: "harness/piRpcSessionRegistered", payload: 2 });

    await store.dispatch(
      processTaskActivatedForLivePiRpcSession({ sessionId: 2, taskPath: OTHER_TASK_PATH }),
    );

    const state = store.getState() as RootState;
    expect(state.harness.liveCockpitSessionId).toBe(1);
    expect(state.sessions.byId[2]?.taskPath).toBe(OTHER_TASK_PATH);
    expect(state.sessions.byId[2]?.cockpitChecklistPath).toBe(`${OTHER_TASK_PATH}/checklist.md`);
    expect(state.sessions.byId[1]?.taskPath).toBeNull();
    expect(state.uiPrefs.cockpitVisible).toBe(false);
  });

  it("does not guess the selected session for ambiguous .lock activation when multiple Pi RPC sessions exist", async () => {
    const store = createHarnessStore();
    setupLivePiRpcSession(store, 1);
    store.dispatch({ type: "sessions/sessionCreated", payload: 2 });
    store.dispatch({ type: "harness/piRpcSessionRegistered", payload: 2 });
    store.dispatch({
      type: "sessions/taskRemembered",
      payload: { sessionId: 1, taskPath: TASK_PATH },
    });
    store.dispatch({
      type: "sessions/cockpitContentLoaded",
      payload: {
        sessionId: 1,
        checklistPath: `${TASK_PATH}/checklist.md`,
        checklistContent: "# task one checklist",
        tracePath: `${TASK_PATH}/trace.md`,
        traceContent: "# task one trace",
        frictionPath: `${TASK_PATH}/friction.md`,
        frictionContent: null,
        planPath: `${TASK_PATH}/plan.md`,
        planContent: "# task one plan",
      },
    });

    await store.dispatch(processTaskActivatedForLivePiRpcSession({ taskPath: OTHER_TASK_PATH }));

    const state = store.getState() as RootState;
    expect(state.harness.liveCockpitSessionId).toBe(1);
    expect(state.sessions.byId[1]?.taskPath).toBe(TASK_PATH);
    expect(state.sessions.byId[1]?.cockpitChecklistPath).toBe(`${TASK_PATH}/checklist.md`);
    expect(state.sessions.byId[1]?.cockpitChecklistContent).toBe("# task one checklist");
    expect(state.sessions.byId[2]?.taskPath).toBeNull();
    expect(selectCockpitTaskPath(state)).toBe(TASK_PATH);
  });

  it("refreshes live cockpit content when watched cockpit files change", async () => {
    const store = createHarnessStore();
    setupLiveSession(store, 1);
    store.dispatch({
      type: "sessions/cockpitContentLoaded",
      payload: {
        sessionId: 1,
        checklistPath: TASK_PATH + "/checklist.md",
        checklistContent: "# old content",
        tracePath: null,
        traceContent: null,
        frictionPath: TASK_PATH + "/friction.md",
        frictionContent: null,
        planPath: TASK_PATH + "/plan.md",
        planContent: "# old plan",
        techSpecPath: TASK_PATH + "/tech-spec.md",
        techSpecContent: null,
      },
    });

    mockReadFile.mockResolvedValue("# refreshed content");

    await store.dispatch(
      refreshCockpitContentForTouchedFiles({
        sessionId: 1,
        filePaths: [
          TASK_PATH + "/checklist.md",
          TASK_PATH + "/friction.md",
          TASK_PATH + "/plan.md",
          TASK_PATH + "/tech-spec.md",
        ],
      }),
    );

    const state = store.getState() as RootState;
    expect(state.sessions.byId[1]?.cockpitChecklistContent).toBe("# refreshed content");
    expect(state.sessions.byId[1]?.cockpitFrictionContent).toBe("# refreshed content");
    expect(state.sessions.byId[1]?.cockpitPlanContent).toBe("# refreshed content");
    expect(state.sessions.byId[1]?.cockpitTechSpecContent).toBe("# refreshed content");
  });

  it("rejects an older cockpit artifact load that completes after a same-session task switch", async () => {
    const store = createHarnessStore();
    setupLivePiRpcSession(store, 1);
    let olderStarted = false;
    let newerStarted = false;
    let resolveOlder: (value: string) => void = (_value: string) => {
      throw new Error("older checklist read was not started");
    };
    let resolveNewer: (value: string) => void = (_value: string) => {
      throw new Error("newer checklist read was not started");
    };
    mockReadFile.mockImplementation((path: string) => {
      if (path === `${TASK_PATH}/checklist.md`) {
        return new Promise<string>((resolve) => {
          olderStarted = true;
          resolveOlder = resolve;
        });
      }
      if (path === `${OTHER_TASK_PATH}/checklist.md`) {
        return new Promise<string>((resolve) => {
          newerStarted = true;
          resolveNewer = resolve;
        });
      }
      if (path === `${TASK_PATH}/trace.md`) return Promise.resolve("# old trace");
      if (path === `${TASK_PATH}/plan.md`) return Promise.resolve("# old plan");
      if (path === `${OTHER_TASK_PATH}/trace.md`) return Promise.resolve("# new trace");
      if (path === `${OTHER_TASK_PATH}/plan.md`) return Promise.resolve("# new plan");
      return Promise.resolve(null);
    });

    const older = store.dispatch(processTaskActivatedForLivePiRpcSession({ taskPath: TASK_PATH }));
    const newer = store.dispatch(
      processTaskActivatedForLivePiRpcSession({ taskPath: OTHER_TASK_PATH }),
    );
    await vi.waitFor(() => {
      expect(olderStarted).toBe(true);
      expect(newerStarted).toBe(true);
    });
    resolveNewer("# new checklist");
    await newer;
    resolveOlder("# stale checklist");
    await older;

    const state = store.getState() as RootState;
    expect(state.sessions.byId[1]?.taskPath).toBe(OTHER_TASK_PATH);
    expect(state.sessions.byId[1]?.cockpitChecklistPath).toBe(`${OTHER_TASK_PATH}/checklist.md`);
    expect(state.sessions.byId[1]?.cockpitChecklistContent).toBe("# new checklist");
  });

  it("rejects an older cockpit artifact read that completes after a newer refresh", async () => {
    const store = createHarnessStore();
    setupLiveSession(store, 1);
    const checklistPath = TASK_PATH + "/checklist.md";
    store.dispatch({
      type: "sessions/cockpitContentLoaded",
      payload: {
        sessionId: 1,
        checklistPath,
        checklistContent: "# old content",
        tracePath: null,
        traceContent: null,
        frictionPath: null,
        frictionContent: null,
        planPath: null,
        planContent: null,
      },
    });

    let resolveOlder!: (value: string) => void;
    let resolveNewer!: (value: string) => void;
    mockReadFile
      .mockImplementationOnce(() => new Promise<string>((resolve) => (resolveOlder = resolve)))
      .mockImplementationOnce(() => new Promise<string>((resolve) => (resolveNewer = resolve)));

    const older = store.dispatch(
      refreshCockpitContentForTouchedFiles({ sessionId: 1, filePaths: [checklistPath] }),
    );
    const newer = store.dispatch(
      refreshCockpitContentForTouchedFiles({ sessionId: 1, filePaths: [checklistPath] }),
    );
    resolveNewer("# final content");
    await newer;
    resolveOlder("# stale content");
    await older;

    expect((store.getState() as RootState).sessions.byId[1]?.cockpitChecklistContent).toBe(
      "# final content",
    );
  });

  it("invalidates only matching comparisons for new canonical origin-bound edits, not duplicate or stale origins", async () => {
    const store = createHarnessStore();
    setupLivePiRpcSession(store, 1);
    for (const [id, root] of [
      ["matching", "/ws"],
      ["other", "/other"],
    ]) {
      store.dispatch(comparisonOpened(id));
      store.dispatch(comparisonReadStarted({ contextId: id, requestId: id }));
      store.dispatch(
        comparisonReadFinished({
          contextId: id,
          requestId: id,
          observations: [
            {
              root,
              branch: "feature",
              head: "abc",
              target: null,
              branchError: "unavailable",
              metadataPaths: [],
              branchEntries: [],
              localEntries: [],
              branchLimited: false,
              localLimited: false,
              observedAt: 1,
            },
          ],
        }),
      );
    }
    const intent = store.getState().uiPrefs;
    const payload = {
      sessionId: 1,
      filePath: "src/a.ts",
      diffPayload: { before: "old", after: "new" },
      rpcSessionId: "rpc-1",
      toolCallId: "edit-one",
      toolName: "edit",
    };
    await store.dispatch(processPiRpcFileEdited(payload));
    expect(store.getState().git.comparisonContexts.matching.invalidationRevision).toBe(1);
    expect(store.getState().git.comparisonContexts.other.invalidationRevision).toBe(0);
    await store.dispatch(processPiRpcFileEdited(payload));
    await store.dispatch(
      processPiRpcFileEdited({ ...payload, rpcSessionId: "obsolete", toolCallId: "stale-edit" }),
    );
    expect(store.getState().git.comparisonContexts.matching.invalidationRevision).toBe(1);
    await store.dispatch(
      processPiRpcFileEdited({
        ...payload,
        diffPayload: { before: "new", after: "newer bytes" },
        toolCallId: "edit-two",
      }),
    );
    expect(store.getState().git.comparisonContexts.matching.invalidationRevision).toBe(2);
    expect(store.getState().uiPrefs).toBe(intent);
  });
  it("canonicalizes relative Pi edit paths to workspace paths", async () => {
    const store = createHarnessStore();
    setupLiveSession(store, 1);

    await store.dispatch(
      processPiRpcFileEdited({
        sessionId: 1,
        filePath: "src/a.ts",
        diffPayload: { before: "old", after: "new" },
        rpcSessionId: "sid-1",
        toolCallId: "tool-1",
        toolName: "edit",
      }),
    );

    const state = store.getState() as RootState;
    const recordId = `pi:1:tool-1:/ws/src/a.ts:${diffPayloadIdentity({ before: "old", after: "new" })}`;
    expect(state.diffRecords.byId[recordId]?.path).toBe("/ws/src/a.ts");
    expect(state.harness.sessionActivity[1]?.turns[0].files["/ws/src/a.ts"]).toBeDefined();
  });

  it("refreshes touched clean tabs while preserving dirty edits and image data URLs", async () => {
    const store = createHarnessStore();
    setupLiveSession(store, 1);
    mockReadFile.mockImplementation((path: string) => Promise.resolve(`# refreshed ${path}`));

    store.dispatch({
      type: "tabs/tabOpened",
      payload: {
        id: "project:/ws/src/a.ts",
        path: "/ws/src/a.ts",
        name: "a.ts",
        content: "old",
        savedContent: "old",
        isDirty: false,
        language: "typescript",
        isMarkdown: false,
        isImage: false,
        imageUrl: null,
        isReadOnly: false,
        kind: "project-file",
      },
    });
    store.dispatch({
      type: "tabs/tabOpened",
      payload: {
        id: "project:/ws/src/dirty.ts",
        path: "/ws/src/dirty.ts",
        name: "dirty.ts",
        content: "local edit",
        savedContent: "old",
        isDirty: true,
        language: "typescript",
        isMarkdown: false,
        isImage: false,
        imageUrl: null,
        isReadOnly: false,
        kind: "project-file",
      },
    });
    store.dispatch({
      type: "tabs/tabOpened",
      payload: {
        id: "project:/ws/assets/logo.png",
        path: "/ws/assets/logo.png",
        name: "logo.png",
        content: "",
        savedContent: "",
        isDirty: false,
        language: "plaintext",
        isMarkdown: false,
        isImage: true,
        imageUrl: "old-url",
        isReadOnly: true,
        kind: "project-file",
      },
    });

    await store.dispatch(
      processPiRpcFileEdited({
        sessionId: 1,
        filePath: "/ws/src/a.ts",
        diffPayload: { before: "old", after: "new" },
      }),
    );
    await store.dispatch(
      processPiRpcFileEdited({
        sessionId: 1,
        filePath: "/ws/src/dirty.ts",
        diffPayload: { before: "old", after: "local edit" },
      }),
    );
    await store.dispatch(
      processPiRpcFileEdited({
        sessionId: 1,
        filePath: "/ws/assets/logo.png",
        diffPayload: { before: "", after: "binary" },
      }),
    );

    const state = store.getState() as RootState;
    expect(state.tabs.byId["project:/ws/src/a.ts"]?.content).toBe("# refreshed /ws/src/a.ts");
    expect(state.tabs.byId["project:/ws/src/a.ts"]?.isDirty).toBe(false);
    expect(state.tabs.byId["project:/ws/src/dirty.ts"]?.content).toBe("local edit");
    expect(state.tabs.byId["project:/ws/assets/logo.png"]?.imageUrl).toBe(
      "data:image/png;base64,refreshed",
    );
  });

  it("keeps existing tab content when touched file refresh fails", async () => {
    const store = createHarnessStore();
    setupLiveSession(store, 1);
    mockReadFile.mockRejectedValueOnce(new Error("gone"));

    store.dispatch({
      type: "tabs/tabOpened",
      payload: {
        id: "project:/ws/src/missing.ts",
        path: "/ws/src/missing.ts",
        name: "missing.ts",
        content: "keep me",
        savedContent: "keep me",
        isDirty: false,
        language: "typescript",
        isMarkdown: false,
        isImage: false,
        imageUrl: null,
        isReadOnly: true,
        kind: "project-file",
      },
    });

    await store.dispatch(
      processPiRpcFileEdited({
        sessionId: 1,
        filePath: "/ws/src/missing.ts",
        diffPayload: { before: "old", after: "new" },
      }),
    );

    expect((store.getState() as RootState).tabs.byId["project:/ws/src/missing.ts"]?.content).toBe(
      "keep me",
    );
  });

  it("leaves cockpit content unchanged when touched files do not match current cockpit paths", async () => {
    const store = createHarnessStore();
    setupLiveSession(store, 1);
    store.dispatch({
      type: "sessions/cockpitContentLoaded",
      payload: {
        sessionId: 1,
        checklistPath: TASK_PATH + "/checklist.md",
        checklistContent: "# old content",
        tracePath: TASK_PATH + "/trace.md",
        traceContent: "# old trace",
        frictionPath: TASK_PATH + "/friction.md",
        frictionContent: null,
        planPath: TASK_PATH + "/plan.md",
        planContent: "# old plan",
      },
    });

    await store.dispatch(
      refreshCockpitContentForTouchedFiles({
        sessionId: 1,
        filePaths: [TASK_PATH + "/v1/other.md"],
      }),
    );

    const state = store.getState() as RootState;
    expect(state.sessions.byId[1]?.cockpitChecklistContent).toBe("# old content");
    expect(mockReadFile).not.toHaveBeenCalledWith(TASK_PATH + "/checklist.md");
  });

  it("clears tech spec content when its refresh read fails", async () => {
    const store = createHarnessStore();
    setupLiveSession(store, 1);
    store.dispatch({
      type: "sessions/cockpitContentLoaded",
      payload: {
        sessionId: 1,
        checklistPath: TASK_PATH + "/checklist.md",
        checklistContent: "# checklist",
        tracePath: TASK_PATH + "/trace.md",
        traceContent: "# trace",
        frictionPath: TASK_PATH + "/friction.md",
        frictionContent: "# friction",
        planPath: TASK_PATH + "/plan.md",
        planContent: "# plan",
        techSpecPath: TASK_PATH + "/tech-spec.md",
        techSpecContent: "# old tech spec",
      },
    });
    mockReadFile.mockRejectedValue(new Error("missing"));

    await store.dispatch(
      refreshCockpitContentForTouchedFiles({
        sessionId: 1,
        filePaths: [TASK_PATH + "/tech-spec.md"],
      }),
    );

    const state = store.getState() as RootState;
    expect(state.sessions.byId[1]?.cockpitTechSpecPath).toBe(TASK_PATH + "/tech-spec.md");
    expect(state.sessions.byId[1]?.cockpitTechSpecContent).toBeNull();
    expect(state.sessions.byId[1]?.cockpitPlanContent).toBe("# plan");
  });

  it("preserves previous cockpit artifact content when refresh reads fail", async () => {
    const store = createHarnessStore();
    setupLiveSession(store, 1);
    store.dispatch({
      type: "sessions/cockpitContentLoaded",
      payload: {
        sessionId: 1,
        checklistPath: TASK_PATH + "/checklist.md",
        checklistContent: "# old checklist",
        tracePath: TASK_PATH + "/trace.md",
        traceContent: "# old trace",
        frictionPath: TASK_PATH + "/friction.md",
        frictionContent: "# old friction",
        planPath: TASK_PATH + "/plan.md",
        planContent: "# old plan",
      },
    });
    mockReadFile.mockRejectedValue(new Error("read failed"));

    await store.dispatch(
      refreshCockpitContentForTouchedFiles({
        sessionId: 1,
        filePaths: [
          TASK_PATH + "/checklist.md",
          TASK_PATH + "/trace.md",
          TASK_PATH + "/friction.md",
          TASK_PATH + "/plan.md",
        ],
      }),
    );

    const state = store.getState() as RootState;
    expect(state.sessions.byId[1]?.cockpitChecklistContent).toBe("# old checklist");
    expect(state.sessions.byId[1]?.cockpitTraceContent).toBe("# old trace");
    expect(state.sessions.byId[1]?.cockpitFrictionContent).toBe("# old friction");
    expect(state.sessions.byId[1]?.cockpitPlanContent).toBe("# old plan");
  });

  it("preserves session diff records while clearing stale diff selection when a new task activates", async () => {
    const store = createHarnessStore();
    setupLivePiRpcSession(store, 1);
    store.dispatch({
      type: "sessions/cockpitDiffSelected",
      payload: { sessionId: 1, selection: { path: "/ws/old.ts" } },
    });
    store.dispatch(
      diffRecordUpserted({
        id: "pi:1:tool-1:/ws/old.ts",
        source: "pi-rpc-tool-result-diff",
        path: "/ws/old.ts",
        createdTs: 1000,
        before: "old",
        after: "new",
        sessionId: 1,
      }),
    );

    await store.dispatch(processTaskActivatedForLivePiRpcSession({ taskPath: TASK_PATH }));

    const state = store.getState() as RootState;
    expect(state.sessions.byId[1]?.taskPath).toBe(TASK_PATH);
    expect(state.sessions.byId[1]?.cockpitDiffSelection).toBeNull();
    expect(state.diffRecords.bySessionId[1]).toContain("pi:1:tool-1:/ws/old.ts");
    expect(state.diffRecords.byId["pi:1:tool-1:/ws/old.ts"]?.before).toBe("old");
  });

  it("keeps cockpit visibility user-driven while content follows live session", async () => {
    const store = createHarnessStore();
    setupLivePiRpcSession(store, 1);
    store.dispatch({ type: "uiPrefs/cockpitShown" });

    await store.dispatch(processTaskActivatedForLivePiRpcSession({ taskPath: TASK_PATH }));

    const state = store.getState() as RootState;
    const visibleTabs = selectVisibleTabs(state);
    expect(visibleTabs.find((t) => t.kind === "live-cockpit")).toBeDefined();
    expect(state.uiPrefs.cockpitVisible).toBe(true);
    expect(selectCockpitTaskPath(state)).toBe(TASK_PATH);
  });

  it("keeps cockpit out of visible tabs until the operator opens it", () => {
    const store = createHarnessStore();
    store.dispatch({
      type: "selection/taskOpened",
      payload: { epicId: "E0001", taskPath: TASK_PATH },
    });

    const state = store.getState() as RootState;
    const visibleTabs = selectVisibleTabs(state);
    expect(visibleTabs.find((t) => t.kind === "live-cockpit")).toBeUndefined();
  });
});
