import { describe, it, expect, vi, beforeEach } from "vitest";
import { configureStore } from "@reduxjs/toolkit";
import { harnessSlice } from "../store/slices/harnessSlice";
import { sessionsSlice } from "../store/slices/sessionsSlice";
import { selectionSlice } from "../store/slices/selectionSlice";
import { tabsSlice } from "../store/slices/tabsSlice";
import { uiPrefsSlice } from "../store/slices/uiPrefsSlice";
import { workspaceSlice, workspaceLoaded } from "../store/slices/workspaceSlice";
import { processHarnessEvent } from "../store/thunks/harnessThunks";
import { selectVisibleTabs } from "../store/selectors/tabsSelectors";
import { makeWorkspaceSummary } from "./factories";
import type { RootState } from "../store/store";
import type { HarnessEventPlan } from "../harness/planner";

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

const { mockScan, mockReadFile } = vi.hoisted(() => ({
  mockScan: vi.fn(),
  mockReadFile: vi.fn(),
}));

vi.mock("../services/workspace", () => ({
  scanCurrentWorkspace: () => mockScan(),
  readWorkspaceFile: (path: string) => mockReadFile(path),
}));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const TASK_PATH = "/ws/epics/E0001-test-epic/T001-test-task";
const WS = makeWorkspaceSummary({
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
      ],
    },
  ],
});

function createStore(_overrides: Record<string, unknown> = {}) {
  const store = configureStore({
    reducer: {
      harness: harnessSlice.reducer,
      sessions: sessionsSlice.reducer,
      selection: selectionSlice.reducer,
      tabs: tabsSlice.reducer,
      uiPrefs: uiPrefsSlice.reducer,
      workspace: workspaceSlice.reducer,
    },
  });
  store.dispatch(workspaceLoaded(WS));
  return store;
}

function sessionEndedPlan(eventSessionId: number): HarnessEventPlan {
  return {
    preRouteActions: [],
    eventSessionId,
    route: "session-ended",
  };
}

function liveTaskEventPlan(eventSessionId: number, _eventType = "task-activated" as const): HarnessEventPlan {
  return {
    preRouteActions: [],
    eventSessionId,
    route: "live-task-event",
  };
}

/**
 * Set up a live session with an active status and remembered task.
 */
function setupLiveSession(store: ReturnType<typeof createStore>, sessionId: number, taskPath = TASK_PATH) {
  store.dispatch({ type: "harness/liveSessionChanged", payload: sessionId });
  store.dispatch({ type: "harness/agentBusy", payload: { sessionId, now: Date.now() } });
  store.dispatch({ type: "sessions/taskRemembered", payload: { sessionId, taskPath } });
}

// ---------------------------------------------------------------------------
// T056 regression tests — Bug #1 & Bug #5
// ---------------------------------------------------------------------------

describe("harnessThunks — T056 regression (bugs #1, #5)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockScan.mockResolvedValue(WS);
    mockReadFile.mockResolvedValue("# Test checklist\n\n- [ ] item");
  });

  // -----------------------------------------------------------------------
  // Bug #1: Cockpit disappears on session-ended — last agent ends,
  // no session has status → gate hides cockpit. No tabClosed dispatch.
  // -----------------------------------------------------------------------

  it("Bug #1 — cockpit disappears on session-ended without tabClosed dispatch", async () => {
    const store = createStore();
    setupLiveSession(store, 1);

    await store.dispatch(processHarnessEvent({
      event: {
        version: 1,
        eventType: "task-activated",
        taskPath: TASK_PATH,
        filePaths: [],
        primaryPath: "",
        note: null,
        harnessSessionId: "/ws/sessions/1.jsonl",
        harnessSessionLabel: "session-1.jsonl",
        guiTerminalSessionId: "1",
      },
      plan: liveTaskEventPlan(1),
    }));

    let state = store.getState() as RootState;
    let visibleTabs = selectVisibleTabs(state);
    expect(visibleTabs.find((t) => t.kind === "live-cockpit")).toBeDefined();

    // End the ONLY session — no agent running anywhere
    await store.dispatch(processHarnessEvent({
      event: {
        version: 1,
        eventType: "session-ended",
        taskPath: null,
        filePaths: [],
        primaryPath: "",
        note: null,
        harnessSessionId: "/ws/sessions/1.jsonl",
        harnessSessionLabel: "session-1.jsonl",
        guiTerminalSessionId: "1",
      },
      plan: sessionEndedPlan(1),
    }));

    // Cockpit hidden — last agent ended, no session has status
    state = store.getState() as RootState;
    visibleTabs = selectVisibleTabs(state);
    expect(visibleTabs.find((t) => t.kind === "live-cockpit")).toBeUndefined();
  });

  // -----------------------------------------------------------------------
  // Bug #5: Cockpit auto-appears on terminal tab switch with remembered task
  // -----------------------------------------------------------------------

  it("Bug #5 — cockpit appears for new session's task without openTaskCockpit dispatch", async () => {
    const store = createStore();

    // Set up session 1 as active
    setupLiveSession(store, 1);

    // Activate task T001 in session 1
    await store.dispatch(processHarnessEvent({
      event: {
        version: 1,
        eventType: "task-activated",
        taskPath: TASK_PATH,
        filePaths: [],
        primaryPath: "",
        note: null,
        harnessSessionId: "/ws/sessions/1.jsonl",
        harnessSessionLabel: "session-1.jsonl",
        guiTerminalSessionId: "1",
      },
      plan: liveTaskEventPlan(1),
    }));

    // Verify cockpit shows session 1's task
    let state = store.getState() as RootState;
    let visibleTabs = selectVisibleTabs(state);
    let cockpitTab = visibleTabs.find((t) => t.kind === "live-cockpit");
    expect(cockpitTab?.cockpitTaskPath).toBe(TASK_PATH);

    // Switch to session 2 (simulating terminal tab switch)
    // Session 2 already has a remembered task from useTerminalHarness
    store.dispatch({ type: "sessions/taskRemembered", payload: { sessionId: 2, taskPath: TASK_PATH } });
    store.dispatch({ type: "harness/agentBusy", payload: { sessionId: 2, now: Date.now() } });
    // Simulate loadCockpitContent completing (cockpitContentReady gates visibility)
    store.dispatch({ type: "sessions/cockpitContentLoaded", payload: {
      sessionId: 2,
      checklistPath: "/ws/epics/E0001-test-epic/T001-test-task/v1/checklist.md",
      checklistContent: "# Test",
      tracePath: "/ws/epics/E0001-test-epic/T001-test-task/v1/trace.md",
      traceContent: null,
    } });
    store.dispatch({ type: "harness/liveSessionChanged", payload: 2 });

    // Now verify — the selector should show cockpit because:
    // selectedTaskPath (from session 1) still exists in workspace,
    // AND liveTerminalSessionId is 2 with active status
    state = store.getState() as RootState;
    visibleTabs = selectVisibleTabs(state);
    cockpitTab = visibleTabs.find((t) => t.kind === "live-cockpit");
    expect(cockpitTab).toBeDefined();
    // The cockpitTaskPath reflects the selected task
    expect(cockpitTab?.cockpitTaskPath).toBe(TASK_PATH);
  });

  // -----------------------------------------------------------------------
  // Selector-level: cockpit absent when no live session
  // -----------------------------------------------------------------------

  it("selectVisibleTabs excludes cockpit when no live session", () => {
    const store = createStore();
    // Set a valid task selection but no live session
    store.dispatch({ type: "selection/taskOpened", payload: { epicId: "E0001", taskPath: TASK_PATH } });

    const state = store.getState() as RootState;
    const visibleTabs = selectVisibleTabs(state);
    expect(visibleTabs.find((t) => t.kind === "live-cockpit")).toBeUndefined();
  });

  it("cockpit hidden on bare CLI tab when no agent running anywhere", () => {
    const store = createStore();
    store.dispatch({ type: "sessions/sessionCreated", payload: 1 });
    store.dispatch({ type: "harness/liveSessionChanged", payload: 1 });

    const state = store.getState() as RootState;
    const visibleTabs = selectVisibleTabs(state);
    // No agent running anywhere → cockpit hidden
    expect(visibleTabs.find((t) => t.kind === "live-cockpit")).toBeUndefined();
  });
});
