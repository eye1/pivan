// @ts-nocheck
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { Provider } from "react-redux";
import { configureStore } from "@reduxjs/toolkit";
import React from "react";
import { Sidebar } from "../surfaces/Sidebar";
import { tabsSlice } from "../store/slices/tabsSlice";
import { uiPrefsSlice } from "../store/slices/uiPrefsSlice";
import { harnessSlice } from "../store/slices/harnessSlice";
import { sessionsSlice } from "../store/slices/sessionsSlice";
import { gitSlice } from "../store/slices/gitSlice";
import { workspaceSlice } from "../store/slices/workspaceSlice";
import { selectionSlice } from "../store/slices/selectionSlice";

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
  commitAndPushRepo: vi.fn((path: string) => ({ type: "git/commitAndPushRepo/mock", payload: path })),
  loadAllGitStatus: vi.fn(() => ({ type: "git/loadAllStatus/mock" })),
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

const mockDictationState = { dictationState: { kind: "idle" as const }, toggleDictation: vi.fn() };
vi.mock("../hooks/useDictation", () => ({
  useDictation: () => mockDictationState,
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
  return render(React.createElement(Provider, { store }, React.createElement(Sidebar, props)));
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

  it("renders the three tab buttons", () => {
    renderSidebar();
    const taskElements = screen.getAllByText("Tasks");
    const fileElements = screen.getAllByText("Files");
    const diffElements = screen.getAllByText("Diff");
    expect(taskElements.length).toBeGreaterThanOrEqual(1);
    expect(fileElements.length).toBeGreaterThanOrEqual(1);
    expect(diffElements.length).toBeGreaterThanOrEqual(1);
  });

  it("renders Cockpit button", () => {
    renderSidebar();
    const cockpitElements = screen.getAllByText("Cockpit");
    expect(cockpitElements.length).toBeGreaterThanOrEqual(1);
  });

  it("renders task surface when sidebarView is tasks and workspace is available", () => {
    renderSidebar();
    const taskElements = screen.getAllByText("Tasks");
    expect(taskElements.length).toBeGreaterThanOrEqual(1);
  });

  it("renders Dictation button when idle", () => {
    renderSidebar();
    const dictateElements = screen.getAllByText("Dictate");
    expect(dictateElements.length).toBeGreaterThanOrEqual(1);
  });

  it("renders Dictation button as Stop when listening", () => {
    mockDictationState.dictationState = { kind: "listening" };
    renderSidebar();
    const stopElements = screen.getAllByText("Stop");
    expect(stopElements.length).toBeGreaterThanOrEqual(1);
    mockDictationState.dictationState = { kind: "idle" };
  });

  it("calls onToggleDictation when Dictation button clicked", () => {
    const toggleFn = vi.fn();
    mockDictationState.toggleDictation = toggleFn;
    renderSidebar();
    const btn = screen.getByLabelText("Start dictation");
    btn.click();
    expect(toggleFn).toHaveBeenCalled();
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
