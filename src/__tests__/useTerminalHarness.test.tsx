import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import React from "react";
import { Provider } from "react-redux";
import { configureStore } from "@reduxjs/toolkit";
import { useTerminalHarness } from "../hooks/useTerminalHarness";
import { harnessSlice } from "../store/slices/harnessSlice";
import { sessionsSlice } from "../store/slices/sessionsSlice";
import { selectionSlice } from "../store/slices/selectionSlice";
import { uiPrefsSlice } from "../store/slices/uiPrefsSlice";
import { workspaceSlice } from "../store/slices/workspaceSlice";
import type { WorkspaceSummary } from "../types";
import { makeWorkspaceSummary } from "./factories";

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

const { mockScan } = vi.hoisted(() => ({
  mockScan: vi.fn(),
}));

vi.mock("../services/workspace", () => ({
  scanCurrentWorkspace: () => mockScan(),
}));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const TASK_PATH = "/ws/epics/E0001-test-epic/T001-test-task";

const WORKSPACE: WorkspaceSummary = makeWorkspaceSummary({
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
  repos: [],
});

function createTestStore() {
  return configureStore({
    reducer: {
      harness: harnessSlice.reducer,
      sessions: sessionsSlice.reducer,
      selection: selectionSlice.reducer,
      uiPrefs: uiPrefsSlice.reducer,
      workspace: workspaceSlice.reducer,
    },
  });
}

function renderHook_() {
  const store = createTestStore();
  const wrapper = ({ children }: { children: React.ReactNode }) =>
    React.createElement(Provider, { store, children });
  const renderResult = renderHook(() => useTerminalHarness(), { wrapper });
  return { ...renderResult, store };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

beforeEach(() => {
  vi.clearAllMocks();
  mockScan.mockResolvedValue(WORKSPACE);
});

describe("useTerminalHarness — initial state", () => {
  it("returns null session IDs, empty records", () => {
    const { result } = renderHook_();
    expect(result.current.activeTerminalSessionId).toBeNull();
    expect(result.current.liveTerminalSessionId).toBeNull();
    expect(result.current.sessionStatuses).toEqual({});
    expect(result.current.terminalSessionTaskPaths).toEqual({});
    expect(result.current.editingNowPath).toBeNull();
    expect(result.current.turns).toEqual([]);
  });
});

describe("useTerminalHarness — setters", () => {
  it("sets active and live terminal session IDs via Redux", async () => {
    const { result } = renderHook_();

    await act(async () => {
      result.current.setActiveTerminalSessionId(1);
      result.current.setLiveTerminalSessionId(1);
      await new Promise((r) => setTimeout(r, 10));
    });

    expect(result.current.activeTerminalSessionId).toBe(1);
    expect(result.current.liveTerminalSessionId).toBe(1);
  });

  it("allows different active and live sessions", async () => {
    const { result } = renderHook_();

    await act(async () => {
      result.current.setActiveTerminalSessionId(2);
      result.current.setLiveTerminalSessionId(1);
      await new Promise((r) => setTimeout(r, 10));
    });

    expect(result.current.activeTerminalSessionId).toBe(2);
    expect(result.current.liveTerminalSessionId).toBe(1);
  });
});

describe("useTerminalHarness — terminal session task paths", () => {
  it("manages terminal session task paths", async () => {
    const { result } = renderHook_();

    await act(async () => {
      result.current.setTerminalSessionTaskPaths({ 1: TASK_PATH });
      await new Promise((r) => setTimeout(r, 10));
    });

    expect(result.current.terminalSessionTaskPaths[1]?.taskPath).toBe(TASK_PATH);
  });

  it("clears terminal session task path", async () => {
    const { result } = renderHook_();

    await act(async () => {
      result.current.setTerminalSessionTaskPaths({ 1: TASK_PATH });
      await new Promise((r) => setTimeout(r, 10));
    });

    await act(async () => {
      result.current.setTerminalSessionTaskPaths({ 1: null });
      await new Promise((r) => setTimeout(r, 10));
    });

    expect(result.current.terminalSessionTaskPaths[1]?.taskPath).toBeNull();
  });
});

describe("useTerminalHarness — syncTaskSelectionForTerminalSession", () => {
  it("selects epic/task when session has remembered task", async () => {
    mockScan.mockResolvedValue(WORKSPACE);
    const { result, store } = renderHook_();

    await act(async () => {
      // Set remembered task path via sessionsSlice
      store.dispatch({ type: "sessions/taskRemembered", payload: { sessionId: 1, taskPath: TASK_PATH } });
    });

    await act(async () => {
      await result.current.syncTaskSelectionForTerminalSession(1);
    });

    expect(store.getState().selection.epicId).toBe("E0001");
    expect(store.getState().selection.taskPath).toBe(TASK_PATH);
    expect(store.getState().uiPrefs.sidebarView).toBe("tasks");
  });

  it("no-ops for null session (no explicit clear — selectors handle staleness T056 B2)", async () => {
    const { result, store } = renderHook_();

    // Set initial state
    store.dispatch({ type: "selection/taskOpened", payload: { epicId: "E0001", taskPath: TASK_PATH } });
    const before = store.getState().selection.taskPath;

    await act(async () => {
      await result.current.syncTaskSelectionForTerminalSession(null);
    });

    // T056 B2: no explicit selectionCleared — raw state preserved,
    // but selectSelectedTaskPath validates against workspace at read time.
    expect(store.getState().selection.taskPath).toBe(before);
  });
});

describe("useTerminalHarness — editingNowPath and turns", () => {
  it("returns null editingNowPath when no live session", () => {
    const { result } = renderHook_();
    expect(result.current.editingNowPath).toBeNull();
    expect(result.current.turns).toEqual([]);
  });
});
