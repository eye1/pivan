import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import React from "react";
import { Provider } from "react-redux";
import { configureStore } from "@reduxjs/toolkit";
import { uiPrefsSlice } from "../store/slices/uiPrefsSlice";
import { useFileSearch } from "../hooks/useFileSearch";

const { mockSearchWorkspaceFiles } = vi.hoisted(() => ({
  mockSearchWorkspaceFiles: vi.fn(),
}));

vi.mock("../services/workspace", () => ({
  searchWorkspaceFiles: mockSearchWorkspaceFiles,
}));

function createTestStore() {
  return configureStore({ reducer: { uiPrefs: uiPrefsSlice.reducer } });
}

function renderHook_(enabled: boolean) {
  const store = createTestStore();
  const wrapper = ({ children }: { children: React.ReactNode }) =>
    React.createElement(Provider, { store, children });
  return { ...renderHook(() => useFileSearch({ enabled }), { wrapper }), store };
}

describe("useFileSearch", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns initial state", () => {
    const { result } = renderHook_(true);
    expect(result.current.isFileSearchVisible).toBe(false);
    expect(result.current.fileSearchQuery).toBe("");
    expect(result.current.fileSearchResults).toEqual([]);
    expect(result.current.isSearchingFiles).toBe(false);
  });

  it("sets fileSearchVisible", () => {
    const { result } = renderHook_(true);
    act(() => {
      result.current.setIsFileSearchVisible(true);
    });
    expect(result.current.isFileSearchVisible).toBe(true);
    act(() => {
      result.current.setIsFileSearchVisible(false);
    });
    expect(result.current.isFileSearchVisible).toBe(false);
  });

  it("sets fileSearchQuery", () => {
    const { result } = renderHook_(true);
    act(() => {
      result.current.setFileSearchQuery("test");
    });
    expect(result.current.fileSearchQuery).toBe("test");
  });

  it("does not search when not enabled", () => {
    const { result } = renderHook_(false);
    act(() => {
      result.current.setIsFileSearchVisible(true);
      result.current.setFileSearchQuery("test");
    });
    expect(result.current.isSearchingFiles).toBe(false);
  });

  it("does not search when not visible", () => {
    const { result } = renderHook_(true);
    act(() => {
      result.current.setFileSearchQuery("test");
    });
    expect(result.current.isSearchingFiles).toBe(false);
  });

  it("searches after debounce and returns results", async () => {
    const results = [{ name: "App.tsx", path: "/ws/src/App.tsx", relativePath: "src/App.tsx" }];
    mockSearchWorkspaceFiles.mockResolvedValueOnce(results);
    const { result } = renderHook_(true);

    act(() => {
      result.current.setIsFileSearchVisible(true);
      result.current.setFileSearchQuery("App");
    });

    act(() => vi.advanceTimersByTime(200));
    await act(() => Promise.resolve());

    expect(mockSearchWorkspaceFiles).toHaveBeenCalledWith("App", 120);
    expect(result.current.fileSearchResults).toEqual(results);
    expect(result.current.isSearchingFiles).toBe(false);
  });

  it("reports error on search failure", async () => {
    mockSearchWorkspaceFiles.mockRejectedValueOnce(new Error("timeout"));
    const { result, store } = renderHook_(true);

    act(() => {
      result.current.setIsFileSearchVisible(true);
      result.current.setFileSearchQuery("query");
    });

    act(() => vi.advanceTimersByTime(200));
    await act(() => Promise.resolve());

    expect(store.getState().uiPrefs.workspaceError).toEqual(expect.stringContaining("timeout"));
    expect(result.current.fileSearchResults).toEqual([]);
  });

  it("ignores stale results when query changes", async () => {
    let resolveFirst!: (value: any) => void;
    mockSearchWorkspaceFiles.mockReturnValueOnce(
      new Promise((r) => {
        resolveFirst = r;
      }),
    );

    const { result } = renderHook_(true);

    act(() => {
      result.current.setIsFileSearchVisible(true);
      result.current.setFileSearchQuery("first");
    });
    act(() => vi.advanceTimersByTime(200));

    // Change query before first resolves
    const secondResults = [{ name: "bar.ts", path: "/bar.ts", relativePath: "bar.ts" }];
    mockSearchWorkspaceFiles.mockResolvedValueOnce(secondResults);

    act(() => {
      result.current.setFileSearchQuery("second");
    });
    act(() => vi.advanceTimersByTime(200));
    await act(() => Promise.resolve());

    expect(result.current.fileSearchResults).toEqual(secondResults);

    // Resolve stale first — should be ignored
    resolveFirst!([{ name: "stale.ts", path: "/stale.ts", relativePath: "stale.ts" }]);
    await act(() => Promise.resolve());
    expect(result.current.fileSearchResults).toEqual(secondResults);
  });
});
