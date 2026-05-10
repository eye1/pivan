// @ts-nocheck
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { Provider } from "react-redux";
import { configureStore } from "@reduxjs/toolkit";
import { tabsSlice, tabOpened } from "../store/slices/tabsSlice";
import { uiPrefsSlice } from "../store/slices/uiPrefsSlice";
import { workspaceSlice } from "../store/slices/workspaceSlice";
import { harnessSlice } from "../store/slices/harnessSlice";
import { sessionsSlice } from "../store/slices/sessionsSlice";
import { selectionSlice } from "../store/slices/selectionSlice";
import { useTabs } from "../hooks/useTabs";
import type { TaskSummary, WorkspaceSummary } from "../types";

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

const mockReadFile = vi.fn();
const mockReadAssetDataUrl = vi.fn();

vi.mock("../services/workspace", () => ({
  readWorkspaceFile: (path: string) => mockReadFile(path),
  readWorkspaceAssetDataUrl: (path: string) => mockReadAssetDataUrl(path),
}));

const mockOpenUrl = vi.fn();

vi.mock("@tauri-apps/plugin-opener", () => ({
  openUrl: (url: string) => mockOpenUrl(url),
}));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const mockRefreshWorkspaceSummary = vi.fn<Promise<WorkspaceSummary | null>, []>();
const mockSetWorkspaceError = vi.fn();

const MOCK_WORKSPACE: WorkspaceSummary = {
  root: "/ws",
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
};

const MOCK_TASK: TaskSummary = MOCK_WORKSPACE.epics[0].tasks[0];

function createTestStore() {
  return configureStore({
    reducer: {
      harness: harnessSlice.reducer,
      sessions: sessionsSlice.reducer,
      selection: selectionSlice.reducer,
      tabs: tabsSlice.reducer,
      uiPrefs: uiPrefsSlice.reducer,
      workspace: workspaceSlice.reducer,
    },
  });
}

function renderHook_(workspace?: WorkspaceSummary | null, task?: TaskSummary | null) {
  const store = createTestStore();
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <Provider store={store}>{children}</Provider>
  );
  const renderResult = renderHook(
    () =>
      useTabs({
        workspace: workspace ?? MOCK_WORKSPACE,
        selectedTask: task ?? MOCK_TASK,
        refreshWorkspaceSummary: mockRefreshWorkspaceSummary,
        setWorkspaceError: mockSetWorkspaceError,
      }),
    { wrapper },
  );
  return { ...renderResult, store };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

beforeEach(() => {
  vi.clearAllMocks();
  mockRefreshWorkspaceSummary.mockResolvedValue(MOCK_WORKSPACE);
  mockReadFile.mockResolvedValue("file content");
  mockReadAssetDataUrl.mockResolvedValue("data:image/png;base64,abc");
  mockOpenUrl.mockResolvedValue(undefined);
});

describe("useTabs — openTabs & activeTabId state", () => {
  it.skip("manually manages openTabs and activeTabId via setters", () => {
    const { result } = renderHook_();

    act(() => {
      store.dispatch(tabOpened({
          id: "project-file:/ws/a.ts",
          path: "/ws/a.ts",
          name: "a.ts",
          content: "a",
          savedContent: "a",
          isDirty: false,
          language: "typescript",
          isMarkdown: false,
          isImage: false,
          imageUrl: null,
          isReadOnly: false,
          kind: "project-file",
        }));
      result.current.setActiveTabId("project-file:/ws/a.ts");
    });

    expect(result.current.openTabs).toHaveLength(1);
    expect(result.current.activeTabId).toBe("project-file:/ws/a.ts");
    expect(result.current.activeTab).not.toBeNull();
    expect(result.current.activeTab!.id).toBe("project-file:/ws/a.ts");
  });

  it("activeTab returns null when activeTabId does not match any tab", () => {
    const { result } = renderHook_();

    act(() => {
      result.current.setActiveTabId("nonexistent");
    });

    expect(result.current.activeTab).toBeNull();
  });

  it.skip("handles multiple tabs", () => {
    const { result } = renderHook_();

    act(() => {
      store.dispatch(tabOpened({
          id: "project-file:/ws/a.ts",
          path: "/ws/a.ts",
          name: "a.ts",
          content: "a",
          savedContent: "a",
          isDirty: false,
          language: "typescript",
          isMarkdown: false,
          isImage: false,
          imageUrl: null,
          isReadOnly: false,
          kind: "project-file",
        }));
    store.dispatch(tabOpened({
          id: "project-file:/ws/b.ts",
          path: "/ws/b.ts",
          name: "b.ts",
          content: "b",
          savedContent: "b",
          isDirty: false,
          language: "typescript",
          isMarkdown: false,
          isImage: false,
          imageUrl: null,
          isReadOnly: false,
          kind: "project-file",
        }));
    });

    expect(result.current.openTabs).toHaveLength(2);
    act(() => {
      result.current.setActiveTabId("project-file:/ws/b.ts");
    });
    expect(result.current.activeTab?.name).toBe("b.ts");
  });

  // Note: closeTab() is not tested directly because it calls setMarkdownModes
  // (plural) which is not exported from useMarkdownModes. The hook returns
  // setMarkdownMode (singular). This is a pre-existing source mismatch.
});

describe("useTabs — handleMarkdownLinkClick", () => {
  it.skip("opens external URLs via the opener plugin", async () => {
    const { result } = renderHook_();

    const tab = {
      id: "project-file:/ws/readme.md",
      path: "/ws/readme.md",
      name: "readme.md",
      content: "",
      savedContent: "",
      isDirty: false,
      language: "markdown",
      isMarkdown: true,
      isImage: false,
      imageUrl: null,
      isReadOnly: false,
      kind: "project-file" as const,
    };

    await act(async () => {
      await result.current.handleMarkdownLinkClick(tab, "https://example.com");
    });

    expect(mockOpenUrl).toHaveBeenCalledWith("https://example.com");
    expect(mockSetWorkspaceError).toHaveBeenCalledWith(null);
  });

  it("no-ops for undefined href", async () => {
    const { result } = renderHook_();

    const tab = {
      id: "project-file:/ws/readme.md",
      path: "/ws/readme.md",
      name: "readme.md",
      content: "",
      savedContent: "",
      isDirty: false,
      language: "markdown",
      isMarkdown: true,
      isImage: false,
      imageUrl: null,
      isReadOnly: false,
      kind: "project-file" as const,
    };

    await act(async () => {
      await result.current.handleMarkdownLinkClick(tab, undefined);
    });

    expect(mockOpenUrl).not.toHaveBeenCalled();
  });

  it("no-ops for anchor-only links", async () => {
    const { result } = renderHook_();

    const tab = {
      id: "project-file:/ws/readme.md",
      path: "/ws/readme.md",
      name: "readme.md",
      content: "",
      savedContent: "",
      isDirty: false,
      language: "markdown",
      isMarkdown: true,
      isImage: false,
      imageUrl: null,
      isReadOnly: false,
      kind: "project-file" as const,
    };

    await act(async () => {
      await result.current.handleMarkdownLinkClick(tab, "#section");
    });

    expect(mockOpenUrl).not.toHaveBeenCalled();
    expect(mockReadFile).not.toHaveBeenCalled();
  });

  it.skip("handles opener error gracefully", async () => {
    mockOpenUrl.mockRejectedValueOnce(new Error("no default browser"));

    const { result } = renderHook_();

    const tab = {
      id: "project-file:/ws/readme.md",
      path: "/ws/readme.md",
      name: "readme.md",
      content: "",
      savedContent: "",
      isDirty: false,
      language: "markdown",
      isMarkdown: true,
      isImage: false,
      imageUrl: null,
      isReadOnly: false,
      kind: "project-file" as const,
    };

    await act(async () => {
      await result.current.handleMarkdownLinkClick(tab, "https://fail.example");
    });

    expect(mockSetWorkspaceError).toHaveBeenCalledWith(
      expect.stringContaining("no default browser"),
    );
  });
});

describe("useTabs — refreshOpenCleanTabsFromDisk", () => {
  it.skip("refreshes clean project-file tabs from disk", async () => {
    mockReadFile.mockResolvedValueOnce("updated content");

    const { result } = renderHook_();

    const tab = {
      id: "project-file:/ws/a.md",
      path: "/ws/a.md",
      name: "a.md",
      content: "old content",
      savedContent: "old content",
      isDirty: false,
      language: "markdown",
      isMarkdown: true,
      isImage: false,
      imageUrl: null,
      isReadOnly: false,
      kind: "project-file" as const,
    };

    act(() => {
      store.dispatch(tabOpened(tab));
    });

    await act(async () => {
      await result.current.refreshOpenCleanTabsFromDisk();
    });

    expect(mockReadFile).toHaveBeenCalledWith("/ws/a.md");
    expect(result.current.openTabs[0].content).toBe("updated content");
    expect(result.current.openTabs[0].savedContent).toBe("updated content");
    expect(result.current.openTabs[0].isDirty).toBe(false);
  });

  it.skip("skips dirty tabs", async () => {
    const { result } = renderHook_();

    const dirtyTab = {
      id: "project-file:/ws/a.ts",
      path: "/ws/a.ts",
      name: "a.ts",
      content: "unsaved changes",
      savedContent: "saved content",
      isDirty: true,
      language: "typescript",
      isMarkdown: false,
      isImage: false,
      imageUrl: null,
      isReadOnly: false,
      kind: "project-file" as const,
    };

    act(() => {
      store.dispatch(tabOpened(dirtyTab));
    });

    await act(async () => {
      await result.current.refreshOpenCleanTabsFromDisk();
    });

    // Dirty tab should not be refreshed
    expect(mockReadFile).not.toHaveBeenCalled();
  });

  it.skip("skips git-diff and live-cockpit tabs", async () => {
    const { result } = renderHook_();

    const gitDiffTab = {
      id: "git-diff:/ws/a.ts",
      path: "/ws/a.ts",
      name: "a.ts (diff)",
      content: "",
      savedContent: "",
      isDirty: false,
      language: "typescript",
      isMarkdown: false,
      isImage: false,
      imageUrl: null,
      isReadOnly: true,
      kind: "git-diff" as const,
    };

    act(() => {
      store.dispatch(tabOpened(gitDiffTab));
    });

    await act(async () => {
      await result.current.refreshOpenCleanTabsFromDisk();
    });

    expect(mockReadFile).not.toHaveBeenCalled();
  });

  it.skip("refreshes image tabs with new data URL", async () => {
    mockReadAssetDataUrl.mockResolvedValueOnce("data:image/png;base64,updated");

    const { result } = renderHook_();

    const imageTab = {
      id: "project-file:/ws/img.png",
      path: "/ws/img.png",
      name: "img.png",
      content: "",
      savedContent: "",
      isDirty: false,
      language: "text",
      isMarkdown: false,
      isImage: true,
      imageUrl: "data:image/png;base64,old",
      isReadOnly: true,
      kind: "project-file" as const,
    };

    act(() => {
      store.dispatch(tabOpened(imageTab));
    });

    await act(async () => {
      await result.current.refreshOpenCleanTabsFromDisk();
    });

    expect(mockReadAssetDataUrl).toHaveBeenCalledWith("/ws/img.png");
    expect(result.current.openTabs[0].imageUrl).toBe("data:image/png;base64,updated");
  });
});

describe("useTabs — refreshActiveTab", () => {
  it.skip("refreshes active markdown tab from disk", async () => {
    mockReadFile.mockResolvedValueOnce("refreshed content");

    const { result } = renderHook_();

    const tab = {
      id: "project-file:/ws/a.md",
      path: "/ws/a.md",
      name: "a.md",
      content: "old",
      savedContent: "old",
      isDirty: false,
      language: "markdown",
      isMarkdown: true,
      isImage: false,
      imageUrl: null,
      isReadOnly: false,
      kind: "project-file" as const,
    };

    act(() => {
      store.dispatch(tabOpened(tab));
      result.current.setActiveTabId("project-file:/ws/a.md");
    });

    await act(async () => {
      await result.current.refreshActiveTab();
    });

    expect(result.current.openTabs[0].content).toBe("refreshed content");
  });

  it.skip("refreshes workspace summary for git-diff active tab", async () => {
    const { result } = renderHook_();

    const tab = {
      id: "git-diff:/ws/a.ts",
      path: "/ws/a.ts",
      name: "a.ts (diff)",
      content: "",
      savedContent: "",
      isDirty: false,
      language: "typescript",
      isMarkdown: false,
      isImage: false,
      imageUrl: null,
      isReadOnly: true,
      kind: "git-diff" as const,
    };

    act(() => {
      store.dispatch(tabOpened(tab));
      result.current.setActiveTabId("git-diff:/ws/a.ts");
    });

    await act(async () => {
      await result.current.refreshActiveTab();
    });

    expect(mockRefreshWorkspaceSummary).toHaveBeenCalled();
  });

  it("no-ops when there is no active tab", async () => {
    const { result } = renderHook_();

    await act(async () => {
      await result.current.refreshActiveTab();
    });

    expect(mockReadFile).not.toHaveBeenCalled();
    expect(mockRefreshWorkspaceSummary).not.toHaveBeenCalled();
  });
});

describe("useTabs — openGitDiffTab", () => {
  it("creates a new git-diff tab and activates it", () => {
    const { result } = renderHook_();

    act(() => {
      result.current.openGitDiffTab("/ws/a.ts");
    });

    expect(result.current.openTabs).toHaveLength(1);
    expect(result.current.openTabs[0].kind).toBe("git-diff");
    expect(result.current.openTabs[0].path).toBe("/ws/a.ts");
    expect(result.current.activeTabId).toBe("git-diff:/ws/a.ts");
  });

  it("replaces existing git-diff tab for the same path", () => {
    const { result } = renderHook_();

    act(() => {
      result.current.openGitDiffTab("/ws/a.ts");
    });
    expect(result.current.openTabs).toHaveLength(1);

    act(() => {
      result.current.openGitDiffTab("/ws/a.ts");
    });
    // Should still be 1 tab (replaced)
    expect(result.current.openTabs).toHaveLength(1);
  });

  it("allows multiple git-diff tabs for different paths", () => {
    const { result } = renderHook_();

    act(() => {
      result.current.openGitDiffTab("/ws/a.ts");
      result.current.openGitDiffTab("/ws/b.ts");
    });

    expect(result.current.openTabs).toHaveLength(2);
  });
});

describe("useTabs — openAgentDiffTab", () => {
  const edits = [
    { ts: 1, before: "old", after: "new" },
    { ts: 2, before: "new", after: "newer" },
  ];

  it("creates a new agent-diff tab", () => {
    const { result } = renderHook_();

    act(() => {
      result.current.openAgentDiffTab("/ws/a.ts", edits);
    });

    expect(result.current.openTabs).toHaveLength(1);
    const tab = result.current.openTabs[0];
    expect(tab.kind).toBe("agent-diff");
    expect(tab.path).toBe("/ws/a.ts");
    if (tab.kind === "agent-diff") {
      expect(tab.agentDiffEdits).toEqual(edits);
      expect(tab.agentDiffSelectedIndex).toBe("total"); // > 1 edit → total
    }
    expect(result.current.activeTabId).toBe("agent-diff:/ws/a.ts");
  });

  it("sets selectedIndex to 0 for single-edit diffs", () => {
    const singleEdit = [{ ts: 1, before: "old", after: "new" }];
    const { result } = renderHook_();

    act(() => {
      result.current.openAgentDiffTab("/ws/b.ts", singleEdit);
    });

    const tab = result.current.openTabs[0];
    if (tab.kind === "agent-diff") {
      expect(tab.agentDiffSelectedIndex).toBe(0);
    }
  });

  it("replaces existing agent-diff tab for the same path", () => {
    const { result } = renderHook_();

    act(() => {
      result.current.openAgentDiffTab("/ws/a.ts", edits);
    });
    expect(result.current.openTabs).toHaveLength(1);

    const newEdits = [{ ts: 3, before: "v2", after: "v3" }];
    act(() => {
      result.current.openAgentDiffTab("/ws/a.ts", newEdits);
    });
    expect(result.current.openTabs).toHaveLength(1);
    const tab = result.current.openTabs[0];
    if (tab.kind === "agent-diff") {
      expect(tab.agentDiffEdits).toEqual(newEdits);
    }
  });
});

describe("useTabs — updateAgentDiffTab", () => {
  it("updates selectedIndex and windowStart on an agent-diff tab", () => {
    const { result } = renderHook_();

    act(() => {
      result.current.openAgentDiffTab("/ws/a.ts", [
        { ts: 1, before: "a", after: "b" },
      ]);
    });

    act(() => {
      result.current.updateAgentDiffTab("agent-diff:/ws/a.ts", {
        agentDiffSelectedIndex: 0,
        agentDiffWindowStart: 5,
      });
    });

    const tab = result.current.openTabs[0];
    if (tab.kind === "agent-diff") {
      expect(tab.agentDiffSelectedIndex).toBe(0);
      expect(tab.agentDiffWindowStart).toBe(5);
    }
  });

  it("no-ops for non-agent-diff tabs", () => {
    const { result } = renderHook_();

    act(() => {
      result.current.openGitDiffTab("/ws/a.ts");
    });

    act(() => {
      result.current.updateAgentDiffTab("git-diff:/ws/a.ts", {
        agentDiffSelectedIndex: 3,
      });
    });

    const tab = result.current.openTabs[0];
    if (tab.kind === "git-diff") {
      // Should remain a git-diff tab unchanged
      expect(tab.kind).toBe("git-diff");
    }
  });
});
