import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import React from "react";
import { Provider } from "react-redux";
import { configureStore } from "@reduxjs/toolkit";
import { gitSlice } from "../store/slices/gitSlice";
import { uiPrefsSlice } from "../store/slices/uiPrefsSlice";
import { useGitDiff } from "../hooks/useGitDiff";
import type { OpenTab } from "../types";

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

const mockListGitChanges = vi.fn();
const mockReadGitHeadFile = vi.fn();
const mockReadWorkspaceFile = vi.fn();

vi.mock("../services/git", () => ({
  listGitChanges: (...args: unknown[]) => mockListGitChanges(...args),
  readGitHeadFile: (...args: unknown[]) => mockReadGitHeadFile(...args),
}));

vi.mock("../services/workspace", () => ({
  readWorkspaceFile: (...args: unknown[]) => mockReadWorkspaceFile(...args),
}));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function createTestStore() {
  return configureStore({ reducer: { git: gitSlice.reducer, uiPrefs: uiPrefsSlice.reducer } });
}

function renderUseGitDiff(openTabs: OpenTab[] = []) {
  const store = createTestStore();
  const wrapper = ({ children }: { children: React.ReactNode }) =>
    React.createElement(Provider, { store, children });
  const renderResult = renderHook(() => useGitDiff({ openTabs }), { wrapper });
  return { ...renderResult, store };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

beforeEach(() => {
  vi.clearAllMocks();
});

describe("useGitDiff — initial state", () => {
  it("returns null gitStatus, null diff state, false loading flags", () => {
    const { result } = renderUseGitDiff();
    expect(result.current.gitStatus).toBeNull();
    expect(result.current.selectedDiffPath).toBeNull();
    expect(result.current.diffOriginalContent).toBeNull();
    expect(result.current.diffModifiedContent).toBeNull();
    expect(result.current.isLoadingGitStatus).toBe(false);
    expect(result.current.isLoadingDiff).toBe(false);
    expect(result.current.diffNotice).toBeNull();
  });
});

describe("useGitDiff — loadGitStatus", () => {
  it("loads git status and selects first changed file", async () => {
    mockListGitChanges.mockResolvedValueOnce({
      repoRoot: "/repos/my-repo",
      branch: "main",
      files: [
        { path: "/repos/my-repo/a.ts", repoRelativePath: "a.ts", status: "M" as const },
        { path: "/repos/my-repo/b.ts", repoRelativePath: "b.ts", status: "A" as const },
      ],
    });

    const { result, store } = renderUseGitDiff();

    await act(async () => {
      await result.current.loadGitStatus("/repos/my-repo");
    });

    expect(mockListGitChanges).toHaveBeenCalledWith("/repos/my-repo");
    expect(result.current.gitStatus).not.toBeNull();
    expect(result.current.gitStatus!.files).toHaveLength(2);
    expect(result.current.selectedDiffPath).toBe("/repos/my-repo/a.ts");
    expect(result.current.isLoadingGitStatus).toBe(false);
    expect(store.getState().uiPrefs.workspaceError).toBeNull();
  });

  it("sets selectedDiffPath to null when status has no files", async () => {
    mockListGitChanges.mockResolvedValueOnce(null);

    const { result } = renderUseGitDiff();

    await act(async () => {
      await result.current.loadGitStatus("/repos/my-repo");
    });

    expect(result.current.gitStatus).toBeNull();
    expect(result.current.selectedDiffPath).toBeNull();
  });

  it("keeps current selectedDiffPath if it exists in new status", async () => {
    mockListGitChanges.mockResolvedValueOnce({
      repoRoot: "/repos/my-repo",
      branch: "main",
      files: [
        { path: "/repos/my-repo/a.ts", repoRelativePath: "a.ts", status: "M" as const },
        { path: "/repos/my-repo/b.ts", repoRelativePath: "b.ts", status: "A" as const },
      ],
    });

    const { result } = renderUseGitDiff();

    // First load
    await act(async () => {
      await result.current.loadGitStatus("/repos/my-repo");
    });
    expect(result.current.selectedDiffPath).toBe("/repos/my-repo/a.ts");

    // Select b.ts
    await act(() => {
      result.current.setSelectedDiffPath("/repos/my-repo/b.ts");
    });

    // Reload with same files — b.ts should be kept
    mockListGitChanges.mockResolvedValueOnce({
      repoRoot: "/repos/my-repo",
      branch: "main",
      files: [
        { path: "/repos/my-repo/a.ts", repoRelativePath: "a.ts", status: "M" as const },
        { path: "/repos/my-repo/b.ts", repoRelativePath: "b.ts", status: "A" as const },
      ],
    });

    await act(async () => {
      await result.current.loadGitStatus("/repos/my-repo");
    });

    expect(result.current.selectedDiffPath).toBe("/repos/my-repo/b.ts");
  });

  it("resets selectedDiffPath if current selection removed from status", async () => {
    mockListGitChanges.mockResolvedValueOnce({
      repoRoot: "/repos/my-repo",
      branch: "main",
      files: [{ path: "/repos/my-repo/a.ts", repoRelativePath: "a.ts", status: "M" as const }],
    });

    const { result } = renderUseGitDiff();

    await act(async () => {
      await result.current.loadGitStatus("/repos/my-repo");
    });
    expect(result.current.selectedDiffPath).toBe("/repos/my-repo/a.ts");

    // Reload where a.ts is no longer in the list
    mockListGitChanges.mockResolvedValueOnce({
      repoRoot: "/repos/my-repo",
      branch: "main",
      files: [{ path: "/repos/my-repo/b.ts", repoRelativePath: "b.ts", status: "M" as const }],
    });

    await act(async () => {
      await result.current.loadGitStatus("/repos/my-repo");
    });

    expect(result.current.selectedDiffPath).toBe("/repos/my-repo/b.ts");
  });

  it("handles git status error gracefully", async () => {
    mockListGitChanges.mockRejectedValueOnce(new Error("not a git repo"));

    const { result, store } = renderUseGitDiff();

    await act(async () => {
      await result.current.loadGitStatus("/not-a-repo");
    });

    expect(store.getState().uiPrefs.workspaceError).toEqual(
      expect.stringContaining("not a git repo"),
    );
    // State should not be updated on error
    expect(result.current.gitStatus).toBeNull();
  });
});

describe("useGitDiff — loadDiff", () => {
  it("loads original + modified content for a clean file", async () => {
    mockReadGitHeadFile.mockResolvedValueOnce("original content");
    mockReadWorkspaceFile.mockResolvedValueOnce("modified content");

    const { result, store } = renderUseGitDiff();

    await act(async () => {
      await result.current.loadDiff("/f.ts");
    });

    expect(result.current.diffOriginalContent).toBe("original content");
    expect(result.current.diffModifiedContent).toBe("modified content");
    expect(result.current.isLoadingDiff).toBe(false);
    expect(result.current.diffNotice).toBeNull();
    expect(store.getState().uiPrefs.workspaceError).toBeNull();
  });

  it("shows notice for unsaved editor changes when open tab is dirty", async () => {
    mockReadGitHeadFile.mockResolvedValueOnce("head content");
    mockReadWorkspaceFile.mockResolvedValueOnce("working content");

    const dirtyProjectTab: OpenTab = {
      id: "project-file:/f.ts",
      path: "/f.ts",
      name: "f.ts",
      content: "editor dirty content",
      savedContent: "saved before edit",
      isDirty: true,
      language: "typescript",
      isMarkdown: false,
      isImage: false,
      imageUrl: null,
      isReadOnly: false,
      kind: "project-file" as const,
    };

    const { result } = renderUseGitDiff([dirtyProjectTab]);

    await act(async () => {
      await result.current.loadDiff("/f.ts");
    });

    expect(result.current.diffNotice).toContain("Unsaved editor changes");
  });

  it("shows notice for new file when HEAD version is null", async () => {
    mockReadGitHeadFile.mockResolvedValueOnce(null);
    mockReadWorkspaceFile.mockResolvedValueOnce("new file content");

    const { result } = renderUseGitDiff();

    await act(async () => {
      await result.current.loadDiff("/new.ts");
    });

    expect(result.current.diffOriginalContent).toBe("");
    expect(result.current.diffNotice).toContain("New file");
  });

  it("falls back to saved content when working file read fails", async () => {
    mockReadGitHeadFile.mockResolvedValueOnce("head content");
    mockReadWorkspaceFile.mockRejectedValueOnce(new Error("file not found"));

    const projectTab: OpenTab = {
      id: "project-file:/f.ts",
      path: "/f.ts",
      name: "f.ts",
      content: "tab content",
      savedContent: "tab saved content",
      isDirty: false,
      language: "typescript",
      isMarkdown: false,
      isImage: false,
      imageUrl: null,
      isReadOnly: false,
      kind: "project-file" as const,
    };

    const { result } = renderUseGitDiff([projectTab]);

    await act(async () => {
      await result.current.loadDiff("/f.ts");
    });

    expect(result.current.diffModifiedContent).toBe("tab saved content");
    expect(result.current.diffNotice).toContain("File missing in working tree");
  });

  it("handles both reads failing gracefully via allSettled", async () => {
    mockReadGitHeadFile.mockRejectedValueOnce(new Error("git error"));
    mockReadWorkspaceFile.mockRejectedValueOnce(new Error("io error"));

    const { result } = renderUseGitDiff();

    await act(async () => {
      await result.current.loadDiff("/broken.ts");
    });

    // Promise.allSettled never throws — both sides fall back to defaults
    expect(result.current.diffOriginalContent).toBe("");
    // workingResult rejected with no openTab fallback → uses empty string
    expect(result.current.diffModifiedContent).toBe("");
    // Notice: "File missing in working tree" from rejected workingResult
    expect(result.current.diffNotice).toContain("File missing in working tree");
    expect(result.current.isLoadingDiff).toBe(false);
  });
});

describe("useGitDiff — setSelectedDiffPath", () => {
  it("manually sets selected diff path", () => {
    const { result } = renderUseGitDiff();

    act(() => {
      result.current.setSelectedDiffPath("/some/path.ts");
    });

    expect(result.current.selectedDiffPath).toBe("/some/path.ts");
  });

  it("sets selectedDiffPath to null", () => {
    const { result } = renderUseGitDiff();

    act(() => {
      result.current.setSelectedDiffPath("/some/path.ts");
    });
    act(() => {
      result.current.setSelectedDiffPath(null);
    });

    expect(result.current.selectedDiffPath).toBeNull();
  });
});

describe("useGitDiff — setDiffNotice", () => {
  it("sets and clears diff notice manually", () => {
    const { result } = renderUseGitDiff();

    act(() => {
      result.current.setDiffNotice("manual notice");
    });
    expect(result.current.diffNotice).toBe("manual notice");

    act(() => {
      result.current.setDiffNotice(null);
    });
    expect(result.current.diffNotice).toBeNull();
  });
});
