import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useAutosave } from "../hooks/useAutosave";
import { makeProjectFileTab } from "./factories";
import type { OpenTab } from "../types";

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

const {
  mockWriteWorkspaceFile,
} = vi.hoisted(() => ({
  mockWriteWorkspaceFile: vi.fn(),
}));
vi.mock("../services/workspace", () => ({
  writeWorkspaceFile: mockWriteWorkspaceFile,
}));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function renderHook_(overrides: Partial<Parameters<typeof useAutosave>[0]> = {}) {
  const props: Parameters<typeof useAutosave>[0] = {
    openTabs: [],
    setOpenTabs: vi.fn(),
    activeTab: null,
    setWorkspaceError: vi.fn(),
    ...overrides,
  };
  return { ...renderHook((p) => useAutosave(p), { initialProps: props }), props };
}

// ---------------------------------------------------------------------------
// useAutosave
// ---------------------------------------------------------------------------

describe("useAutosave", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("saves dirty tab after debounce", () => {
    mockWriteWorkspaceFile.mockResolvedValueOnce(undefined);
    const setOpenTabs = vi.fn();
    const dirtyTab = makeProjectFileTab({
      id: "tab-1", path: "/ws/file.md", content: "new content",
      savedContent: "old content", isDirty: true,
    }) as OpenTab;

    renderHook_({ openTabs: [dirtyTab], setOpenTabs });

    // Fast-forward past debounce
    act(() => vi.advanceTimersByTime(400));

    expect(mockWriteWorkspaceFile).toHaveBeenCalledWith("/ws/file.md", "new content");
  });

  it("does not save clean tabs", () => {
    const cleanTab = makeProjectFileTab({
      id: "tab-1", content: "same", savedContent: "same", isDirty: false,
    }) as OpenTab;

    renderHook_({ openTabs: [cleanTab] });

    act(() => vi.advanceTimersByTime(400));
    expect(mockWriteWorkspaceFile).not.toHaveBeenCalled();
  });

  it("does not save read-only tabs", () => {
    const roTab = makeProjectFileTab({
      id: "tab-ro", isReadOnly: true, isDirty: true,
    }) as OpenTab;

    renderHook_({ openTabs: [roTab] });

    act(() => vi.advanceTimersByTime(400));
    expect(mockWriteWorkspaceFile).not.toHaveBeenCalled();
  });

  it("handleEditorChange updates tab content and marks dirty", () => {
    const setOpenTabs = vi.fn((fn) => {
      const result = fn([]);
      return result;
    });
    const tab = makeProjectFileTab({ id: "tab-1", content: "", savedContent: "", isDirty: false }) as OpenTab;

    const { result } = renderHook_({ openTabs: [], setOpenTabs, activeTab: tab });

    act(() => result.current.handleEditorChange("hello"));

    expect(setOpenTabs).toHaveBeenCalled();
  });

  it("handleEditorChange no-ops for read-only active tab", () => {
    const setOpenTabs = vi.fn();
    const tab = makeProjectFileTab({ isReadOnly: true }) as OpenTab;

    const { result } = renderHook_({ setOpenTabs, activeTab: tab });

    act(() => result.current.handleEditorChange("hello"));
    expect(setOpenTabs).not.toHaveBeenCalled();
  });

  it("saveTabContent writes file and updates savedContent", async () => {
    mockWriteWorkspaceFile.mockResolvedValueOnce(undefined);
    const setOpenTabs = vi.fn((fn) => fn([]));
    const setWorkspaceError = vi.fn();

    const { result } = renderHook_({ setOpenTabs, setWorkspaceError });

    await act(() => result.current.saveTabContent("tab-1", "/ws/file.md", "saved content"));
    expect(mockWriteWorkspaceFile).toHaveBeenCalledWith("/ws/file.md", "saved content");
    expect(setWorkspaceError).toHaveBeenCalledWith(null);
  });

  it("saveTabContent sets workspace error on failure", async () => {
    mockWriteWorkspaceFile.mockRejectedValueOnce(new Error("ENOSPC"));
    const setWorkspaceError = vi.fn();

    const { result } = renderHook_({ setWorkspaceError });

    await act(() => result.current.saveTabContent("tab-1", "/ws/file.md", "content"));
    expect(setWorkspaceError).toHaveBeenCalledWith(expect.stringContaining("ENOSPC"));
  });
});
