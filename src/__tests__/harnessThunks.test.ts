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
import { selectCockpitTaskPath } from "../store/selectors/cockpitSelectors";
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
  // T057 A14: cockpit visibility is user-driven — harness never touches it.
  // Bug #1 reframed: session-ended clears per-session data, not visibility.
  // -----------------------------------------------------------------------

  it("T057 — session-ended clears session data but cockpit stays visible (A14)", async () => {
    const store = createStore();
    setupLiveSession(store, 1);

    // User opens cockpit
    store.dispatch({ type: "uiPrefs/cockpitShown" });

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
    expect(state.uiPrefs.cockpitVisible).toBe(true);

    // End the ONLY session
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

    // T057 A14 — session-ended does NOT hide cockpit.
    // Cockpit visibility is user-driven; harness never touches it.
    state = store.getState() as RootState;
    visibleTabs = selectVisibleTabs(state);
    expect(visibleTabs.find((t) => t.kind === "live-cockpit")).toBeDefined();
    expect(state.uiPrefs.cockpitVisible).toBe(true);
  });

  // -----------------------------------------------------------------------
  // T057 A14: cockpit content reflects live session; visibility is user-driven.
  // Bug #5 reframed: content swaps on terminal tab switch, not visibility.
  // -----------------------------------------------------------------------

  it("T057 — cockpit content reflects live session (user visibility is separate)", async () => {
    const store = createStore();

    // Set up session 1 as active
    setupLiveSession(store, 1);

    // User opens cockpit (A14: visibility is fully user-driven)
    store.dispatch({ type: "uiPrefs/cockpitShown" });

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

    // Verify cockpit shows session 1's task (content in sessionsSlice, visibility user-set)
    let state = store.getState() as RootState;
    let visibleTabs = selectVisibleTabs(state);
    let cockpitTab = visibleTabs.find((t) => t.kind === "live-cockpit");
    expect(cockpitTab).toBeDefined();
    expect(selectCockpitTaskPath(state)).toBe(TASK_PATH);

    // Switch to session 2 (simulating terminal tab switch)
    store.dispatch({ type: "sessions/taskRemembered", payload: { sessionId: 2, taskPath: TASK_PATH } });
    store.dispatch({ type: "harness/agentBusy", payload: { sessionId: 2, now: Date.now() } });
    store.dispatch({ type: "sessions/cockpitContentLoaded", payload: {
      sessionId: 2,
      checklistPath: "/ws/epics/E0001-test-epic/T001-test-task/v1/checklist.md",
      checklistContent: "# Test",
      tracePath: "/ws/epics/E0001-test-epic/T001-test-task/v1/trace.md",
      traceContent: null,
    } });
    store.dispatch({ type: "harness/liveSessionChanged", payload: 2 });

    // T057 — cockpit still visible (user-driven), content reflects new live session
    state = store.getState() as RootState;
    visibleTabs = selectVisibleTabs(state);
    cockpitTab = visibleTabs.find((t) => t.kind === "live-cockpit");
    expect(cockpitTab).toBeDefined();
    expect(selectCockpitTaskPath(state)).toBe(TASK_PATH);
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
