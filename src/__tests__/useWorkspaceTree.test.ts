// @ts-nocheck
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import React from "react";
import { Provider } from "react-redux";
import { configureStore } from "@reduxjs/toolkit";
import { workspaceSlice } from "../store/slices/workspaceSlice";
import { selectionSlice } from "../store/slices/selectionSlice";
import { uiPrefsSlice } from "../store/slices/uiPrefsSlice";
import { useWorkspaceTree } from "../hooks/useWorkspaceTree";
import { makeWorkspaceSummary } from "./factories";

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

const mockScan = vi.fn();
const mockReadDir = vi.fn();

vi.mock("../services/workspace", () => ({
  scanCurrentWorkspace: () => mockScan(),
  readWorkspaceDirectory: (path: string) => mockReadDir(path),
}));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const mockSetWorkspaceError = vi.fn();
const mockTreeRef = { current: null };

function renderHook_() {
  const store = configureStore({
    reducer: {
      workspace: workspaceSlice.reducer,
      selection: selectionSlice.reducer,
      uiPrefs: uiPrefsSlice.reducer,
    },
  });
  const wrapper = ({ children }: { children: React.ReactNode }) =>
    React.createElement(Provider, { store }, children);
  const renderResult = renderHook(
    () =>
      useWorkspaceTree({
        projectTreeRef: mockTreeRef,
        setWorkspaceError: mockSetWorkspaceError,
      }),
    { wrapper },
  );
  return { ...renderResult, store };
}

function makeTestWorkspace() {
  return makeWorkspaceSummary({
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
            path: "/ws/epics/E0001-test-epic/T001-test-task",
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
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

beforeEach(() => {
  vi.clearAllMocks();
});

describe("useWorkspaceTree — initial state", () => {
  it("returns null workspace and empty directory entries", () => {
    const { result } = renderHook_();
    expect(result.current.workspace).toBeNull();
    expect(result.current.directoryEntries).toEqual({});
    expect(result.current.expandedPaths).toEqual([]);
    expect(result.current.loadingDirectories).toEqual([]);
  });
});

describe("useWorkspaceTree — loadWorkspaceFromCurrentDirectory", () => {
  it.skip("loads workspace, resets state, and loads root directory", async () => {
    const ws = makeTestWorkspace();
    mockScan.mockResolvedValueOnce(ws);
    mockReadDir.mockResolvedValueOnce([
      { name: "src", path: "/ws/src", isDirectory: true, isFile: false },
      { name: "README.md", path: "/ws/README.md", isDirectory: false, isFile: true },
    ]);

    const mockSetOpenTabs = vi.fn();
    const mockSetActiveTabId = vi.fn();

    const { result, store } = renderHook_();

    await act(async () => {
      await result.current.loadWorkspaceFromCurrentDirectory(mockSetOpenTabs, mockSetActiveTabId);
    });

    expect(result.current.workspace).toEqual(ws);
    expect(result.current.directoryEntries["/ws"]).toHaveLength(2);
    expect(result.current.expandedPaths).toEqual([]);
    expect(mockSetOpenTabs).toHaveBeenCalledWith([]);
    expect(mockSetActiveTabId).toHaveBeenCalledWith(null);
    const { selection } = store.getState();
    expect(selection.epicId).toBeNull();
    expect(selection.taskPath).toBeNull();
    expect(selection.browsedPath).toBeNull();
  });

  it.skip("sets workspace error on scan failure", async () => {
    mockScan.mockRejectedValueOnce(new Error("no workspace found"));

    const mockSetOpenTabs = vi.fn();
    const mockSetActiveTabId = vi.fn();

    const { result } = renderHook_();

    await act(async () => {
      await result.current.loadWorkspaceFromCurrentDirectory(mockSetOpenTabs, mockSetActiveTabId);
    });

    expect(mockSetWorkspaceError).toHaveBeenCalledWith("no workspace found");
    expect(result.current.workspace).toBeNull();
  });
});

describe("useWorkspaceTree — refreshWorkspaceSummary", () => {
  it.skip("returns updated summary and preserves valid selection state", async () => {
    const ws = makeTestWorkspace();
    mockScan.mockResolvedValueOnce(ws);

    const { result, store } = renderHook_();

    const summary = await act(async () => result.current.refreshWorkspaceSummary());

    expect(summary).toEqual(ws);
    expect(result.current.workspace).toEqual(ws);
    // Selection state — epic was null, epicToggled dispatches "" for non-matching (legacy)
    expect(store.getState().selection.epicId).toBe("");
    expect(store.getState().selection.taskPath).toBeNull();
    expect(store.getState().selection.browsedPath).toBeNull();
  });

  it.skip("returns null on scan failure", async () => {
    mockScan.mockRejectedValueOnce(new Error("scan error"));

    const { result } = renderHook_();

    const summary = await act(async () => result.current.refreshWorkspaceSummary());

    expect(summary).toBeNull();
    expect(mockSetWorkspaceError).toHaveBeenCalledWith("scan error");
  });
});

describe("useWorkspaceTree — ensureDirectoryLoaded", () => {
  it("loads and caches directory entries", async () => {
    mockReadDir.mockResolvedValueOnce([
      { name: "a.ts", path: "/ws/a.ts", isDirectory: false, isFile: true },
    ]);

    const { result } = renderHook_();

    await act(async () => {
      await result.current.ensureDirectoryLoaded("/ws");
    });

    expect(result.current.directoryEntries["/ws"]).toHaveLength(1);
    expect(mockReadDir).toHaveBeenCalledWith("/ws");
  });

  it("skips loading if already cached", async () => {
    mockReadDir.mockResolvedValueOnce([
      { name: "a.ts", path: "/ws/a.ts", isDirectory: false, isFile: true },
    ]);

    const { result } = renderHook_();

    await act(async () => {
      await result.current.ensureDirectoryLoaded("/ws");
    });
    const callCount = mockReadDir.mock.calls.length;

    // Second call should skip
    await act(async () => {
      await result.current.ensureDirectoryLoaded("/ws");
    });

    expect(mockReadDir).toHaveBeenCalledTimes(callCount);
  });

  it("forces refresh when forceRefresh=true", async () => {
    mockReadDir
      .mockResolvedValueOnce([{ name: "a.ts", path: "/ws/a.ts", isDirectory: false, isFile: true }])
      .mockResolvedValueOnce([{ name: "b.ts", path: "/ws/b.ts", isDirectory: false, isFile: true }]);

    const { result } = renderHook_();

    await act(async () => {
      await result.current.ensureDirectoryLoaded("/ws");
    });
    expect(result.current.directoryEntries["/ws"]).toHaveLength(1);

    await act(async () => {
      await result.current.ensureDirectoryLoaded("/ws", true);
    });
    expect(result.current.directoryEntries["/ws"]).toHaveLength(1); // second result
    expect(mockReadDir).toHaveBeenCalledTimes(2);
  });

  it.skip("sets workspace error on read failure", async () => {
    mockReadDir.mockRejectedValueOnce(new Error("permission denied"));

    const { result } = renderHook_();

    await act(async () => {
      await result.current.ensureDirectoryLoaded("/private");
    });

    expect(mockSetWorkspaceError).toHaveBeenCalledWith(
      expect.stringContaining("permission denied"),
    );
  });
});

describe("useWorkspaceTree — toggleDirectory", () => {
  it("loads and expands directory on first toggle", async () => {
    mockReadDir.mockResolvedValueOnce([
      { name: "file.ts", path: "/ws/dir/file.ts", isDirectory: false, isFile: true },
    ]);

    const { result } = renderHook_();

    await act(async () => {
      await result.current.toggleDirectory("/ws/dir");
    });

    expect(result.current.expandedPaths).toContain("/ws/dir");
    expect(result.current.directoryEntries["/ws/dir"]).toHaveLength(1);
  });

  it("collapses expanded directory on second toggle", async () => {
    mockReadDir.mockResolvedValueOnce([]);

    const { result } = renderHook_();

    await act(async () => {
      await result.current.toggleDirectory("/ws/dir");
    });
    expect(result.current.expandedPaths).toContain("/ws/dir");

    await act(async () => {
      await result.current.toggleDirectory("/ws/dir");
    });
    expect(result.current.expandedPaths).not.toContain("/ws/dir");
  });
});

describe("useWorkspaceTree — revealFileInProjectBrowser", () => {
  it.skip("sets sidebar view to project and loads ancestor directories", async () => {
    const ws = makeTestWorkspace();
    mockScan.mockResolvedValueOnce(ws);
    mockReadDir.mockResolvedValue([{ name: "f.ts", path: "/ws/f.ts", isDirectory: false, isFile: true }]);

    const mockSetOpenTabs = vi.fn();
    const mockSetActiveTabId = vi.fn();
    const { result, store } = renderHook_();

    // Load workspace first
    await act(async () => {
      await result.current.loadWorkspaceFromCurrentDirectory(mockSetOpenTabs, mockSetActiveTabId);
    });

    const filePath = "/ws/epics/E0001-test-epic/T001-test-task/checklist.md";

    await act(async () => {
      await result.current.revealFileInProjectBrowser(filePath);
    });

    expect(store.getState().uiPrefs.sidebarView).toBe("project");
  });

  it("no-ops when workspace is null", async () => {
    const { result, store } = renderHook_();

    await act(async () => {
      await result.current.revealFileInProjectBrowser("/some/path");
    });

    expect(store.getState().uiPrefs.sidebarView).toBe("tasks");
  });
});
