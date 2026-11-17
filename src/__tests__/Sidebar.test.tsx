// @ts-nocheck
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { configureStore } from "@reduxjs/toolkit";
import React from "react";
import { renderWithProviders } from "./test-utils";
import { Sidebar } from "../surfaces/Sidebar";
import { tabsSlice } from "../features/editor/state/tabsSlice";
import { uiPrefsSlice } from "../store/slices/uiPrefsSlice";
import { harnessSlice } from "../store/slices/harnessSlice";
import { sessionsSlice } from "../store/slices/sessionsSlice";
import { gitSlice } from "../features/git/state/gitSlice";
import { workspaceSlice } from "../features/workspace/state/workspaceSlice";
import { sourceBrowserSlice } from "../features/workspace/state/sourceBrowserSlice";
import { selectionSlice } from "../features/workspace/state/selectionSlice";
import { refreshSources } from "../features/workspace/state/sourceBrowserThunks";
import { refreshActiveTab } from "../features/editor/commands";

const { mockRequestHarnessGitCleanup } = vi.hoisted(() => ({
  mockRequestHarnessGitCleanup: vi.fn(),
}));

// Stub out child components and hooks that depend on Tauri
vi.mock("../features/workspace/ui/ProjectTreePanel", () => ({
  FileSearchResults: () => null,
  ProjectTreePanel: () => null,
}));

vi.mock("../features/workspace/state/sourceBrowserThunks", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../features/workspace/state/sourceBrowserThunks")>()),
  refreshSources: vi.fn(() => ({ type: "sourceBrowser/refresh/mock" })),
}));

vi.mock("../features/editor/commands", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../features/editor/commands")>()),
  refreshActiveTab: vi.fn(() => ({ type: "tabs/refreshActiveTab/mock" })),
}));

vi.mock("../features/git/hooks/useCommitAndPushAction", () => ({
  useCommitAndPushAction: () => ({
    isCommittingAll: false,
    commitNotice: null,
    handleCommitAndPushAll: vi.fn(),
  }),
}));

vi.mock("../features/git/state/gitThunks", () => ({
  commitAndPushRepo: vi.fn((path: string) => ({
    type: "git/commitAndPushRepo/mock",
    payload: path,
  })),
  loadAllGitStatus: vi.fn(() => ({ type: "git/loadAllStatus/mock" })),
}));

vi.mock("../features/git/state/explicitCleanup", () => ({
  requestHarnessGitCleanup: (dispatch: unknown, reasonPath: string, options?: unknown) =>
    mockRequestHarnessGitCleanup(dispatch, reasonPath, options),
}));

vi.mock("../sharedComponents", () => ({
  EmptyState: ({ title, body }: { title: string; body: string }) => (
    <div data-testid="empty-state">
      <div>{title}</div>
      <div>{body}</div>
    </div>
  ),
  TaskProgressBar: () => null,
  TaskStatusBadge: () => null,
}));

vi.mock("../parsers/status-helpers", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../parsers/status-helpers")>()),
  computeEpicProgressPercent: vi.fn(() => 0),
  isCompletedEpic: vi.fn(() => false),
  isNewGitStatus: vi.fn(() => false),
  isOngoingEpic: vi.fn((e: any) => !e.initiative),
}));
vi.mock("../features/workspace/model/project-tree", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../features/workspace/model/project-tree")>()),
  buildProjectTree: vi.fn(() => []),
}));

vi.mock("../features/git/ui/DiffFileListItem", () => ({
  DiffFileListItem: ({ file, onRevealFile }) => (
    <button onClick={() => onRevealFile(file)}>Reveal {file.repoRelativePath}</button>
  ),
}));

vi.mock("../features/workspace/ui/EpicTaskGroup", () => ({
  EpicTaskGroup: () => null,
}));

vi.mock("../surfaces/PiSessionPanel", () => ({
  PiSessionsSidebarPane: () => "Pi Sessions Pane",
}));

// ---------------------------------------------------------------------------
// Store — minimal store creation without preloadedState (type-safe approach)
// ---------------------------------------------------------------------------

function createStore() {
  return configureStore({
    reducer: {
      tabs: tabsSlice.reducer,
      uiPrefs: uiPrefsSlice.reducer,
      harness: harnessSlice.reducer,
      sessions: sessionsSlice.reducer,
      git: gitSlice.reducer,
      workspace: workspaceSlice.reducer,
      sourceBrowser: sourceBrowserSlice.reducer,
      selection: selectionSlice.reducer,
    },
  });
}

function defaultStore() {
  return createStore();
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function renderSidebar(store = defaultStore(), overrides: Record<string, unknown> = {}) {
  const props = {
    isFileSearchVisible: false,
    setIsFileSearchVisible: vi.fn(),
    fileSearchQuery: "",
    setFileSearchQuery: vi.fn(),
    fileSearchResults: [],
    isSearchingFiles: false,
    projectTreeRef: { current: null },
    fileSearchInputRef: { current: null },
    ...overrides,
  };
  return renderWithProviders(React.createElement(Sidebar, props), { store });
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("Sidebar", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it("renders iconized tab buttons with shortcut hints and accessible names", () => {
    renderSidebar();
    const tasksTab = screen.getByRole("button", { name: "Epics (⌘4)" });
    const filesTab = screen.getByRole("button", { name: "Files (⌘2)" });
    const diffTab = screen.getByRole("button", { name: "Diff (⌘3)" });
    const sessionsTab = screen.getByRole("button", { name: "AI Sessions (⌘1)" });

    expect(Array.from(sessionsTab.parentElement!.querySelectorAll("button"))).toEqual([
      sessionsTab,
      filesTab,
      diffTab,
      tasksTab,
    ]);
    expect(sessionsTab).toHaveAttribute("title", "AI Sessions (⌘1)");
    expect(sessionsTab.querySelector(".tab-shortcut")).toHaveTextContent("⌘1");
    expect(tasksTab.getAttribute("title")).toBe("Epics (⌘4)");
    expect(filesTab.getAttribute("title")).toBe("Files (⌘2)");
    expect(diffTab.getAttribute("title")).toBe("Diff (⌘3)");
    expect(tasksTab.textContent).toContain("⌘4");
    expect(filesTab.textContent).toContain("⌘2");
    expect(diffTab.textContent).toContain("⌘3");
    expect(tasksTab.textContent).not.toContain("Epics");
    expect(filesTab.textContent).not.toContain("Files");
    expect(diffTab.textContent).not.toContain("Diff");
    expect(tasksTab.querySelector(".tab-icon svg")).toBeTruthy();
    expect(filesTab.querySelector(".tab-icon svg")).toBeTruthy();
    expect(diffTab.querySelector(".tab-icon svg")).toBeTruthy();
  });

  it("switches only the Sidebar to Pi Sessions when a live Pi session exists", () => {
    const store = createStore();
    store.dispatch(
      harnessSlice.actions.piRpcSessionRegistered({
        cockpitSessionId: 42,
        rpcSessionId: "kanban-task-workflow-20260620-224042",
        label: "T0353 sidebar-pi-sessions-open-cockpit-session",
      }),
    );
    store.dispatch(harnessSlice.actions.liveSessionChanged(42));
    store.dispatch(uiPrefsSlice.actions.cockpitRailPanelSet("trace"));
    store.dispatch(tabsSlice.actions.tabActivated("project-file:/ws/README.md"));
    store.dispatch(uiPrefsSlice.actions.sidebarViewChanged("tasks"));

    renderSidebar(store);
    fireEvent.click(screen.getByRole("button", { name: "AI Sessions (⌘1)" }));

    const state = store.getState();
    expect(state.uiPrefs.sidebarView).toBe("pi-sessions");
    expect(state.harness.liveCockpitSessionId).toBe(42);
    expect(state.uiPrefs.cockpitVisible).toBe(false);
    expect(state.uiPrefs.activeCockpitRailPanel).toBe("trace");
    expect(state.tabs.activeTabId).toBe("project-file:/ws/README.md");
  });

  it("only switches Sidebar to Pi Sessions when no live Pi session exists", () => {
    const store = createStore();
    store.dispatch(uiPrefsSlice.actions.cockpitRailPanelSet("trace"));
    store.dispatch(uiPrefsSlice.actions.sidebarViewChanged("tasks"));

    renderSidebar(store);
    fireEvent.click(screen.getByRole("button", { name: "AI Sessions (⌘1)" }));

    const state = store.getState();
    expect(state.uiPrefs.sidebarView).toBe("pi-sessions");
    expect(state.harness.piRpcSessionIds).toEqual([]);
    expect(state.uiPrefs.cockpitVisible).toBe(false);
    expect(state.uiPrefs.activeCockpitRailPanel).toBe("trace");
    expect(state.tabs.activeTabId).toBeNull();
  });

  it("renders epics surface when sidebarView is tasks and workspace is available", () => {
    const store = createStore();
    store.dispatch(uiPrefsSlice.actions.sidebarViewChanged("tasks"));
    store.dispatch(
      workspaceSlice.actions.workspaceLoaded({
        root: "/ws",
        epics: [],
        repos: [],
      }),
    );

    renderSidebar(store);

    expect(screen.getByText("Epics")).toBeDefined();
    expect(screen.queryByRole("button", { name: "Refresh epics" })).toBeNull();
  });

  it("renders the project surface and routes search UI through stable props", () => {
    const store = createStore();
    const setIsFileSearchVisible = vi.fn();
    store.dispatch(
      workspaceSlice.actions.workspaceLoaded({
        root: "/ws",
        epics: [],
        repos: [],
      }),
    );
    store.dispatch(uiPrefsSlice.actions.sidebarViewChanged("project"));

    renderSidebar(store, { setIsFileSearchVisible });

    expect(screen.getByText("Files")).toBeDefined();
    expect(screen.queryByRole("button", { name: "Refresh files" })).toBeNull();
    const search = screen.getByRole("button", { name: "Search files" });
    expect(search.closest(".section-title-row")).toHaveClass("files-workspace-controls");
    fireEvent.click(search);
    expect(setIsFileSearchVisible).toHaveBeenCalledWith(true);
  });

  it("presents Sources refresh as an accessible icon button matching Files Search", () => {
    const store = createStore();
    store.dispatch(workspaceSlice.actions.workspaceLoaded({ root: "/ws", epics: [], repos: [] }));
    store.dispatch(uiPrefsSlice.actions.sidebarViewChanged("project"));
    renderSidebar(store);

    const searchClass = screen.getByRole("button", { name: "Search files" }).className;
    fireEvent.click(screen.getByRole("tab", { name: "Sources" }));
    const refresh = screen.getByRole("button", { name: "Refresh Sources" });
    expect(screen.queryByRole("button", { name: "Search files" })).toBeNull();
    expect(refresh.className).toBe(searchClass);
    expect(refresh).toHaveClass("secondary-button", "compact-button", "icon-button");
    expect(refresh).toHaveAttribute("title", "On demand · no background scans");
    expect(refresh.textContent).toBe("");
    expect(screen.queryByText("On demand · no background scans")).toBeNull();
    expect(refresh.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
    expect(refresh.querySelector("svg")).toHaveAttribute("viewBox", "0 0 16 16");
    refresh.focus();
    expect(refresh).toHaveFocus();
    expect(refresh.tabIndex).toBe(0);
    expect(refresh).toBeEnabled();
  });

  it("dispatches both Sources and active-tab refresh only on refresh activation", () => {
    const store = createStore();
    store.dispatch(workspaceSlice.actions.workspaceLoaded({ root: "/ws", epics: [], repos: [] }));
    store.dispatch(uiPrefsSlice.actions.sidebarViewChanged("project"));
    const dispatch = vi.spyOn(store, "dispatch");
    renderSidebar(store);

    expect(refreshSources).not.toHaveBeenCalled();
    expect(refreshActiveTab).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("tab", { name: "Sources" }));
    expect(refreshSources).not.toHaveBeenCalled();
    expect(refreshActiveTab).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Refresh Sources" }));
    expect(refreshSources).toHaveBeenCalledTimes(1);
    expect(refreshActiveTab).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenCalledWith({ type: "sourceBrowser/refresh/mock" });
    expect(dispatch).toHaveBeenCalledWith({ type: "tabs/refreshActiveTab/mock" });
  });

  it("keeps Files selection and search session-local across keyboard and main-tab round trips", () => {
    const store = createStore();
    store.dispatch(workspaceSlice.actions.workspaceLoaded({ root: "/ws", epics: [], repos: [] }));
    store.dispatch(uiPrefsSlice.actions.sidebarViewChanged("project"));
    renderSidebar(store, { isFileSearchVisible: true, fileSearchQuery: "plan" });
    const footer = screen.getByRole("region", { name: "Storage usage estimates" });
    expect(footer.querySelectorAll("dt")).toHaveLength(6);
    expect(footer.parentElement).toHaveClass("project-tree-section");
    const workspace = screen.getByRole("tab", { name: "Workspace" });
    const sources = screen.getByRole("tab", { name: "Sources" });
    expect(workspace).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel")).toHaveAttribute("id", "files-workspace-pane");
    workspace.focus();
    fireEvent.keyDown(workspace, { key: "ArrowRight" });
    expect(sources).toHaveFocus();
    expect(sources).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("region", { name: "Storage usage estimates" })).toBe(footer);
    expect(footer.closest('[role="tabpanel"]')).toBeNull();
    expect(workspace.tabIndex).toBe(-1);
    expect(screen.queryByRole("textbox", { name: "Search filenames" })).toBeNull();
    expect(screen.getByRole("tabpanel")).toHaveAttribute(
      "id",
      sources.getAttribute("aria-controls"),
    );
    for (const name of ["Epics (⌘4)", "Diff (⌘3)", "AI Sessions (⌘1)"]) {
      fireEvent.click(screen.getByRole("button", { name }));
      expect(screen.queryByRole("tablist")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Files (⌘2)" }));
      expect(sources).toHaveAttribute("aria-selected", "true");
    }
    fireEvent.keyDown(sources, { key: "Home" });
    expect(workspace).toHaveFocus();
    expect(screen.getByLabelText("Search filenames")).toHaveValue("plan");
    const builtIns = screen.getByRole("tab", { name: "Built-ins" });
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "Workspace",
      "Sources",
      "Built-ins",
    ]);
    fireEvent.keyDown(workspace, { key: "End" });
    expect(builtIns).toHaveFocus();
    expect(builtIns).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel")).toHaveAttribute("id", "files-built-ins-pane");
    expect(screen.queryByRole("textbox", { name: "Search filenames" })).toBeNull();
    expect(screen.getByRole("region", { name: "Storage usage estimates" })).toBe(footer);
    fireEvent.keyDown(builtIns, { key: "ArrowRight" });
    expect(workspace).toHaveFocus();
    fireEvent.keyDown(workspace, { key: "ArrowLeft" });
    expect(builtIns).toHaveFocus();
    fireEvent.keyDown(builtIns, { key: "ArrowLeft" });
    expect(sources).toHaveFocus();
    fireEvent.keyDown(sources, { key: "ArrowLeft" });
    expect(workspace).toHaveFocus();
    expect(refreshSources).not.toHaveBeenCalled();
    expect(refreshActiveTab).not.toHaveBeenCalled();
  });

  it("shows a project-unavailable empty state when Files is selected without a workspace", () => {
    const store = createStore();
    store.dispatch(uiPrefsSlice.actions.sidebarViewChanged("project"));

    renderSidebar(store);

    expect(screen.getByText("Workspace unavailable")).toBeDefined();
  });

  it("clears file search input and visibility from the project search row", () => {
    const store = createStore();
    const setIsFileSearchVisible = vi.fn();
    const setFileSearchQuery = vi.fn();
    store.dispatch(
      workspaceSlice.actions.workspaceLoaded({
        root: "/ws",
        epics: [],
        repos: [],
      }),
    );
    store.dispatch(uiPrefsSlice.actions.sidebarViewChanged("project"));

    renderSidebar(store, {
      isFileSearchVisible: true,
      fileSearchQuery: "plan",
      setIsFileSearchVisible,
      setFileSearchQuery,
    });

    expect(screen.getByLabelText("Search filenames")).toHaveValue("plan");
    fireEvent.click(screen.getByRole("button", { name: "Close search" }));
    expect(setIsFileSearchVisible).toHaveBeenCalledWith(false);
    expect(setFileSearchQuery).toHaveBeenCalledWith("");
  });

  it("toggles the completed-epic filter through Redux user intent", () => {
    const store = createStore();
    store.dispatch(uiPrefsSlice.actions.sidebarViewChanged("tasks"));
    store.dispatch(
      workspaceSlice.actions.workspaceLoaded({
        root: "/ws",
        epics: [],
        repos: [],
      }),
    );

    renderSidebar(store);

    fireEvent.click(screen.getByRole("button", { name: "Hide completed epics" }));
    expect(store.getState().uiPrefs.hideDone).toBe(true);
    expect(screen.getByRole("button", { name: "Show completed epics" })).toBeDefined();
  });

  it("renders the generic unavailable fallback for an unknown sidebar view", () => {
    const store = createStore();
    store.dispatch({ type: "uiPrefs/sidebarViewChanged", payload: "unknown" });

    renderSidebar(store);

    expect(screen.getByText("Epics browser unavailable")).toBeDefined();
  });

  it("requests guarded harness cleanup immediately when the diff sidebar tab is clicked", () => {
    const store = createStore();
    store.dispatch(
      workspaceSlice.actions.workspaceLoaded({
        root: "/ws",
        epics: [],
        repos: [],
      }),
    );

    renderSidebar(store);
    expect(mockRequestHarnessGitCleanup).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Diff (⌘3)" }));

    expect(mockRequestHarnessGitCleanup).toHaveBeenCalledTimes(1);
    expect(mockRequestHarnessGitCleanup).toHaveBeenCalledWith(expect.any(Function), "/ws", {
      bypassCooldown: true,
    });
  });

  it("requests guarded harness cleanup when the diff sidebar surface becomes active programmatically", async () => {
    const store = createStore();
    store.dispatch(
      workspaceSlice.actions.workspaceLoaded({
        root: "/ws",
        epics: [],
        repos: [],
      }),
    );

    renderSidebar(store);
    expect(mockRequestHarnessGitCleanup).not.toHaveBeenCalled();

    store.dispatch({ type: "uiPrefs/sidebarViewChanged", payload: "diff" });

    await waitFor(() =>
      expect(mockRequestHarnessGitCleanup).toHaveBeenCalledWith(expect.any(Function), "/ws", {
        bypassCooldown: true,
      }),
    );
  });

  it("renders icon-only expand/collapse toggle in diff view", () => {
    const store = createStore();
    store.dispatch(
      workspaceSlice.actions.workspaceLoaded({
        root: "/ws",
        epics: [],
        repos: [],
      }),
    );
    store.dispatch({ type: "uiPrefs/sidebarViewChanged", payload: "diff" });
    store.dispatch(
      gitSlice.actions.allReposGitStatusLoaded([
        {
          repoRoot: "/ws",
          branch: "main",
          files: [{ path: "/ws/README.md", repoRelativePath: "README.md", status: "M" }],
        },
        {
          repoRoot: "/ws/repos/ai-mvps",
          branch: "main",
          files: [
            {
              path: "/ws/repos/ai-mvps/README.md",
              repoRelativePath: "ai-mvps/README.md",
              status: "M",
            },
          ],
        },
      ]),
    );

    renderSidebar(store);
    expect(screen.queryByRole("button", { name: "Refresh diff" })).toBeNull();
    expect(screen.getByLabelText("Expand all repos")).toBeDefined();
    fireEvent.click(screen.getByLabelText("Expand all repos"));
    expect(screen.getByLabelText("Collapse all repos")).toBeDefined();
  });

  it("keeps the visible workspace control root first across refresh without changing other groups", () => {
    const store = createStore();
    store.dispatch(
      workspaceSlice.actions.workspaceLoaded({ root: "/ws/nested", epics: [], repos: [] }),
    );
    store.dispatch(uiPrefsSlice.actions.sidebarViewChanged("diff"));
    const status = (repoRoot: string, displayName: string, rootKind: string) => ({
      repoRoot,
      displayName,
      rootKind,
      branch: "main",
      files: [{ path: `${repoRoot}/file.md`, repoRelativePath: "file.md", status: "M" }],
    });
    const a = status("/other/a", "Workspace", "feature-worktree");
    const b = status("/other/b", "Other", "feature-worktree");
    const workspace = status("/ws", "Workspace control", "harness-control");
    const order = () =>
      Array.from(document.querySelectorAll(".diff-repo-group .section-title.no-margin")).map(
        (node) => node.textContent,
      );
    const load = (entries: (typeof a)[]) =>
      act(() => store.dispatch(gitSlice.actions.allReposGitStatusLoaded(entries)));

    load([a, b, workspace]);
    renderSidebar(store);
    expect(order()).toEqual(["Workspace control", "Workspace", "Other"]);
    fireEvent.click(screen.getByTitle("Expand Workspace control"));
    expect(screen.getByTitle("Collapse Workspace control")).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    load([b, workspace, a]);
    expect(order()).toEqual(["Workspace control", "Other", "Workspace"]);
    expect(screen.getByTitle("Collapse Workspace control")).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(store.getState().git.allReposGitStatus.map((entry) => entry.repoRoot)).toEqual([
      "/other/b",
      "/ws",
      "/other/a",
    ]);
    load([workspace, a, b]);
    expect(order()).toEqual(["Workspace control", "Workspace", "Other"]);
    load([b, { ...workspace, files: [] }, a]);
    expect(order()).toEqual(["Other", "Workspace"]);
    load([]);
    expect(order()).toEqual([]);
  });

  it("keeps Sidebar Diff reveal wired to the Files tree", async () => {
    const store = createStore();
    store.dispatch(workspaceSlice.actions.workspaceLoaded({ root: "/ws", epics: [], repos: [] }));
    store.dispatch(workspaceSlice.actions.directoryLoaded({ path: "/ws", entries: [] }));
    store.dispatch(uiPrefsSlice.actions.filesSubtabChanged("sources"));
    store.dispatch({ type: "uiPrefs/sidebarViewChanged", payload: "diff" });
    store.dispatch(
      gitSlice.actions.allReposGitStatusLoaded([
        {
          repoRoot: "/ws",
          branch: "main",
          files: [{ path: "/ws/README.md", repoRelativePath: "README.md", status: "M" }],
        },
      ]),
    );
    renderSidebar(store);
    fireEvent.click(screen.getByRole("button", { name: "Reveal README.md" }));
    await waitFor(() =>
      expect(store.getState().workspace.projectSelectedPath).toBe("/ws/README.md"),
    );
    expect(store.getState().uiPrefs.sidebarView).toBe("project");
    expect(screen.getByRole("tab", { name: "Workspace" })).toHaveAttribute("aria-selected", "true");
  });

  it("keeps loaded diff content visible while a background refresh is running", () => {
    const store = createStore();
    store.dispatch(
      workspaceSlice.actions.workspaceLoaded({
        root: "/ws",
        epics: [],
        repos: [],
      }),
    );
    store.dispatch({ type: "uiPrefs/sidebarViewChanged", payload: "diff" });
    store.dispatch(
      gitSlice.actions.allReposGitStatusLoaded([
        {
          repoRoot: "/ws",
          branch: "main",
          files: [{ path: "/ws/README.md", repoRelativePath: "README.md", status: "M" }],
        },
      ]),
    );
    store.dispatch(gitSlice.actions.allReposGitLoadStarted());

    renderSidebar(store);
    expect(screen.queryByTestId("empty-state")).toBeNull();
    expect(screen.getByText("Refreshing repo diffs…")).toBeDefined();
  });
});
