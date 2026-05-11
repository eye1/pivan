// @ts-nocheck
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { Provider } from "react-redux";
import { configureStore } from "@reduxjs/toolkit";
import React from "react";
import { EditorArea } from "../surfaces/EditorArea";
import type { OpenTab, AgentStatus, MarkdownMode, SidebarView } from "../types";
import { tabsSlice } from "../store/slices/tabsSlice";
import { uiPrefsSlice } from "../store/slices/uiPrefsSlice";
import { harnessSlice } from "../store/slices/harnessSlice";
import { sessionsSlice } from "../store/slices/sessionsSlice";
import { makeProjectFileTab } from "./factories";

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------

function createTestStore() {
  return configureStore({
    reducer: {
      tabs: tabsSlice.reducer,
      uiPrefs: uiPrefsSlice.reducer,
      harness: harnessSlice.reducer,
      sessions: sessionsSlice.reducer,
    },
  });
}

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

vi.mock("@monaco-editor/react", () => ({
  default: () => <div data-testid="mock-editor" />,
  DiffEditor: () => <div data-testid="mock-diff-editor" />,
}));

vi.mock("../surfaces/TaskCockpitPane", () => ({
  TaskCockpitPane: () => <div data-testid="mock-cockpit-pane">Cockpit</div>,
}));

vi.mock("../components/MarkdownPreviewPane", () => ({
  MarkdownPreviewPane: ({ tab }: { tab: OpenTab }) => <div data-testid="mock-markdown-preview">{tab.name}</div>,
}));



vi.mock("../lib/markdownTabRender", () => ({
  isMarkdownSplitMode: vi.fn(() => false),
  resolveTabMarkdownMode: vi.fn(() => "source" as MarkdownMode),
  shouldRenderMarkdownEditorPane: vi.fn(() => true),
  shouldRenderMarkdownPreviewPane: vi.fn(() => false),
}));

vi.mock("../parsers", () => ({
  findTaskForPath: vi.fn(() => null),
  inferLanguage: vi.fn(() => "typescript"),
}));

vi.mock("../utils", () => ({
  relativeTime: vi.fn(() => "1m ago"),
}));

vi.mock("../lib/diffModelPaths", () => ({
  agentDiffKey: vi.fn(() => "agent-diff-key"),
  agentDiffModelPaths: vi.fn(() => ({ originalModelPath: "orig", modifiedModelPath: "mod" })),
  gitDiffKey: vi.fn(() => "git-diff-key"),
  gitDiffModelPaths: vi.fn(() => ({ originalModelPath: "orig", modifiedModelPath: "mod" })),
  DIFF_WINDOW_SIZE: 5,
}));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const noop = () => {};
type EditorHandlers = Parameters<typeof EditorArea>[0]["handlers"];

const defaultHandlers: EditorHandlers = {
  onMarkdownLinkClick: vi.fn(),
  onCloseTab: vi.fn(),
  onSelectTab: vi.fn(),
  onOpenTaskArtifact: vi.fn(),
  onRevealTask: vi.fn(),
  onOpenFile: vi.fn().mockResolvedValue(undefined),
  onRefreshTab: vi.fn(),
};

function renderEditorArea(overrides: Partial<Parameters<typeof EditorArea>[0]> = {}) {
  const store = createTestStore();
  return render(
    React.createElement(Provider, { store },
      React.createElement(EditorArea, {
        sidebarView: "tasks" as SidebarView,
        openTabs: [],
        activeTabId: null,
        activeTab: undefined,
        markdownModes: {},
        isWhatsLeftExpanded: false,
        setIsWhatsLeftExpanded: noop,
        isCockpitRailExpanded: false,
        setIsCockpitRailExpanded: noop,
        activeCockpitRailPanel: "checklist",
        setActiveCockpitRailPanel: noop,
        cockpitRailWidth: 280,
        setCockpitRailWidth: noop,
        selectedDiffPath: null,
        diffOriginalContent: null,
        diffModifiedContent: null,
        diffNotice: null,
        isLoadingDiff: false,
        workspace: null,
        editingNowPath: null,
        turns: [],
        autoCommitEnabled: false,
        liveAgentStatus: "unknown" as AgentStatus,
        liveDiffAvailable: false,
        liveDiffEnabled: false,
        onToggleAutoCommit: noop,
        onToggleLiveDiff: noop,
        cockpitDiffSelection: null,
        onSetCockpitDiffSelection: noop,
        onRevealFile: noop,
        onOpenAgentDiffTab: noop,
        onUpdateAgentDiffTab: noop,
        commentsForLiveSession: [],
        commentsForSelectedTurn: () => [],
        overallForTurn: () => "",
        setOverallForTurn: noop,
        addCommentForSession: noop,
        updateCommentForSession: noop,
        deleteCommentForSession: noop,
        clearTurnCommentsForSession: noop,
        liveTerminalSessionId: null,
        handlers: defaultHandlers,
        ...overrides,
      })
    )
  );
}

// ---------------------------------------------------------------------------
// EditorArea component tests
// ---------------------------------------------------------------------------

describe("EditorArea component", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders empty welcome state when no tabs", () => {
    renderEditorArea();
    expect(screen.getByText("Welcome")).toBeDefined();
  });

  it("renders project-file tab with editor", () => {
    const tab = makeProjectFileTab({ content: "console.log('hi');", language: "javascript" });
    renderEditorArea({
      openTabs: [tab],
      activeTabId: tab.id,
      activeTab: tab,
    });
    expect(screen.getByText(tab.name)).toBeDefined();
  });

  it("renders cockpit pane for live-cockpit tabs", () => {
    const cockpitTab = {
      ...makeProjectFileTab(),
      id: "task-cockpit:live",
      kind: "live-cockpit" as const,
      name: "Live",
      cockpitTaskPath: "/ws/epics/E0007/T048",
      cockpitChecklistPath: "/ws/epics/E0007/T048/checklist.md",
      cockpitChecklistContent: "checklist content",
      isReadOnly: true,
    };
    renderEditorArea({
      openTabs: [cockpitTab],
      activeTabId: cockpitTab.id,
      activeTab: cockpitTab,
    });
    expect(screen.getByTestId("mock-cockpit-pane")).toBeDefined();
  });

  it("calls onCloseTab when close button clicked", () => {
    const tab = makeProjectFileTab();
    const onCloseTab = vi.fn();
    renderEditorArea({
      openTabs: [tab],
      activeTabId: tab.id,
      activeTab: tab,
      handlers: { ...defaultHandlers, onCloseTab },
    });
    const closeBtn = screen.getByText("×");
    closeBtn.click();
    expect(onCloseTab).toHaveBeenCalledWith(tab.id);
  });

  it("renders tab strip with all open tabs", () => {
    const tab1 = makeProjectFileTab({ id: "tab-1", name: "file1.ts" });
    const tab2 = makeProjectFileTab({ id: "tab-2", name: "file2.md" });
    renderEditorArea({
      openTabs: [tab1, tab2],
      activeTabId: tab1.id,
      activeTab: tab1,
    });
    expect(screen.getByText("file1.ts")).toBeDefined();
    expect(screen.getByText("file2.md")).toBeDefined();
  });
});
