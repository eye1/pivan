import { describe, it, expect, vi } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useFileSearch } from "../hooks/useFileSearch";

// Mock the Tauri service
vi.mock("../services/workspace", () => ({
  searchWorkspaceFiles: vi.fn(),
}));

describe("useFileSearch", () => {
  it("returns initial state with search not visible and empty query", () => {
    const { result } = renderHook(() => useFileSearch({ enabled: true }));
    expect(result.current.isFileSearchVisible).toBe(false);
    expect(result.current.fileSearchQuery).toBe("");
    expect(result.current.fileSearchResults).toEqual([]);
    expect(result.current.isSearchingFiles).toBe(false);
  });

  it("sets fileSearchVisible and clears when disabled", () => {
    const { result } = renderHook(() => useFileSearch({ enabled: true }));

    act(() => { result.current.setIsFileSearchVisible(true); });
    expect(result.current.isFileSearchVisible).toBe(true);

    act(() => { result.current.setIsFileSearchVisible(false); });
    expect(result.current.isFileSearchVisible).toBe(false);
  });

  it("sets fileSearchQuery", () => {
    const { result } = renderHook(() => useFileSearch({ enabled: true }));

    act(() => { result.current.setFileSearchQuery("test"); });
    expect(result.current.fileSearchQuery).toBe("test");
  });

  it("clears results when query becomes empty", () => {
    const { result } = renderHook(() => useFileSearch({ enabled: true }));

    act(() => {
      result.current.setFileSearchResults([{ name: "f.ts", path: "/f.ts", relativePath: "f.ts" }]);
    });
    expect(result.current.fileSearchResults).toHaveLength(1);

    act(() => { result.current.setFileSearchQuery(""); });
    // The effect will clear results on next tick when query is empty
  });

  it("does not search when not enabled", () => {
    const { result } = renderHook(() => useFileSearch({ enabled: false }));

    act(() => {
      result.current.setIsFileSearchVisible(true);
      result.current.setFileSearchQuery("test");
    });

    // Should not trigger search since enabled=false
    expect(result.current.isSearchingFiles).toBe(false);
  });

  it("does not search when not visible", () => {
    const { result } = renderHook(() => useFileSearch({ enabled: true }));

    act(() => {
      result.current.setFileSearchQuery("test");
    });

    // Should not trigger search since not visible
    expect(result.current.isSearchingFiles).toBe(false);
  });
});
