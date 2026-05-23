// @ts-nocheck
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { Provider } from "react-redux";
import { configureStore } from "@reduxjs/toolkit";
import React from "react";
import { EditorArea } from "../surfaces/EditorArea";
import type { OpenTab, MarkdownMode } from "../types";
import { tabsSlice } from "../store/slices/tabsSlice";
import { uiPrefsSlice } from "../store/slices/uiPrefsSlice";
import { harnessSlice } from "../store/slices/harnessSlice";
import { sessionsSlice } from "../store/slices/sessionsSlice";
import { gitSlice } from "../store/slices/gitSlice";
import { workspaceSlice } from "../store/slices/workspaceSlice";
import { selectionSlice } from "../store/slices/selectionSlice";
import { recentsSlice } from "../store/slices/recentsSlice";
import { makeProjectFileTab } from "./factories";

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------

function createTestStore(initialState: Record<string, unknown> = {}) {
  return configureStore({
    reducer: {
      tabs: tabsSlice.reducer,
      uiPrefs: uiPrefsSlice.reducer,
      harness: harnessSlice.reducer,
      sessions: sessionsSlice.reducer,
      git: gitSlice.reducer,
      workspace: workspaceSlice.reducer,
      selection: selectionSlice.reducer,
      recents: recentsSlice.reducer,
    },
    preloadedState: initialState as any,
  });
}

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(() => Promise.resolve()),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(() => Promise.resolve(() => {})),
}));

vi.mock("../hooks/useDictation", () => ({
  useDictation: () => ({
    dictationState: { kind: "idle" },
    toggleDictation: vi.fn(),
  }),
}));

vi.mock("@monaco-editor/react", () => ({
  default: () => <div data-testid="mock-editor" />,
  DiffEditor: () => <div data-testid="mock-diff-editor" />,
}));

vi.mock("../surfaces/TaskCockpitPane", () => ({
  TaskCockpitPane: () => <div data-testid="mock-cockpit-pane">Cockpit</div>,
}));

vi.mock("../components/MarkdownPreviewPane", () => ({
  MarkdownPreviewPane: ({ tab }: { tab: OpenTab }) => (
    <div data-testid="mock-markdown-preview">{tab.name}</div>
  ),
}));

vi.mock("../lib/editor", () => ({
  isMarkdownSplitMode: vi.fn(() => false),
  resolveTabMarkdownMode: vi.fn(() => "source" as MarkdownMode),
  shouldRenderMarkdownEditorPane: vi.fn(() => true),
  shouldRenderMarkdownPreviewPane: vi.fn(() => false),
}));

vi.mock("../parsers", () => ({
  findTaskForPath: vi.fn(() => null),
  inferLanguage: vi.fn(() => "typescript"),
  isExternalUrl: vi.fn(() => false),
  resolveMarkdownPath: vi.fn(() => null),
}));

vi.mock("../utils", () => ({
  relativeTime: vi.fn(() => "1m ago"),
}));

vi.mock("../lib/cockpit", () => ({
  agentDiffKey: vi.fn(() => "agent-diff-key"),
  agentDiffModelPaths: vi.fn(() => ({ originalModelPath: "orig", modifiedModelPath: "mod" })),
  gitDiffKey: vi.fn(() => "git-diff-key"),
  gitDiffModelPaths: vi.fn(() => ({ originalModelPath: "orig", modifiedModelPath: "mod" })),
  DIFF_WINDOW_SIZE: 5,
}));

vi.mock("../lib/format", () => ({
  formatError: vi.fn(() => "mock error"),
}));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function renderEditorArea(store = createTestStore()) {
  const setIsWhatsLeftExpanded = vi.fn();
  return {
    ...render(
      React.createElement(
        Provider,
        { store },
        React.createElement(EditorArea, {
          isWhatsLeftExpanded: false,
          setIsWhatsLeftExpanded,
        }),
      ),
    ),
    store,
  };
}

function makeTabStoreState(tabs: OpenTab[], activeTabId: string | null = null) {
  const byId: Record<string, OpenTab> = {};
  for (const tab of tabs) {
    byId[tab.id] = tab;
  }
  return {
    tabs: {
      byId,
      order: tabs.map((t) => t.id),
      activeTabId: activeTabId ?? tabs[0]?.id ?? null,
      markdownModeByTabId: {},
      cockpitVisible: false,
    },
    uiPrefs: {
      sidebarView: "tasks",
      sidebarWidth: 280,
      terminalHeight: 250,
      hideDone: false,
      isCockpitRailExpanded: false,
      activeCockpitRailPanel: "checklist",
      cockpitRailWidth: 280,
      autoCommitEnabled: false,
      workspaceError: null,
      sidebarHidden: false,
      cockpitVisible: false,
    },
    harness: {
      liveTerminalSessionId: null,
      sessionStatuses: {},
      sessionActivity: {},
      piRpcSessionIds: [],
      piRpcSessionIdByBridgeId: {},
      lastTaskActivatedAt: null,
    },
    sessions: { byId: {} },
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
      summary: null,
      directoryEntries: {},
      expandedPaths: [],
      loadingDirectories: [],
    },
    selection: {
      selectedEpicId: null,
      selectedTaskPath: null,
      browsedTaskPath: null,
      highlightedTaskPath: null,
      browsedTaskScope: null,
    },
  };
}

// ---------------------------------------------------------------------------
// EditorArea component tests
// ---------------------------------------------------------------------------

describe("EditorArea component", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders empty welcome state when no tabs", () => {
    const store = createTestStore(makeTabStoreState([]));
    renderEditorArea(store);
    expect(screen.getByText("Welcome")).toBeDefined();
  });

  it("renders project-file tab with editor", () => {
    const tab = makeProjectFileTab({ content: "console.log('hi');", language: "javascript" });
    const store = createTestStore(makeTabStoreState([tab], tab.id));
    renderEditorArea(store);
    expect(screen.getByText(tab.name)).toBeDefined();
  });

  it("renders cockpit pane for live-cockpit tabs", () => {
    const cockpitTab = {
      ...makeProjectFileTab(),
      id: "task-cockpit:live",
      kind: "live-cockpit" as const,
      name: "Live",
      isReadOnly: true,
    };
    const store = createTestStore(makeTabStoreState([cockpitTab], cockpitTab.id));
    renderEditorArea(store);
    expect(screen.getByTestId("mock-cockpit-pane")).toBeDefined();
  });

  // T083 — tab strip replaced with breadcrumb; all tabs live in DOM
  it("renders breadcrumb with active file name", () => {
    const tab = makeProjectFileTab({ id: "tab-1", name: "file1.ts" });
    const store = createTestStore(makeTabStoreState([tab], tab.id));
    renderEditorArea(store);
    expect(screen.getByText("file1.ts")).toBeDefined();
  });

  it("keeps all open tabs in DOM (T083 — tabs stay mounted)", () => {
    const tab1 = makeProjectFileTab({ id: "tab-1", name: "file1.ts", path: "/ws/file1.ts" });
    const tab2 = makeProjectFileTab({ id: "tab-2", name: "file2.md", path: "/ws/file2.md" });
    const store = createTestStore(makeTabStoreState([tab1, tab2], tab1.id));
    const { container } = renderEditorArea(store);
    // Breadcrumb shows active tab name only
    expect(screen.getByText("file1.ts")).toBeDefined();
    // Both tab-panel-inner divs exist in DOM (one active, one inactive)
    const panels = container.querySelectorAll(".tab-panel-inner");
    expect(panels).toHaveLength(2);
    expect(panels[0].className).toContain("is-active");
    expect(panels[1].className).toContain("is-inactive");
  });
});
