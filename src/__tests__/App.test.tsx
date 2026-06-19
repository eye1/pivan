import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, it, expect, vi } from "vitest";

// App.tsx imports ~12 custom hooks and Tauri services at module level.
// A full render test requires mocking the entire dependency tree.
// This smoke suite validates that the module can be imported and
// that its default export is a React component.

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(() => Promise.resolve(() => {})),
}));

const mocks = vi.hoisted(() => ({
  startDragging: vi.fn(() => Promise.resolve()),
}));

vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ startDragging: mocks.startDragging }),
}));

beforeEach(() => {
  mocks.startDragging.mockClear();
});

vi.mock("../store/hooks", () => ({
  useAppDispatch: () => vi.fn(),
  useAppSelector: vi.fn((selector: (state: unknown) => unknown) => {
    return selector({
      harness: {
        sessionStatuses: {},
        sessionActivity: {},
        liveCockpitSessionId: null,
        piRpcSessionIds: [],
        piRpcSessionIdByCockpitId: {},
      },
      sessions: { byId: {} },
      selection: { epicId: null, taskPath: null, browsedPath: null },
      tabs: { byId: {}, order: [], activeTabId: null, markdownModeByTabId: {} },
      git: {
        allReposGitStatus: null,
        selectedDiffPath: null,
        diffOriginalContent: null,
        diffModifiedContent: null,
        isLoadingAllReposGitStatus: false,
        isLoadingDiff: false,
        diffNotice: null,
      },
      workspace: { summary: null, directoryEntries: {}, expandedPaths: [], loadingDirectories: [] },
      uiPrefs: {
        sidebarView: "tasks",
        sidebarWidth: 310,
        piPanelHeight: 260,
        hideDone: false,
        activeCockpitRailPanel: "checklist",
        sidebarHidden: false,
        cockpitVisible: true,
        recentsPickerVisible: false,
        aiMessagesPickerVisible: false,
        aiMessagesPickerIncludeThinking: false,
        notifications: [],
        workspaceError: null,
      },
      modal: { createEntryRequest: null, deleteEntryRequest: null },
      recents: { entries: [] },
      piRpc: { sessions: {} },
      diffRecords: { byId: {}, order: [], bySessionId: {}, byPath: {} },
      ciMonitor: { recordsByTaskPath: {}, inFlight: false, lastSweepAt: null },
    });
  }),
}));

vi.mock("../store/slices/harnessSlice", () => ({
  harnessSessionEnded: vi.fn(() => ({ type: "harness/harnessSessionEnded", payload: {} })),
  agentBusy: vi.fn(() => ({ type: "harness/agentBusy", payload: {} })),
  agentIdle: vi.fn(() => ({ type: "harness/agentIdle", payload: {} })),
  fileEditing: vi.fn(() => ({ type: "harness/fileEditing", payload: {} })),
  fileEdited: vi.fn(() => ({ type: "harness/fileEdited", payload: {} })),
  taskActivated: vi.fn(() => ({ type: "harness/taskActivated", payload: {} })),
  liveSessionChanged: vi.fn(() => ({ type: "harness/liveSessionChanged", payload: {} })),
  harnessSlice: {
    reducer: (s: unknown) =>
      s ?? {
        sessionStatuses: {},
        sessionActivity: {},
        liveCockpitSessionId: null,
        piRpcSessionIds: [],
        piRpcSessionIdByCockpitId: {},
      },
  },
}));

vi.mock("../store/slices/sessionsSlice", () => ({
  sessionEnded: vi.fn(() => ({ type: "sessions/sessionEnded", payload: {} })),
  cockpitDiffSelected: vi.fn(() => ({ type: "sessions/cockpitDiffSelected", payload: {} })),
  sessionsSlice: { reducer: (s: unknown) => s ?? { byId: {} } },
}));

vi.mock("../store/slices/selectionSlice", () => ({
  epicSelected: vi.fn(() => ({ type: "selection/epicSelected", payload: {} })),
  taskOpened: vi.fn(() => ({ type: "selection/taskOpened", payload: {} })),
  taskBrowsed: vi.fn(() => ({ type: "selection/taskBrowsed", payload: {} })),
  selectionCleared: vi.fn(() => ({ type: "selection/selectionCleared", payload: {} })),
  selectionSlice: {
    reducer: (s: unknown) => s ?? { epicId: null, taskPath: null, browsedPath: null },
  },
}));

vi.mock("../store/selectors/sessionsSelectors", () => ({
  selectCockpitDiffSelection: () => null,
}));

vi.mock("../store/selectors/selectionSelectors", () => ({
  selectSelectedEpicId: () => null,
  selectSelectedTaskPath: () => null,
  selectBrowsedTaskPath: () => null,
  selectHighlightedTaskPath: () => null,
}));

vi.mock("../hooks/useUiPreferences", () => ({
  useUiPreferences: () => ({
    sidebarView: "tasks",
    setSidebarView: vi.fn(),
    sidebarWidth: 310,
    setSidebarWidth: vi.fn(),
    piPanelHeight: 260,
    setPiPanelHeight: vi.fn(),
    hideDone: false,
    setHideDone: vi.fn(),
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

vi.mock("../hooks/useAutocommitMode", () => ({
  useAutocommitMode: () => ({
    setAutoCommitEnabled: vi.fn(),
  }),
}));

vi.mock("../hooks/useCockpitSessionState", () => ({
  useCockpitSessionState: () => ({
    cockpitDiffSelection: null,
    handleSetCockpitDiffSelection: vi.fn(),
    cleanupSession: vi.fn(),
  }),
}));

vi.mock("../hooks/usePanelResize", () => ({
  usePanelResize: () => ({
    startSidebarResize: vi.fn(),
    startPiPanelResize: vi.fn(),
  }),
}));

vi.mock("../services/git", () => ({
  commitAndPushAll: vi.fn(),
}));

vi.mock("../surfaces/Sidebar", () => ({
  Sidebar: () => null,
}));

vi.mock("../surfaces/EditorArea", () => ({
  EditorArea: () => null,
}));

vi.mock("../surfaces/PiSessionPanel", () => ({
  PiSessionPanel: () => null,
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

  it("renders the Tauri window drag strip", async () => {
    const { fireEvent, render } = await import("@testing-library/react");
    const { default: App } = await import("../App");
    const { container } = render(<App />);
    const dragStrip = container.querySelector(".window-drag-strip");

    expect(dragStrip).toBeDefined();
    expect(dragStrip?.hasAttribute("data-tauri-drag-region")).toBe(true);

    fireEvent.mouseDown(dragStrip!, { button: 0 });
    expect(mocks.startDragging).toHaveBeenCalledOnce();
  });

  it("keeps the window drag strip invisible without a custom cursor", () => {
    const css = readFileSync(resolve(__dirname, "../styles/10-shell-frame.css"), "utf-8");
    const dragStripRules = css.match(/\.window-drag-strip[^{]*\{[^}]*\}/g)?.join("\n") ?? "";

    expect(dragStripRules).not.toContain("cursor:");
    expect(dragStripRules).toContain("flex: 0 0 4px;");
    expect(dragStripRules).toContain("min-height: 4px;");
    expect(dragStripRules).toContain("margin-bottom: -4px;");
    expect(dragStripRules).toContain("background: transparent;");
    expect(dragStripRules).toContain("border: 0;");
    expect(dragStripRules).not.toContain("border-radius:");
  });
});
