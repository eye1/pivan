import { describe, it, expect, vi, beforeEach } from "vitest";
import { configureStore } from "@reduxjs/toolkit";
import { harnessSlice } from "../store/slices/harnessSlice";
import { sessionsSlice } from "../store/slices/sessionsSlice";
import { selectionSlice } from "../store/slices/selectionSlice";
import { tabsSlice } from "../store/slices/tabsSlice";
import { uiPrefsSlice } from "../store/slices/uiPrefsSlice";
import { workspaceSlice, workspaceLoaded } from "../store/slices/workspaceSlice";
import { diffRecordsSlice, diffRecordUpserted } from "../store/slices/diffRecordsSlice";
import {
  processPiRpcFileEdited,
  processTaskActivatedForLivePiRpcSession,
  refreshLiveCockpitContentForTouchedFiles,
} from "../store/thunks/harnessThunks";
import { selectVisibleTabs } from "../store/selectors/tabsSelectors";
import { selectCockpitTaskPath } from "../store/selectors/cockpitSelectors";
import { diffPayloadIdentity } from "../lib/diffRecords";
import { makeWorkspaceSummary } from "./factories";
import type { RootState } from "../store/store";

const { mockScan, mockReadFile } = vi.hoisted(() => ({
  mockScan: vi.fn(),
  mockReadFile: vi.fn(),
}));

vi.mock("../services/workspace", () => ({
  scanCurrentWorkspace: () => mockScan(),
  readWorkspaceFile: (path: string) => mockReadFile(path),
}));

const TASK_PATH = "/ws/epics/E0001-test-epic/T001-test-task";
const OTHER_TASK_PATH = "/ws/epics/E0001-test-epic/T002-other-task";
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
          id: "T001",
          slug: "test-task",
          path: TASK_PATH,
          hasChecklist: true,
          latestVersion: "v1",
          statusText: "In progress",
          progressText: "60%",
          progressPercent: 60,
          lock: null,
        },
        {
          id: "T002",
          slug: "other-task",
          path: OTHER_TASK_PATH,
          hasChecklist: true,
          latestVersion: "v1",
          statusText: "In progress",
          progressText: "10%",
          progressPercent: 10,
          lock: null,
        },
      ],
    },
  ],
});

function createStore() {
  const store = configureStore({
    reducer: {
      harness: harnessSlice.reducer,
      sessions: sessionsSlice.reducer,
      selection: selectionSlice.reducer,
      tabs: tabsSlice.reducer,
      uiPrefs: uiPrefsSlice.reducer,
      workspace: workspaceSlice.reducer,
      diffRecords: diffRecordsSlice.reducer,
    },
  });
  store.dispatch(workspaceLoaded(WS));
  return store;
}

function setupLivePiRpcSession(store: ReturnType<typeof createStore>, sessionId: number) {
  store.dispatch({ type: "sessions/sessionCreated", payload: sessionId });
  store.dispatch({ type: "harness/piRpcSessionRegistered", payload: sessionId });
  store.dispatch({ type: "harness/liveSessionChanged", payload: sessionId });
}

function setupLiveSession(
  store: ReturnType<typeof createStore>,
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
  });

  it("activates a task only for the live Pi RPC cockpit session", async () => {
    const store = createStore();
    setupLivePiRpcSession(store, 1);

    await store.dispatch(processTaskActivatedForLivePiRpcSession({ taskPath: TASK_PATH }));

    const state = store.getState() as RootState;
    expect(state.sessions.byId[1]?.taskPath).toBe(TASK_PATH);
    expect(state.harness.sessionActivity[1]).toBeDefined();
    expect(state.sessions.byId[1]?.cockpitChecklistContent).toContain("# Test checklist");
    expect(state.sessions.byId[1]?.cockpitPlanPath).toBe(`${TASK_PATH}/v1/plan.md`);
    expect(state.sessions.byId[1]?.cockpitPlanContent).toContain("# Test checklist");
    expect(state.uiPrefs.cockpitVisible).toBe(false);
  });

  it("does not let heuristic activation overwrite explicit Kanban session context", async () => {
    const store = createStore();
    store.dispatch({ type: "sessions/sessionCreated", payload: 1 });
    store.dispatch({
      type: "harness/piRpcSessionRegistered",
      payload: {
        cockpitSessionId: 1,
        rpcSessionId: "kanban-task-workflow-1",
        context: {
          runId: "workflow-1",
          epicId: "E0001",
          taskId: "T001",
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

  it("does not activate a task for a plain embedded Pi session", async () => {
    const store = createStore();
    store.dispatch({ type: "sessions/sessionCreated", payload: 1 });
    store.dispatch({ type: "harness/liveSessionChanged", payload: 1 });

    await store.dispatch(processTaskActivatedForLivePiRpcSession({ taskPath: TASK_PATH }));

    const state = store.getState() as RootState;
    expect(state.sessions.byId[1]?.taskPath).toBeNull();
    expect(state.sessions.byId[1]?.cockpitChecklistContent).toBe("");
  });

  it("can associate a specific registered Pi RPC cockpit session without changing live UI intent", async () => {
    const store = createStore();
    setupLivePiRpcSession(store, 1);
    store.dispatch({ type: "sessions/sessionCreated", payload: 2 });
    store.dispatch({ type: "harness/piRpcSessionRegistered", payload: 2 });

    await store.dispatch(
      processTaskActivatedForLivePiRpcSession({ sessionId: 2, taskPath: OTHER_TASK_PATH }),
    );

    const state = store.getState() as RootState;
    expect(state.harness.liveCockpitSessionId).toBe(1);
    expect(state.sessions.byId[2]?.taskPath).toBe(OTHER_TASK_PATH);
    expect(state.sessions.byId[2]?.cockpitChecklistPath).toBe(`${OTHER_TASK_PATH}/v1/checklist.md`);
    expect(state.sessions.byId[1]?.taskPath).toBeNull();
    expect(state.uiPrefs.cockpitVisible).toBe(false);
  });

  it("refreshes live cockpit content when watched cockpit files change", async () => {
    const store = createStore();
    setupLiveSession(store, 1);
    store.dispatch({
      type: "sessions/cockpitContentLoaded",
      payload: {
        sessionId: 1,
        checklistPath: TASK_PATH + "/v1/checklist.md",
        checklistContent: "# old content",
        tracePath: null,
        traceContent: null,
        planPath: TASK_PATH + "/v1/plan.md",
        planContent: "# old plan",
      },
    });

    mockReadFile.mockResolvedValue("# refreshed content");

    await store.dispatch(
      refreshLiveCockpitContentForTouchedFiles([
        TASK_PATH + "/v1/checklist.md",
        TASK_PATH + "/v1/plan.md",
      ]),
    );

    const state = store.getState() as RootState;
    expect(state.sessions.byId[1]?.cockpitChecklistContent).toBe("# refreshed content");
    expect(state.sessions.byId[1]?.cockpitPlanContent).toBe("# refreshed content");
  });

  it("canonicalizes relative Pi edit paths to workspace paths", async () => {
    const store = createStore();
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

  it("preserves session diff records while clearing stale diff selection when a new task activates", async () => {
    const store = createStore();
    setupLivePiRpcSession(store, 1);
    store.dispatch({
      type: "sessions/cockpitDiffSelected",
      payload: { sessionId: 1, selection: { turnId: "old-turn", path: "/ws/old.ts" } },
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
    const store = createStore();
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
    const store = createStore();
    store.dispatch({
      type: "selection/taskOpened",
      payload: { epicId: "E0001", taskPath: TASK_PATH },
    });

    const state = store.getState() as RootState;
    const visibleTabs = selectVisibleTabs(state);
    expect(visibleTabs.find((t) => t.kind === "live-cockpit")).toBeUndefined();
  });
});
