import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";

// App.tsx imports ~12 custom hooks and Tauri services at module level.
// A full render test requires mocking the entire dependency tree.
// This smoke suite validates that the module can be imported and
// that its default export is a React component.

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(() => Promise.resolve(() => {})),
}));

const mocks = vi.hoisted(() => ({
  startDragging: vi.fn(() => Promise.resolve()),
  dispatch: vi.fn(),
  notifications: [] as Array<{
    id: string;
    type: "info" | "warning" | "error";
    message: string;
    autoDismissMs?: number;
  }>,
  workspaceSummary: null as { root: string; epics: [] } | null,
  workspaceError: null as string | null,
}));

vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ startDragging: mocks.startDragging }),
}));

beforeEach(() => {
  mocks.startDragging.mockClear();
  mocks.dispatch.mockClear();
  mocks.notifications = [];
  mocks.workspaceSummary = null;
  mocks.workspaceError = null;
  vi.useRealTimers();
});

vi.mock("../store/hooks", () => ({
  useAppDispatch: () => mocks.dispatch,
  useAppStore: () => ({
    getState: () => ({ tabs: { byId: {}, order: [] }, diffRecords: { byId: {}, order: [] } }),
  }),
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
      workspace: {
        summary: mocks.workspaceSummary,
        directoryEntries: {},
        expandedPaths: [],
        loadingDirectories: [],
      },
      uiPrefs: {
        sidebarView: "tasks",
        sidebarWidth: 310,
        hideDone: false,
        activeCockpitRailPanel: "checklist",
        sidebarHidden: false,
        cockpitVisible: true,
        recentsPickerVisible: false,
        notifications: mocks.notifications,
        workspaceError: mocks.workspaceError,
      },
      modal: { createEntryRequest: null, deleteEntryRequest: null },
      recents: { entries: [] },
      piRpc: { sessions: {} },
      diffRecords: { byId: {}, order: [], bySessionId: {}, byPath: {} },
      ciMonitor: { recordsByTaskPath: {}, inFlight: false, lastSweepAt: null },
    });
  }),
}));

vi.mock("../store/slices/harnessSlice", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../store/slices/harnessSlice")>();
  return {
    ...actual,
    harnessSessionEnded: vi.fn(() => ({ type: "harness/harnessSessionEnded", payload: {} })),
    agentBusy: vi.fn(() => ({ type: "harness/agentBusy", payload: {} })),
    agentIdle: vi.fn(() => ({ type: "harness/agentIdle", payload: {} })),
    fileEditing: vi.fn(() => ({ type: "harness/fileEditing", payload: {} })),
    fileEdited: vi.fn(() => ({ type: "harness/fileEdited", payload: {} })),
    taskActivated: vi.fn(() => ({ type: "harness/taskActivated", payload: {} })),
    liveSessionChanged: vi.fn(() => ({ type: "harness/liveSessionChanged", payload: {} })),
    harnessSlice: {
      ...actual.harnessSlice,
      reducer: (s: unknown) =>
        s ?? {
          sessionStatuses: {},
          sessionActivity: {},
          liveCockpitSessionId: null,
          piRpcSessionIds: [],
          piRpcSessionIdByCockpitId: {},
        },
    },
  };
});

vi.mock("../store/slices/sessionsSlice", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../store/slices/sessionsSlice")>();
  return {
    ...actual,
    sessionEnded: vi.fn(() => ({ type: "sessions/sessionEnded", payload: {} })),
    cockpitDiffSelected: vi.fn(() => ({ type: "sessions/cockpitDiffSelected", payload: {} })),
    sessionsSlice: { ...actual.sessionsSlice, reducer: (s: unknown) => s ?? { byId: {} } },
  };
});

vi.mock("../features/workspace/state/selectionSlice", () => ({
  epicSelected: vi.fn(() => ({ type: "selection/epicSelected", payload: {} })),
  taskOpened: vi.fn(() => ({ type: "selection/taskOpened", payload: {} })),
  taskBrowsed: vi.fn(() => ({ type: "selection/taskBrowsed", payload: {} })),
  selectionCleared: vi.fn(() => ({ type: "selection/selectionCleared", payload: {} })),
  selectionSlice: {
    reducer: (s: unknown) => s ?? { epicId: null, taskPath: null, browsedPath: null },
  },
}));

vi.mock("../features/cockpit/state/sessionsSelectors", () => ({
  selectCockpitDiffSelection: () => null,
}));

vi.mock("../features/workspace/state/selectionSelectors", () => ({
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
    hideDone: false,
    setHideDone: vi.fn(),
    activeCockpitRailPanel: "checklist" as const,
    setActiveCockpitRailPanel: vi.fn(),
  }),
}));

vi.mock("../features/workspace/hooks/useFileSearch", () => ({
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

vi.mock("../features/monitoring/hooks/useCiFailureMonitor", () => ({
  useCiFailureMonitor: vi.fn(),
}));

vi.mock("../features/monitoring/hooks/useRemoteCiMonitor", () => ({
  useRemoteCiMonitor: vi.fn(),
}));

vi.mock("../app/hooks/useTaskRetention", () => ({ useTaskRetention: vi.fn() }));
vi.mock("../features/kanban/events/useTaskSuccessors", () => ({ useTaskSuccessors: vi.fn() }));
vi.mock("../features/session-launch/hooks/useCreatorRequests", () => ({
  useCreatorRequests: vi.fn(),
}));
afterEach(() => vi.unstubAllEnvs());

vi.mock("../hooks/usePanelResize", () => ({
  usePanelResize: () => ({
    startSidebarResize: vi.fn(),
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
  PiSessionShellProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

vi.mock("../features/onboarding/ui/WorkspaceSetupWizard", () => ({
  WorkspaceSetupWizard: ({
    onContinueAnyway,
    onStartupReady,
  }: {
    onContinueAnyway?: () => void;
    onStartupReady?: () => void;
  }) => (
    <div data-testid="startup-readiness-wizard">
      <button type="button" onClick={onContinueAnyway}>
        Continue anyway for this launch
      </button>
      <button type="button" onClick={onStartupReady}>
        Mark startup ready
      </button>
    </div>
  ),
}));

describe("App", () => {
  it.each([
    [true, "1", false],
    [true, undefined, true],
    [true, "true", true],
    [false, "1", true],
  ] as const)(
    "gates automatic jobs only for explicit diagnostic development (%s, %s)",
    async (dev, flag, enabled) => {
      vi.stubEnv("DEV", dev);
      vi.stubEnv("VITE_PIVAN_MANUAL_DIAGNOSTIC", flag);
      const { render } = await import("@testing-library/react");
      const { default: App } = await import("../App");
      const { useCiFailureMonitor } =
        await import("../features/monitoring/hooks/useCiFailureMonitor");
      const { useRemoteCiMonitor } =
        await import("../features/monitoring/hooks/useRemoteCiMonitor");
      const { useTaskRetention } = await import("../app/hooks/useTaskRetention");
      const { useTaskSuccessors } = await import("../features/kanban/events/useTaskSuccessors");
      const { useCreatorRequests } =
        await import("../features/session-launch/hooks/useCreatorRequests");
      const view = render(<App />);
      for (const hook of [
        useCiFailureMonitor,
        useRemoteCiMonitor,
        useTaskRetention,
        useTaskSuccessors,
        useCreatorRequests,
      ]) {
        expect(hook).toHaveBeenLastCalledWith(enabled);
      }
      expect(view.container.querySelector(".app-shell")).not.toBeNull();
      view.unmount();
    },
  );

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

  it("opens the main app immediately when a workspace is hydrated", async () => {
    mocks.workspaceSummary = { root: "/workspace", epics: [] };

    const { render, screen } = await import("@testing-library/react");
    const { default: App } = await import("../App");
    const { container } = render(<App />);

    expect(screen.queryByTestId("startup-readiness-wizard")).toBeNull();
    expect(container.querySelector(".top-layout")).toBeDefined();
  });

  it("waits only for Redux workspace hydration before rendering the app surface", async () => {
    const { fireEvent, render, screen } = await import("@testing-library/react");
    const { default: App } = await import("../App");
    const { container, rerender } = render(<App />);

    fireEvent.click(screen.getByRole("button", { name: "Mark startup ready" }));
    expect(container.querySelector(".top-layout")).toBeNull();
    expect(screen.getByTestId("startup-readiness-wizard")).toBeTruthy();

    mocks.workspaceSummary = { root: "/workspace", epics: [] };
    rerender(<App />);

    expect(screen.queryByTestId("startup-readiness-wizard")).toBeNull();
    expect(container.querySelector(".top-layout")).toBeDefined();
  });

  it("does not require a startup readiness click after workspace hydration", async () => {
    mocks.workspaceSummary = { root: "/workspace", epics: [] };

    const { render, screen } = await import("@testing-library/react");
    const { default: App } = await import("../App");
    const { container } = render(<App />);

    expect(screen.queryByRole("button", { name: "Mark startup ready" })).toBeNull();
    expect(container.querySelector(".top-layout")).toBeDefined();
  });

  it("wires workspace error disclosure and independent dismissal through the shell", async () => {
    const { fireEvent, render, screen } = await import("@testing-library/react");
    const { default: App } = await import("../App");
    const height = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(28);
    const scroll = vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(80);
    mocks.workspaceError = "workspace diagnostic\nsecond\nthird";
    const view = render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "View details" }));
    expect(screen.getByRole("dialog", { name: "Error details" })).toBeTruthy();
    expect(screen.getByRole("region").textContent).toBe(mocks.workspaceError);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(mocks.dispatch).not.toHaveBeenCalledWith({
      type: "uiPrefs/workspaceErrorSet",
      payload: null,
    });
    fireEvent.click(screen.getByRole("button", { name: "Dismiss workspace error" }));
    expect(mocks.dispatch).toHaveBeenCalledWith({
      type: "uiPrefs/workspaceErrorSet",
      payload: null,
    });
    view.unmount();
    height.mockRestore();
    scroll.mockRestore();
  });

  it("auto-dismisses transient notifications after their timeout", async () => {
    vi.useFakeTimers();
    mocks.notifications = [
      {
        id: "n1",
        type: "info",
        message: "Pivan will retry automatically.",
        autoDismissMs: 5000,
      },
    ];

    const { act, render } = await import("@testing-library/react");
    const { default: App } = await import("../App");
    const { container } = render(<App />);

    expect(container.querySelector(".notification-banner.info")?.textContent).toContain(
      "Pivan will retry automatically.",
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });

    expect(mocks.dispatch).toHaveBeenCalledWith({
      type: "uiPrefs/notificationDismiss",
      payload: "n1",
    });
  });

  it("keeps app shell bottom chrome padding compact while preserving side and top spacing", () => {
    const css = readFileSync(resolve(__dirname, "../styles/10-shell-frame.css"), "utf-8");
    const shellRules = css.match(/\.app-shell[^{]*\{[^}]*\}/g)?.join("\n") ?? "";

    expect(shellRules).toContain("height: 100vh;");
    expect(shellRules).toContain("gap: 4px;");
    expect(shellRules).toContain("padding: 4px 4px 4px;");
    expect(shellRules).not.toContain("padding: 4px 4px 10px;");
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

  it("renders an invisible control-adjacent drag target outside native controls", async () => {
    const { fireEvent, render } = await import("@testing-library/react");
    const { default: App } = await import("../App");
    const { container } = render(<App />);
    const dragTarget = container.querySelector(".control-area-window-drag-target");

    expect(dragTarget).toBeDefined();
    expect(dragTarget?.hasAttribute("data-tauri-drag-region")).toBe(true);
    expect(dragTarget?.getAttribute("aria-hidden")).toBe("true");
    expect(dragTarget?.hasAttribute("title")).toBe(false);
    expect(dragTarget?.parentElement?.classList.contains("app-shell")).toBe(true);

    fireEvent.mouseDown(dragTarget!, { button: 2 });
    expect(mocks.startDragging).not.toHaveBeenCalled();

    fireEvent.mouseDown(dragTarget!, { button: 0 });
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

  it("keeps the control-area drag target out of layout flow and constrained to sidebar chrome", () => {
    const shellCss = readFileSync(resolve(__dirname, "../styles/10-shell-frame.css"), "utf-8");
    const dragTargetRules =
      shellCss.match(/\.control-area-window-drag-target[^{]*\{[^}]*\}/g)?.join("\n") ?? "";
    const shellRules = shellCss.match(/\.app-shell[^{]*\{[^}]*\}/g)?.join("\n") ?? "";

    expect(shellRules).toContain("--sidebar-width: 320px;");
    expect(shellRules).toContain("--control-area-drag-left: 88px;");
    expect(shellRules).toContain("--control-area-drag-top: 4px;");
    expect(shellRules).toContain("--control-area-drag-height: 16px;");
    expect(shellRules).toContain("position: relative;");
    expect(dragTargetRules).toContain("position: absolute;");
    expect(dragTargetRules).toContain("top: var(--control-area-drag-top);");
    expect(dragTargetRules).toContain("left: var(--control-area-drag-left);");
    expect(dragTargetRules).toContain(
      "width: max(0px, calc(var(--sidebar-width) - var(--control-area-drag-left) - 8px));",
    );
    expect(dragTargetRules).toContain("height: var(--control-area-drag-height);");
    expect(dragTargetRules).toContain("background: transparent;");
    expect(dragTargetRules).toContain("border: 0;");
    expect(dragTargetRules).not.toContain("flex:");
    expect(dragTargetRules).not.toContain("margin-bottom:");
    expect(dragTargetRules).not.toContain("cursor:");
    expect(dragTargetRules).not.toContain("border-radius:");
  });

  it("uses compact sidebar top clearance for the macOS traffic-light overlay", () => {
    const css = readFileSync(resolve(__dirname, "../styles/30-workspace-sidebar.css"), "utf-8");
    const sidebarRules = css.match(/\.left-sidebar[^{]*\{[^}]*\}/g)?.join("\n") ?? "";

    expect(css).toContain("--sidebar-traffic-light-clearance: 16px;");
    expect(sidebarRules).toContain("padding-top: var(--sidebar-traffic-light-clearance, 12px);");
    expect(sidebarRules).not.toContain("padding-top: 20px;");
  });
});
