import { describe, it, expect, vi } from "vitest";

// App.tsx imports ~12 custom hooks and Tauri services at module level.
// A full render test requires mocking the entire dependency tree.
// This smoke suite validates that the module can be imported and
// that its default export is a React component.

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(() => Promise.resolve(() => {})),
}));

vi.mock("../hooks/useUiPreferences", () => ({
  useUiPreferences: () => ({
    sidebarView: "tasks",
    setSidebarView: vi.fn(),
    sidebarWidth: 310,
    setSidebarWidth: vi.fn(),
    terminalHeight: 260,
    setTerminalHeight: vi.fn(),
    hideDone: false,
    setHideDone: vi.fn(),
    isCockpitRailExpanded: true,
    setIsCockpitRailExpanded: vi.fn(),
    activeCockpitRailPanel: "checklist" as const,
    setActiveCockpitRailPanel: vi.fn(),
  }),
}));

vi.mock("../hooks/useFileSearch", () => ({
  useFileSearch: () => ({
    isFileSearchVisible: false,
    setIsFileSearchVisible: vi.fn(),
    fileSearchQuery: "",
    setFileSearchQuery: vi.fn(),
    fileSearchResults: [],
    isSearchingFiles: false,
  }),
}));

vi.mock("../hooks/useWorkspaceTree", () => ({
  useWorkspaceTree: () => ({
    workspace: null,
    directoryEntries: {},
    expandedPaths: [],
    setExpandedPaths: vi.fn(),
    loadingDirectories: [],
    loadWorkspaceFromCurrentDirectory: vi.fn(),
    refreshWorkspaceSummary: vi.fn(),
    ensureDirectoryLoaded: vi.fn(),
    refreshProjectTree: vi.fn(),
    toggleDirectory: vi.fn(),
    revealFileInProjectBrowser: vi.fn(),
    revealTaskPathInProjectBrowser: vi.fn(),
  }),
}));

vi.mock("../hooks/useGitDiff", () => ({
  useGitDiff: () => ({
    gitStatus: null,
    selectedDiffPath: null,
    setSelectedDiffPath: vi.fn(),
    diffOriginalContent: "",
    diffModifiedContent: "",
    isLoadingGitStatus: false,
    isLoadingDiff: false,
    diffNotice: null,
    setDiffNotice: vi.fn(),
    loadGitStatus: vi.fn(),
    loadDiff: vi.fn(),
  }),
}));

vi.mock("../hooks/useTabs", () => ({
  useTabs: () => ({
    openTabs: [],
    setOpenTabs: vi.fn(),
    activeTabId: null,
    setActiveTabId: vi.fn(),
    markdownMode: "source" as const,
    markdownModes: {},
    setMarkdownMode: vi.fn(),
    activeTab: null,
    isLiveCockpitOpen: false,
    openTaskArtifactForTask: vi.fn(),
    openTaskCockpitForTask: vi.fn(),
    openTaskCockpit: vi.fn(),
    openFile: vi.fn(),
    closeTab: vi.fn(),
    handleMarkdownLinkClick: vi.fn(),
    handleEditorChange: vi.fn(),
    refreshOpenCleanTabsFromDisk: vi.fn(),
    refreshActiveTab: vi.fn(),
    openGitDiffTab: vi.fn(),
    openAgentDiffTab: vi.fn(),
    updateAgentDiffTab: vi.fn(),
  }),
}));

vi.mock("../hooks/useTerminalHarness", () => ({
  useTerminalHarness: () => ({
    activeTerminalSessionId: null,
    setActiveTerminalSessionId: vi.fn(),
    liveTerminalSessionId: null,
    setLiveTerminalSessionId: vi.fn(),
    sessionStatuses: new Map(),
    terminalSessionTaskPaths: {},
    setTerminalSessionTaskPaths: vi.fn(),
    sessionActivity: {},
    setSessionActivity: vi.fn(),
    setSessionStatuses: vi.fn(),
    editingNowPath: null,
    turns: [],
    syncTaskSelectionForTerminalSession: vi.fn(),
  }),
}));

vi.mock("../hooks/useAutocommitMode", () => ({
  useAutocommitMode: () => ({
    autoCommitEnabled: true,
    setAutoCommitEnabled: vi.fn(),
  }),
}));

vi.mock("../hooks/useCockpitSessionState", () => ({
  useCockpitSessionState: () => ({
    cockpitDiffSelection: null,
    liveDiffEnabled: false,
    handleSetCockpitDiffSelection: vi.fn(),
    toggleLiveDiff: vi.fn(),
    cleanupSession: vi.fn(),
  }),
}));

vi.mock("../hooks/usePanelResize", () => ({
  usePanelResize: () => ({
    startSidebarResize: vi.fn(),
    startTerminalResize: vi.fn(),
  }),
}));

vi.mock("../hooks/useFileEntryActions", () => ({
  useFileEntryActions: () => ({
    createEntryRequest: null,
    setCreateEntryRequest: vi.fn(),
    deleteEntryRequest: null,
    setDeleteEntryRequest: vi.fn(),
    createDirectoryInProjectTree: vi.fn(),
    createFileInProjectTree: vi.fn(),
    submitCreateEntryRequest: vi.fn(),
    submitDeleteEntryRequest: vi.fn(),
  }),
}));

vi.mock("../services/git", () => ({
  commitAndPushAll: vi.fn(),
}));

vi.mock("../Sidebar", () => ({
  Sidebar: () => null,
}));

vi.mock("../EditorArea", () => ({
  EditorArea: () => null,
}));

vi.mock("../TerminalPanel", () => ({
  TerminalPanel: () => null,
}));

describe("App", () => {
  it("can be imported without throwing", async () => {
    // Dynamic import to ensure all mocks are in place
    const mod = await import("../App");
    expect(mod.default).toBeDefined();
    expect(typeof mod.default).toBe("function");
  });

  it("renders without crashing", async () => {
    const { render } = await import("@testing-library/react");
    const { default: App } = await import("../App");
    const { container } = render(<App />);
    expect(container.querySelector(".app-shell")).toBeDefined();
  });
});
