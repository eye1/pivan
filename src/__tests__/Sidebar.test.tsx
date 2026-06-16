// @ts-nocheck
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { configureStore } from "@reduxjs/toolkit";
import React from "react";
import { renderWithProviders } from "./test-utils";
import { Sidebar } from "../surfaces/Sidebar";
import { tabsSlice } from "../store/slices/tabsSlice";
import { uiPrefsSlice } from "../store/slices/uiPrefsSlice";
import { harnessSlice } from "../store/slices/harnessSlice";
import { sessionsSlice } from "../store/slices/sessionsSlice";
import { gitSlice } from "../store/slices/gitSlice";
import { workspaceSlice } from "../store/slices/workspaceSlice";
import { selectionSlice } from "../store/slices/selectionSlice";

const { mockRequestHarnessGitCleanup } = vi.hoisted(() => ({
  mockRequestHarnessGitCleanup: vi.fn(),
}));

// Stub out child components and hooks that depend on Tauri
vi.mock("../components/ProjectTreePanel", () => ({
  FileSearchResults: () => null,
  ProjectTreePanel: () => null,
}));

vi.mock("../hooks/useCommitAndPushAction", () => ({
  useCommitAndPushAction: () => ({
    isCommittingAll: false,
    commitNotice: null,
    handleCommitAndPushAll: vi.fn(),
  }),
}));

vi.mock("../store/thunks/gitThunks", () => ({
  commitAndPushRepo: vi.fn((path: string) => ({
    type: "git/commitAndPushRepo/mock",
    payload: path,
  })),
  loadAllGitStatus: vi.fn(() => ({ type: "git/loadAllStatus/mock" })),
}));

vi.mock("../store/harnessGitCleanupScheduler", () => ({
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

vi.mock("../parsers", () => ({
  computeEpicProgressPercent: vi.fn(() => 0),
  filterVisibleTasks: vi.fn(() => 1),
  isCompletedEpic: vi.fn(() => false),
  isNewGitStatus: vi.fn(() => false),
  isOngoingEpic: vi.fn((e: any) => !e.initiative),
  buildProjectTree: vi.fn(() => []),
}));

vi.mock("../components/DiffFileListItem", () => ({
  DiffFileListItem: () => null,
}));

vi.mock("../components/EpicTaskGroup", () => ({
  EpicTaskGroup: () => null,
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

  it("renders the three tab buttons with shortcut hints", () => {
    renderSidebar();
    const taskElements = screen.getAllByText("Tasks");
    const fileElements = screen.getAllByText("Files");
    const diffElements = screen.getAllByText("Diff");
    expect(taskElements.length).toBeGreaterThanOrEqual(1);
    expect(fileElements.length).toBeGreaterThanOrEqual(1);
    expect(diffElements.length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole("button", { name: "Tasks" }).getAttribute("title")).toBe("Tasks (⌘1)");
    expect(screen.getByRole("button", { name: "Files" }).getAttribute("title")).toBe("Files (⌘2)");
    expect(screen.getByRole("button", { name: "Diff" }).getAttribute("title")).toBe("Diff (⌘3)");
    expect(screen.getByText("⌘1")).toBeDefined();
    expect(screen.getByText("⌘2")).toBeDefined();
    expect(screen.getByText("⌘3")).toBeDefined();
  });

  it("renders task surface when sidebarView is tasks and workspace is available", () => {
    renderSidebar();
    const taskElements = screen.getAllByText("Tasks");
    expect(taskElements.length).toBeGreaterThanOrEqual(1);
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

    fireEvent.click(screen.getByRole("button", { name: "Diff" }));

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
    expect(screen.getByLabelText("Expand all repos")).toBeDefined();
    fireEvent.click(screen.getByLabelText("Expand all repos"));
    expect(screen.getByLabelText("Collapse all repos")).toBeDefined();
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
