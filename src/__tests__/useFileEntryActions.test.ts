// @ts-nocheck
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { Provider } from "react-redux";
import { configureStore } from "@reduxjs/toolkit";
import React from "react";
import { useFileEntryActions } from "../hooks/useFileEntryActions";
import { tabsSlice } from "../store/slices/tabsSlice";
import { uiPrefsSlice } from "../store/slices/uiPrefsSlice";

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

const {
  mockCreateWorkspaceDirectory,
  mockCreateWorkspaceFile,
  mockDeleteWorkspaceEntry,
} = vi.hoisted(() => ({
  mockCreateWorkspaceDirectory: vi.fn(),
  mockCreateWorkspaceFile: vi.fn(),
  mockDeleteWorkspaceEntry: vi.fn(),
}));

vi.mock("../services/workspace", () => ({
  createWorkspaceDirectory: mockCreateWorkspaceDirectory,
  createWorkspaceFile: mockCreateWorkspaceFile,
  deleteWorkspaceEntry: mockDeleteWorkspaceEntry,
}));

vi.mock("../parsers", () => ({
  normalizeNewFileName: vi.fn((name: string, _ext: string) => name.endsWith(".md") || name.endsWith(".txt") ? name : `${name}.txt`),
}));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function createTestStore() {
  return configureStore({
    reducer: { tabs: tabsSlice.reducer, uiPrefs: uiPrefsSlice.reducer },
  });
}

function renderHook_(overrides: Partial<Parameters<typeof useFileEntryActions>[0]> = {}) {
  const store = createTestStore();
  const wrapper = ({ children }: { children: React.ReactNode }) =>
    React.createElement(Provider, { store }, children);
  const props: Parameters<typeof useFileEntryActions>[0] = {
    workspaceError: null,
    setWorkspaceError: vi.fn(),
    activeTabId: null,
    setActiveTabId: vi.fn(),
    selectedDiffPath: null,
    setSelectedDiffPath: vi.fn(),
    ensureDirectoryLoaded: vi.fn().mockResolvedValue(undefined),
    setExpandedPaths: vi.fn(),
    projectTreeRef: { current: null },
    openFile: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
  return { ...renderHook(() => useFileEntryActions(props), { wrapper }), props, store };
}

// ---------------------------------------------------------------------------
// useFileEntryActions
// ---------------------------------------------------------------------------

describe("useFileEntryActions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // -- initial state -------------------------------------------------------

  it("returns null createEntryRequest and deleteEntryRequest initially", () => {
    const { result } = renderHook_();
    expect(result.current.createEntryRequest).toBeNull();
    expect(result.current.deleteEntryRequest).toBeNull();
  });

  // -- create directory in tree --------------------------------------------

  it("createDirectoryInProjectTree opens create modal with directory kind", () => {
    const { result } = renderHook_();
    act(() => result.current.createDirectoryInProjectTree("/ws/src"));
    expect(result.current.createEntryRequest).toEqual({
      parentPath: "/ws/src",
      kind: "directory",
      value: "",
    });
  });

  // -- create file in tree --------------------------------------------------

  it("createFileInProjectTree opens create modal with md extension", () => {
    const { result } = renderHook_();
    act(() => result.current.createFileInProjectTree("/ws/src", "md"));
    expect(result.current.createEntryRequest).toEqual({
      parentPath: "/ws/src",
      kind: "md",
      value: "notes.md",
    });
  });

  it("createFileInProjectTree opens create modal with txt extension", () => {
    const { result } = renderHook_();
    act(() => result.current.createFileInProjectTree("/ws/src", "txt"));
    expect(result.current.createEntryRequest).toEqual({
      parentPath: "/ws/src",
      kind: "txt",
      value: "notes.txt",
    });
  });

  // -- submit create: directory success ------------------------------------

  it("submitCreateEntryRequest creates directory and refreshes tree", async () => {
    mockCreateWorkspaceDirectory.mockResolvedValueOnce("/ws/src/newdir");
    const ensureLoaded = vi.fn().mockResolvedValue(undefined);
    const setExpandedPaths = vi.fn((fn) => fn([]));
    const openFile = vi.fn().mockResolvedValue(undefined);

    const { result } = renderHook_({ ensureDirectoryLoaded: ensureLoaded, setExpandedPaths, openFile });
    act(() => result.current.createDirectoryInProjectTree("/ws/src"));
    // Set a non-empty name so validation passes
    act(() => {
      result.current.setCreateEntryRequest((prev) =>
        prev ? { ...prev, value: "newdir" } : prev);
    });

    await act(() => result.current.submitCreateEntryRequest());

    expect(mockCreateWorkspaceDirectory).toHaveBeenCalledWith("/ws/src", "newdir");
    expect(ensureLoaded).toHaveBeenCalledWith("/ws/src", true);
    expect(result.current.createEntryRequest).toBeNull(); // modal closed
  });

  // -- submit create: file success -----------------------------------------

  it("submitCreateEntryRequest creates file and opens it", async () => {
    mockCreateWorkspaceFile.mockResolvedValueOnce("/ws/src/newfile.md");
    const openFile = vi.fn().mockResolvedValue(undefined);

    const { result } = renderHook_({ openFile });
    act(() => result.current.createFileInProjectTree("/ws/src", "md"));

    // Give the file a proper name so validation passes
    act(() => {
      result.current.setCreateEntryRequest((prev) =>
        prev ? { ...prev, value: "newfile.md" } : prev);
    });

    await act(() => result.current.submitCreateEntryRequest());

    expect(mockCreateWorkspaceFile).toHaveBeenCalledWith("/ws/src", "newfile.md", "");
    expect(openFile).toHaveBeenCalledWith("/ws/src/newfile.md", "project");
  });

  // -- submit create: empty name error -------------------------------------

  it("submitCreateEntryRequest shows error for empty name", async () => {
    const setWorkspaceError = vi.fn();
    const { result } = renderHook_({ setWorkspaceError });
    act(() => result.current.createDirectoryInProjectTree("/ws/src"));

    await act(() => result.current.submitCreateEntryRequest());

    expect(mockCreateWorkspaceDirectory).not.toHaveBeenCalled();
    expect(setWorkspaceError).toHaveBeenCalledWith(expect.stringContaining("name"));
  });

  // -- submit create: service error ----------------------------------------

  it("submitCreateEntryRequest shows error on service failure", async () => {
    mockCreateWorkspaceDirectory.mockRejectedValueOnce(new Error("ENOSPC"));
    const setWorkspaceError = vi.fn();
    const { result } = renderHook_({ setWorkspaceError });
    act(() => result.current.createDirectoryInProjectTree("/ws/src"));
    // Provide a non-empty name so validation passes
    act(() => {
      result.current.setCreateEntryRequest((prev) =>
        prev ? { ...prev, value: "newdir" } : prev);
    });

    await act(() => result.current.submitCreateEntryRequest());

    expect(setWorkspaceError).toHaveBeenCalledWith(expect.stringContaining("ENOSPC"));
  });

  // -- submit delete: success ----------------------------------------------

  it("submitDeleteEntryRequest deletes entry and closes matching tabs", async () => {
    mockDeleteWorkspaceEntry.mockResolvedValueOnce(undefined);
    const setActiveTabId = vi.fn();
    const { result, store } = renderHook_({ setActiveTabId, activeTabId: "tab-deleted" });

    // Pre-populate store with tabs that will be closed
    store.dispatch({ type: "tabs/tabOpened", payload: { id: "tab-deleted", path: "/ws/src/deleted.md", kind: "project-file", content: "", savedContent: "", isReadOnly: false, isDirty: false, isMarkdown: false, isImage: false, imageUrl: null, language: "markdown", name: "deleted.md", isImage: false } });
    store.dispatch({ type: "tabs/tabOpened", payload: { id: "tab-other", path: "/ws/src/other.md", kind: "project-file", content: "", savedContent: "", isReadOnly: false, isDirty: false, isMarkdown: false, isImage: false, imageUrl: null, language: "markdown", name: "other.md", isImage: false } });

    act(() => {
      result.current.setDeleteEntryRequest({
        parentPath: "/ws/src",
        targetPath: "/ws/src/deleted.md",
        kind: "file",
      });
    });

    await act(() => result.current.submitDeleteEntryRequest());

    expect(mockDeleteWorkspaceEntry).toHaveBeenCalledWith("/ws/src/deleted.md");
    expect(result.current.deleteEntryRequest).toBeNull();
    // The deleted tab should be closed
    expect(store.getState().tabs.byId["tab-deleted"]).toBeUndefined();
    expect(store.getState().tabs.byId["tab-other"]).toBeDefined();
  });

  // -- submit delete: clears diff path --------------------------------------

  it("submitDeleteEntryRequest clears selectedDiffPath when matching", async () => {
    mockDeleteWorkspaceEntry.mockResolvedValueOnce(undefined);
    const setSelectedDiffPath = vi.fn();
    const { result } = renderHook_({ setSelectedDiffPath, selectedDiffPath: "/ws/src/gone.ts" });

    act(() => {
      result.current.setDeleteEntryRequest({
        parentPath: "/ws/src",
        targetPath: "/ws/src/gone.ts",
        kind: "file",
      });
    });

    await act(() => result.current.submitDeleteEntryRequest());

    expect(setSelectedDiffPath).toHaveBeenCalledWith(null);
  });

  // -- submit delete: service error ----------------------------------------

  it("submitDeleteEntryRequest shows error on service failure", async () => {
    mockDeleteWorkspaceEntry.mockRejectedValueOnce(new Error("EPERM"));
    const setWorkspaceError = vi.fn();
    const { result } = renderHook_({ setWorkspaceError });

    act(() => {
      result.current.setDeleteEntryRequest({
        parentPath: "/ws/src",
        targetPath: "/ws/src/locked.ts",
        kind: "file",
      });
    });

    await act(() => result.current.submitDeleteEntryRequest());

    expect(setWorkspaceError).toHaveBeenCalledWith(expect.stringContaining("EPERM"));
  });

  // -- setCreateEntryRequest: function updater -----------------------------

  it("setCreateEntryRequest supports function updater", () => {
    const { result } = renderHook_();
    act(() => {
      result.current.setCreateEntryRequest(() => ({
        parentPath: "/ws/src", kind: "md", value: "test.md",
      }));
    });
    expect(result.current.createEntryRequest).toEqual({
      parentPath: "/ws/src", kind: "md", value: "test.md",
    });
  });

  // -- setCreateEntryRequest: null clears -----------------------------------

  it("setCreateEntryRequest with null closes modal", () => {
    const { result } = renderHook_();
    act(() => result.current.createFileInProjectTree("/ws", "md"));
    expect(result.current.createEntryRequest).not.toBeNull();

    act(() => result.current.setCreateEntryRequest(null));
    expect(result.current.createEntryRequest).toBeNull();
  });

  // -- setDeleteEntryRequest: null closes -----------------------------------

  it("setDeleteEntryRequest with null closes modal", () => {
    const { result } = renderHook_();
    act(() => {
      result.current.setDeleteEntryRequest({
        parentPath: "/ws/src", targetPath: "/ws/src/x.ts", kind: "file",
      });
    });
    expect(result.current.deleteEntryRequest).not.toBeNull();

    act(() => result.current.setDeleteEntryRequest(null));
    expect(result.current.deleteEntryRequest).toBeNull();
  });
});
