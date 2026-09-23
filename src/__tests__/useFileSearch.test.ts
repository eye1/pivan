import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act } from "@testing-library/react";
import { createTestStore } from "./factories/index";
import { renderHookWithProviders } from "./test-utils";
import { useFileSearch } from "../features/workspace/hooks/useFileSearch";

const { mockSearchWorkspaceFiles } = vi.hoisted(() => ({
  mockSearchWorkspaceFiles: vi.fn(),
}));

vi.mock("../services/workspace", () => ({
  searchWorkspaceFiles: mockSearchWorkspaceFiles,
}));

function renderHook_(enabled: boolean) {
  const store = createTestStore();
  return renderHookWithProviders(() => useFileSearch({ enabled }), { store });
}

function deferredSearchResult() {
  let resolve!: (value: any) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise((resolve_, reject_) => {
    resolve = resolve_;
    reject = reject_;
  });
  return { promise, resolve, reject };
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
    const first = deferredSearchResult();
    mockSearchWorkspaceFiles.mockReturnValueOnce(first.promise);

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
    first.resolve([{ name: "stale.ts", path: "/stale.ts", relativePath: "stale.ts" }]);
    await act(() => Promise.resolve());
    expect(result.current.fileSearchResults).toEqual(secondResults);
  });

  it("ignores stale errors when query changes", async () => {
    const first = deferredSearchResult();
    mockSearchWorkspaceFiles.mockReturnValueOnce(first.promise);

    const secondResults = [{ name: "next.ts", path: "/next.ts", relativePath: "next.ts" }];
    mockSearchWorkspaceFiles.mockResolvedValueOnce(secondResults);
    const { result, store } = renderHook_(true);

    act(() => {
      result.current.setIsFileSearchVisible(true);
      result.current.setFileSearchQuery("first");
    });
    act(() => vi.advanceTimersByTime(200));

    act(() => {
      result.current.setFileSearchQuery("second");
    });
    act(() => vi.advanceTimersByTime(200));
    await act(() => Promise.resolve());

    first.reject(new Error("stale timeout"));
    await act(() => Promise.resolve());

    expect(result.current.fileSearchResults).toEqual(secondResults);
    expect(store.getState().uiPrefs.workspaceError).toBeNull();
  });

  it("does not let a pending result repopulate after the query is cleared", async () => {
    const pending = deferredSearchResult();
    mockSearchWorkspaceFiles.mockReturnValueOnce(pending.promise);
    const { result } = renderHook_(true);

    act(() => {
      result.current.setIsFileSearchVisible(true);
      result.current.setFileSearchQuery("query");
    });
    act(() => vi.advanceTimersByTime(200));
    expect(result.current.isSearchingFiles).toBe(true);

    act(() => {
      result.current.setFileSearchQuery("");
    });
    expect(result.current.fileSearchResults).toEqual([]);
    expect(result.current.isSearchingFiles).toBe(false);

    pending.resolve([{ name: "stale.ts", path: "/stale.ts", relativePath: "stale.ts" }]);
    await act(() => Promise.resolve());
    expect(result.current.fileSearchResults).toEqual([]);
  });

  it("does not let pending results or errors update state after search is hidden", async () => {
    const pending = deferredSearchResult();
    mockSearchWorkspaceFiles.mockReturnValueOnce(pending.promise);
    const { result, store } = renderHook_(true);

    act(() => {
      result.current.setIsFileSearchVisible(true);
      result.current.setFileSearchQuery("query");
    });
    act(() => vi.advanceTimersByTime(200));

    act(() => {
      result.current.setIsFileSearchVisible(false);
    });

    pending.reject(new Error("hidden stale timeout"));
    await act(() => Promise.resolve());

    expect(result.current.fileSearchResults).toEqual([]);
    expect(result.current.isSearchingFiles).toBe(false);
    expect(store.getState().uiPrefs.workspaceError).toBeNull();
  });

  it("does not let pending results update state after search is disabled", async () => {
    const pending = deferredSearchResult();
    mockSearchWorkspaceFiles.mockReturnValueOnce(pending.promise);
    const store = createTestStore();
    const { result, rerender } = renderHookWithProviders(
      ({ enabled }) => useFileSearch({ enabled }),
      { initialProps: { enabled: true }, store },
    );

    act(() => {
      result.current.setIsFileSearchVisible(true);
      result.current.setFileSearchQuery("query");
    });
    act(() => vi.advanceTimersByTime(200));

    rerender({ enabled: false });
    await act(() => Promise.resolve());

    pending.resolve([{ name: "stale.ts", path: "/stale.ts", relativePath: "stale.ts" }]);
    await act(() => Promise.resolve());

    expect(result.current.fileSearchResults).toEqual([]);
    expect(result.current.isSearchingFiles).toBe(false);
  });
});
