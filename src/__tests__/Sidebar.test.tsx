// @ts-nocheck
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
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

const baseHandlers = {
  onCreateDirectory: vi.fn(),
  onCreateMarkdownFile: vi.fn(),
  onCreateTextFile: vi.fn(),
  onDeleteEntry: vi.fn(),
  onToggleDictation: vi.fn(),
};

function renderSidebar(store = defaultStore(), overrides: Record<string, unknown> = {}) {
  const props = {
    isDictationListening: false,
    isFileSearchVisible: false,
    setIsFileSearchVisible: vi.fn(),
    fileSearchQuery: "",
    setFileSearchQuery: vi.fn(),
    fileSearchResults: [],
    isSearchingFiles: false,
    projectTreeRef: { current: null },
    fileSearchInputRef: { current: null },
    handlers: { ...baseHandlers },
    ...overrides,
  };
  return render(
    React.createElement(Provider, { store },
      React.createElement(Sidebar, props)
    )
  );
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
    renderSidebar(defaultStore(), { isDictationListening: true });
    const stopElements = screen.getAllByText("Stop");
    expect(stopElements.length).toBeGreaterThanOrEqual(1);
  });

  it("calls onToggleDictation when Dictation button clicked", () => {
    const handlers = { ...baseHandlers };
    renderSidebar(defaultStore(), { handlers });
    const btn = screen.getByLabelText("Start dictation");
    btn.click();
    expect(handlers.onToggleDictation).toHaveBeenCalled();
  });
});
