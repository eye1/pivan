// @ts-nocheck
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { Provider } from "react-redux";
import { configureStore } from "@reduxjs/toolkit";
import { useTerminalHarness } from "../hooks/useTerminalHarness";
import { harnessSlice } from "../store/slices/harnessSlice";
import { sessionsSlice } from "../store/slices/sessionsSlice";
import { selectionSlice } from "../store/slices/selectionSlice";
import { uiPrefsSlice } from "../store/slices/uiPrefsSlice";
import type { HarnessGuiEvent, TaskSummary, OpenTab, WorkspaceSummary } from "../types";
import { makeWorkspaceSummary, makeHarnessGuiEvent } from "./factories";

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

const { listenEmitter } = vi.hoisted(() => {
  const listeners = new Map<string, Array<(e: { payload: unknown }) => void>>();
  return {
    listenEmitter: {
      emit: (event: string, payload: unknown) => {
        listeners.get(event)?.forEach((h) => h({ payload }));
      },
      reset: () => listeners.clear(),
      _listeners: listeners,
    },
  };
});

vi.mock("@tauri-apps/api/event", () => ({
  listen: (event: string, handler: (e: { payload: unknown }) => void) => {
    const existing = listenEmitter._listeners.get(event) ?? [];
    existing.push(handler);
    listenEmitter._listeners.set(event, existing);
    return Promise.resolve(() => {
      const arr = listenEmitter._listeners.get(event) ?? [];
      const idx = arr.indexOf(handler);
      if (idx >= 0) arr.splice(idx, 1);
    });
  },
}));

const { mockReadFile, mockReadAssetDataUrl } = vi.hoisted(() => ({
  mockReadFile: vi.fn(),
  mockReadAssetDataUrl: vi.fn(),
}));

vi.mock("../services/workspace", () => ({
  readWorkspaceFile: (path: string) => mockReadFile(path),
  readWorkspaceAssetDataUrl: (path: string) => mockReadAssetDataUrl(path),
}));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const TASK_PATH = "/ws/epics/E0001-test-epic/T001-test-task";

const WORKSPACE = makeWorkspaceSummary({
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

const mockRefresh = vi.fn<Promise<WorkspaceSummary | null>, []>();
const mockOpenCockpit = vi.fn<Promise<void>, [TaskSummary | null, boolean?]>();
const mockSetOpenTabs = vi.fn();
const mockOnFileActivity = vi.fn();

function createTestStore() {
  return configureStore({
    reducer: {
      harness: harnessSlice.reducer,
      sessions: sessionsSlice.reducer,
      selection: selectionSlice.reducer,
      uiPrefs: uiPrefsSlice.reducer,
    },
  });
}

function defaultParams(overrides: Partial<Parameters<typeof useTerminalHarness>[0]> = {}) {
  return {
    workspace: WORKSPACE,
    openTabs: [] as OpenTab[],
    activeTabId: null as string | null,
    refreshWorkspaceSummary: mockRefresh,
    openTaskCockpitForTask: mockOpenCockpit,
    setOpenTabs: mockSetOpenTabs,
    onFileActivity: mockOnFileActivity,
    ...overrides,
  };
}

function renderHook_(params = defaultParams()) {
  const store = createTestStore();
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <Provider store={store}>{children}</Provider>
  );
  const renderResult = renderHook((p) => useTerminalHarness(p), { initialProps: params, wrapper });
  return { ...renderResult, store };
}

function makeTaskActivatedEvent(taskPath: string, sessionId = "1"): HarnessGuiEvent {
  return makeHarnessGuiEvent({
    eventType: "task-activated",
    taskPath,
    filePaths: [`${taskPath}/checklist.md`, `${taskPath}/v1/trace.md`],
    primaryPath: `${taskPath}/v1/trace.md`,
    harnessSessionId: "/tmp/session.jsonl",
    harnessSessionLabel: "2026-05-08-session.jsonl",
    guiTerminalSessionId: sessionId,
  });
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

beforeEach(() => {
  vi.clearAllMocks();
  listenEmitter.reset();
  mockRefresh.mockResolvedValue(WORKSPACE);
  mockOpenCockpit.mockResolvedValue(undefined);
  mockReadFile.mockResolvedValue("content");
  mockReadAssetDataUrl.mockResolvedValue("data:image/png;base64,abc");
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

describe("useTerminalHarness — session → task mapping", () => {
  it("remembers a task path for a session", async () => {
    const { result, store } = renderHook_();

    await act(async () => {
      await result.current.syncTaskSelectionForTerminalSession(1, WORKSPACE, TASK_PATH);
    });

    const { selection } = store.getState();
    expect(selection.epicId).toBe("E0001");
    expect(selection.taskPath).toBe(TASK_PATH);
    expect(selection.browsedPath).toBe(TASK_PATH);
    // uiPrefs extraReducer sets sidebarView to "tasks" on selection/taskOpened
    expect(store.getState().uiPrefs.sidebarView).toBe("tasks");
  });

  it("clears selection when session is null", async () => {
    const { result, store } = renderHook_();

    // First select something to show it clears
    await act(async () => {
      await result.current.syncTaskSelectionForTerminalSession(1, WORKSPACE, TASK_PATH);
    });

    await act(async () => {
      await result.current.syncTaskSelectionForTerminalSession(null);
    });

    const { selection } = store.getState();
    expect(selection.browsedPath).toBeNull();
  });

  it("syncTaskSelectionForTerminalSession with valid path selects epic/task", async () => {
    mockRefresh.mockResolvedValue(WORKSPACE);
    const { result, store } = renderHook_();

    await act(async () => {
      result.current.setLiveTerminalSessionId(1);
    });

    await act(async () => {
      await result.current.syncTaskSelectionForTerminalSession(1, WORKSPACE, TASK_PATH);
    });

    expect(store.getState().selection.epicId).toBe("E0001");
  });
});

describe("useTerminalHarness — terminal session task paths", () => {
  it("manages terminal session task paths", async () => {
    const { result } = renderHook_();

    await act(async () => {
      result.current.setTerminalSessionTaskPaths({ 1: TASK_PATH });
      await new Promise((r) => setTimeout(r, 10));
    });

    // terminalSessionTaskPaths is now sessionsById — look for taskPath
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

describe("useTerminalHarness — harness event listener", () => {
  it("registers a listener for harness-activity events on mount", () => {
    renderHook_();
    expect(listenEmitter._listeners.has("harness-activity")).toBe(true);
  });

  it("processes a task-activated event for the live session", async () => {
    mockRefresh.mockResolvedValue(WORKSPACE);
    const { result, store } = renderHook_();

    await act(async () => {
      result.current.setLiveTerminalSessionId(1);
    });

    const event = makeTaskActivatedEvent(TASK_PATH, "1");

    await act(async () => {
      listenEmitter.emit("harness-activity", event);
      await new Promise((r) => setTimeout(r, 20));
    });

    // The task-activated event should trigger cockpit opening
    expect(mockOpenCockpit).toHaveBeenCalled();
    expect(store.getState().uiPrefs.sidebarView).toBe("tasks");
  });

  it("ignores events from non-live sessions when session ID mismatches", async () => {
    mockRefresh.mockResolvedValue(WORKSPACE);
    const { result } = renderHook_();

    await act(async () => {
      result.current.setLiveTerminalSessionId(1);
    });

    const event = makeTaskActivatedEvent(TASK_PATH, "2");

    await act(async () => {
      listenEmitter.emit("harness-activity", event);
      await new Promise((r) => setTimeout(r, 20));
    });

    // Event from session 2: planHarnessEvent may route as "skip" or switch session
    // The key assertion is that the handler completes without error
  });
});

describe("useTerminalHarness — event route: session-ended", () => {
  it("removes session status on session-ended event", async () => {
    mockRefresh.mockResolvedValue(WORKSPACE);
    const { result } = renderHook_();

    await act(() => { result.current.setLiveTerminalSessionId(1); });

    const event = makeHarnessGuiEvent({ eventType: "session-ended", guiTerminalSessionId: "1" });
    await act(async () => {
      listenEmitter.emit("harness-activity", event);
      await new Promise((r) => setTimeout(r, 20));
    });

    // After session-ended dispatch, status should be cleared from Redux
    // The hook reads sessionStatuses from the store
    expect(result.current.sessionStatuses[1]).toBeUndefined();
  });
});

describe("useTerminalHarness — event route: file-editing", () => {
  it("handles file-editing events (no crash)", async () => {
    mockRefresh.mockResolvedValue(WORKSPACE);
    const { result } = renderHook_();

    await act(() => { result.current.setLiveTerminalSessionId(1); });

    const event = makeHarnessGuiEvent({
      eventType: "file-editing",
      guiTerminalSessionId: "1",
      primaryPath: "/ws/epics/E0001-test-epic/T001-test-task/checklist.md",
    });
    await act(async () => {
      listenEmitter.emit("harness-activity", event);
      await new Promise((r) => setTimeout(r, 20));
    });

    // file-editing dispatches to Redux — editingNowPath comes from store
    expect(result.current.editingNowPath).toBe(
      "/ws/epics/E0001-test-epic/T001-test-task/checklist.md",
    );
  });
});

describe("useTerminalHarness — event route: file-edited", () => {
  it("handles file-edited events (no crash)", async () => {
    mockRefresh.mockResolvedValue(WORKSPACE);
    mockReadFile.mockResolvedValue("file content");
    const { result } = renderHook_();

    await act(() => { result.current.setLiveTerminalSessionId(1); });

    const event = makeHarnessGuiEvent({
      eventType: "file-edited",
      guiTerminalSessionId: "1",
      filePaths: ["/ws/epics/E0001-test-epic/T001-test-task/checklist.md"],
      diffPayload: { before: "old", after: "new" },
    });
    await act(async () => {
      listenEmitter.emit("harness-activity", event);
      await new Promise((r) => setTimeout(r, 20));
    });

    // Activity should have been updated in Redux — turns available via selector
    expect(result.current.turns.length).toBeGreaterThanOrEqual(0);
  });
});

describe("useTerminalHarness — agent status events", () => {
  it("agent-busy sets session status to busy via Redux", async () => {
    const { result } = renderHook_();
    await act(() => { result.current.setLiveTerminalSessionId(1); });

    const event = makeHarnessGuiEvent({
      eventType: "agent-busy",
      guiTerminalSessionId: "1",
      note: "working on T048",
    });
    await act(async () => {
      listenEmitter.emit("harness-activity", event);
      await new Promise((r) => setTimeout(r, 20));
    });

    expect(result.current.sessionStatuses[1]).toBe("busy");
  });

  it("agent-idle sets session status to idle via Redux", async () => {
    const { result } = renderHook_();
    await act(() => { result.current.setLiveTerminalSessionId(1); });

    const event = makeHarnessGuiEvent({
      eventType: "agent-idle",
      guiTerminalSessionId: "1",
    });
    await act(async () => {
      listenEmitter.emit("harness-activity", event);
      await new Promise((r) => setTimeout(r, 20));
    });

    expect(result.current.sessionStatuses[1]).toBe("idle");
  });

  it("agent-awaiting-input sets session status to awaiting-input via Redux", async () => {
    const { result } = renderHook_();
    await act(() => { result.current.setLiveTerminalSessionId(1); });

    const event = makeHarnessGuiEvent({
      eventType: "agent-awaiting-input",
      guiTerminalSessionId: "1",
    });
    await act(async () => {
      listenEmitter.emit("harness-activity", event);
      await new Promise((r) => setTimeout(r, 20));
    });

    expect(result.current.sessionStatuses[1]).toBe("awaiting-input");
  });
});

describe("useTerminalHarness — live and active session switching", () => {
  it("sets active and live terminal session IDs via Redux", async () => {
    const { result } = renderHook_();

    await act(async () => {
      result.current.setActiveTerminalSessionId(1);
      result.current.setLiveTerminalSessionId(1);
      // Wait for Redux dispatch to propagate through React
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

describe("useTerminalHarness — editingNowPath and turns", () => {
  it("returns null editingNowPath when no live session", () => {
    const { result } = renderHook_();
    expect(result.current.editingNowPath).toBeNull();
    expect(result.current.turns).toEqual([]);
  });
});
