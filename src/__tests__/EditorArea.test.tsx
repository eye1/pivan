import { assert, describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { combineReducers, configureStore } from "@reduxjs/toolkit";
import React from "react";
import { openIndicatorDetails, renderWithProviders } from "./test-utils";
import { chartLatest, chartPoints, resetMemoryChartMock } from "./factories/memoryChartMock";
vi.mock("echarts/core", async () => (await import("./factories/memoryChartMock")).echartsCoreMock);
import { EditorArea } from "../surfaces/EditorArea";
import { useEditorKanban } from "../app/hooks/useEditorKanban";
import { NewPiSessionModeDialog } from "../features/session-launch/ui/NewPiSessionModeDialog";
import type { GitRepoStatus } from "../shared/git";
import type { OpenTab, MarkdownMode } from "../shared/editorTabs";
import type { LogTailSnapshot } from "../shared/logTail";
import { LIVE_COCKPIT_TAB_ID } from "../shared/editorTabs";
import {
  tabsSlice,
  tabOpened,
  userTabActivated,
  userTabClosed,
  gitDiffTabOpened,
  logPreviewOpened,
  logAutoRefreshChanged,
} from "../features/editor/state/tabsSlice";
import { uiPrefsSlice, type CockpitRailPanel } from "../store/slices/uiPrefsSlice";
import { harnessSlice } from "../store/slices/harnessSlice";
import { usePiSessionShell } from "../features/session-launch/hooks/usePiSessionShell";
import { sessionsSlice } from "../store/slices/sessionsSlice";
import { gitSlice } from "../features/git/state/gitSlice";
import { workspaceSlice, workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { makeWorkspaceSummary } from "./factories/workspace";
import { selectionSlice } from "../features/workspace/state/selectionSlice";
import { recentsSlice } from "../features/editor/state/recentsSlice";
import { ciMonitorSlice } from "../features/monitoring/state/ciMonitorSlice";
import { backgroundTaskJobsSlice } from "../features/kanban/state/backgroundTaskJobsSlice";
import {
  remoteCiMonitorSlice,
  remoteCiMonitorSnapshotReceived,
} from "../features/monitoring/state/remoteCiMonitorSlice";
import { branchSnapshot, protectedBranch } from "./factories/branchHealth";
import { piRpcSlice } from "../features/session-interaction/state/piRpcSlice";
import {
  makeEpicSummary,
  makeProjectFileTab,
  makeWorkspaceCiMonitorRecord,
} from "./factories/index";
import { memorySnapshot } from "./factories/memorySnapshot";
import { findTaskForPath } from "../features/workspace/model/project-tree";

const shell = await vi.hoisted(async () => {
  const { createPiSessionShellMock } = await import("./factories/piSessionShellMocks");
  return createPiSessionShellMock({ openPiSession: () => "pi-session-test" });
});
const { openPiSession: mockOpenPiSession } = shell.value;

const {
  mockRequestHarnessGitCleanup,
  mockKanbanFilterToggle,
  mockCiIndicatorOpenUrl,
  mockTauriInvoke,
  mockTauriEventHandlers,
  mockReadBundledPromptTemplate,
} = vi.hoisted(() => {
  const contentById: Record<string, string> = {
    "guided-create-task": "{{launchContextBlock}}\n{{workspaceContext}}\n{{inputContextBlock}}",
    "epic-assistant":
      "Pivan epic assistant focused on {{epicId}} — {{epicSlug}}. Use this session primarily as an advisory and operational companion.\n\nTask-creation decision order:\nOperational/read-only requests do not imply or authorize task creation. Do not create task files while waiting for that answer. Do not bypass ticket boundaries.\nRead {{epicPath}}/epic.md and {{reposPath}}. {{epicStatus}} {{workspaceRoot}}",
    "harness-sync-repair": "Pivan harness-sync repair Pi session\n{{diagnosticsBlock}}",
    "local-harness-check-repair":
      "Pivan local harness Check repair Pi session\n{{diagnosticsBlock}}",
  };
  return {
    mockRequestHarnessGitCleanup: vi.fn(),
    mockKanbanFilterToggle: vi.fn(),
    mockCiIndicatorOpenUrl: vi.fn(() => Promise.resolve()),
    mockTauriInvoke: vi.fn(),
    mockTauriEventHandlers: {} as Record<string, (event: { payload: unknown }) => void>,
    mockReadBundledPromptTemplate: vi.fn(async (id: string) => ({
      id,
      relativePath: `.agents/prompts/${id}.md`,
      path: `/ws/.agents/prompts/${id}.md`,
      content: contentById[id] ?? "{{diagnosticsBlock}}",
    })),
  };
});

const editorReducer = combineReducers({
  tabs: tabsSlice.reducer,
  uiPrefs: uiPrefsSlice.reducer,
  harness: harnessSlice.reducer,
  sessions: sessionsSlice.reducer,
  git: gitSlice.reducer,
  workspace: workspaceSlice.reducer,
  selection: selectionSlice.reducer,
  recents: recentsSlice.reducer,
  ciMonitor: ciMonitorSlice.reducer,
  remoteCiMonitor: remoteCiMonitorSlice.reducer,
  backgroundTaskJobs: backgroundTaskJobsSlice.reducer,
  piRpc: piRpcSlice.reducer,
});
type EditorState = ReturnType<typeof editorReducer>;
type FixtureRailPanel = CockpitRailPanel | "diff";
type FixtureState = {
  [K in Exclude<keyof EditorState, "sessions" | "uiPrefs">]?: Partial<EditorState[K]>;
} & {
  sessions?: { byId: Record<number, Partial<EditorState["sessions"]["byId"][number]>> };
  uiPrefs?: Partial<Omit<EditorState["uiPrefs"], "activeCockpitRailPanel">> & {
    activeCockpitRailPanel?: FixtureRailPanel;
  };
};

function createTestStore(initialState: FixtureState = {}) {
  return configureStore({
    reducer: editorReducer,
    preloadedState: initialState as Partial<EditorState>,
  });
}

function workspaceCiState(overrides: Partial<EditorState["ciMonitor"]>): EditorState["ciMonitor"] {
  return { ...ciMonitorSlice.getInitialState(), ...overrides };
}

function harnessSyncFailureState() {
  const state = makeTabStoreState([]);
  state.workspace.summary = makeWorkspaceSummary();
  state.git.allReposGitStatus = [harnessGitStatus()];
  return state;
}

function localCheckFailureState() {
  const state = makeTabStoreState([]);
  state.workspace.summary = makeWorkspaceSummary();
  state.ciMonitor = workspaceCiState({
    workspaceHealth: makeWorkspaceCiMonitorRecord({
      source: "local-harness",
      repository: null,
      branch: "selected workspace",
      state: "failed",
      summary: "Local harness checks failed: Harness validation",
      checkedAt: "2026-07-07T10:16:00Z",
      runId: null,
      runName: "Local harness checks",
      runUrl: null,
      headSha: null,
      failingChecks: [
        {
          name: "Harness validation",
          status: "completed",
          conclusion: "failure",
          detailsUrl: null,
        },
      ],
      error: "INDEX audit failed",
    }),
    inFlight: true,
    lastSweepAt: "2026-07-07T10:15:00Z",
  });
  return state;
}

function currentTauriHandler() {
  const handler = mockTauriInvoke.getMockImplementation();
  assert(handler, "A default Tauri mock must be installed before overriding it");
  return handler;
}

async function openNewSession() {
  fireEvent.click(screen.getByTitle("New AI Session (⌘⇧N)"));
  return screen.findByRole("dialog", { name: "New AI Session" });
}

async function openResume() {
  const dialog = await openNewSession();
  fireEvent.click(within(dialog).getByRole("radio", { name: /Resume existing session/ }));
  return dialog;
}

function firstLaunchOptions() {
  const options = mockOpenPiSession.mock.calls[0]?.[0];
  assert(options, "Expected launch options in the first Pi session call");
  return options;
}

vi.mock("@tauri-apps/api/core", () => ({
  invoke: mockTauriInvoke,
}));
vi.mock("../services/window", () => ({ isWindowDisplayed: async () => true }));

vi.mock("@tauri-apps/plugin-opener", () => ({
  openUrl: mockCiIndicatorOpenUrl,
}));

vi.mock("../services/promptTemplates", () => ({
  readBundledPromptTemplate: mockReadBundledPromptTemplate,
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn((eventName: string, handler: (event: { payload: unknown }) => void) => {
    mockTauriEventHandlers[eventName] = handler;
    return Promise.resolve(() => {
      delete mockTauriEventHandlers[eventName];
    });
  }),
}));

vi.mock("@monaco-editor/react", () => ({
  default: () => <div data-testid="mock-editor" />,
}));

vi.mock("../shared/ui/ReadOnlyDiffViewer", async (importOriginal) => {
  const { ReadOnlyDiffViewer: RealDiffViewer } =
    await importOriginal<typeof import("../shared/ui/ReadOnlyDiffViewer")>();
  return {
    ReadOnlyDiffViewer: (props: {
      original: string;
      modified: string;
      splitView?: boolean;
      testId?: string;
      enableSyntaxHighlight?: boolean;
      syntaxHighlightLanguage?: string;
    }) => (
      <div
        data-testid={props.testId ?? "mock-read-only-diff-viewer"}
        data-original={props.original}
        data-modified={props.modified}
        data-split-view={String(props.splitView)}
        data-enable-syntax-highlight={String(props.enableSyntaxHighlight)}
        data-syntax-highlight-language={props.syntaxHighlightLanguage ?? ""}
      >
        <RealDiffViewer {...props} testId="real-diff-content" />
      </div>
    ),
  };
});

vi.mock("../features/cockpit/ui/TaskCockpitPane", () => ({
  TaskCockpitPane: () => <div data-testid="mock-cockpit-pane">Cockpit</div>,
}));

vi.mock("../features/session-launch/hooks/usePiSessionShell", () => ({
  usePiSessionShell: vi.fn(() => shell.value),
}));

vi.mock("../features/kanban/ui/KanbanBoardPane", async () => {
  const React = await vi.importActual<typeof import("react")>("react");

  return {
    KanbanBoardPane: ({
      onFilterToolbarStateChange,
    }: {
      onFilterToolbarStateChange?: (
        state: { filtersCollapsed: boolean; toggleFilters: () => void } | null,
      ) => void;
    }) => {
      const [filtersCollapsed, setFiltersCollapsed] = React.useState(true);
      const toggleFilters = React.useCallback(() => {
        mockKanbanFilterToggle();
        setFiltersCollapsed((collapsed) => !collapsed);
      }, []);

      React.useEffect(() => {
        onFilterToolbarStateChange?.({ filtersCollapsed, toggleFilters });
        return () => onFilterToolbarStateChange?.(null);
      }, [filtersCollapsed, onFilterToolbarStateChange, toggleFilters]);

      return (
        <div data-testid="mock-kanban-board">
          Kanban board
          {!filtersCollapsed ? (
            <div id="kanban-filter-panel" data-testid="mock-kanban-filter-panel">
              Mock filters
            </div>
          ) : null}
        </div>
      );
    },
  };
});

vi.mock("../features/editor/ui/MarkdownPreviewPane", () => ({
  MarkdownPreviewPane: ({ tab }: { tab: OpenTab }) => (
    <div data-testid="mock-markdown-preview">{tab.name}</div>
  ),
}));

vi.mock("../features/editor/domain/tabView", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../features/editor/domain/tabView")>()),
  resolveTabMarkdownMode: vi.fn(() => "source" as MarkdownMode),
  shouldRenderMarkdownEditorPane: vi.fn(() => true),
  shouldRenderMarkdownPreviewPane: vi.fn(() => false),
}));

vi.mock("../features/workspace/model/project-tree", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../features/workspace/model/project-tree")>()),
  findTaskForPath: vi.fn(() => null),
}));
vi.mock("../parsers/path-helpers", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../parsers/path-helpers")>()),
  inferLanguage: vi.fn(() => "typescript"),
  isExternalUrl: vi.fn(() => false),
  resolveMarkdownPath: vi.fn(() => null),
}));

vi.mock("../utils", () => ({
  workspaceRelativePath: vi.fn((path: string) => path),
}));

vi.mock("../lib/format", () => ({
  formatError: vi.fn(() => "mock error"),
  formatRelativeTime: vi.fn(() => "just now"),
}));

vi.mock("../features/git/state/explicitCleanup", () => ({
  requestHarnessGitCleanup: mockRequestHarnessGitCleanup,
}));

const WORKSPACE_CI_ERROR_PERSISTENCE_DELAY_MS = 60_000;

function EditorAreaFixture() {
  const kanban = useEditorKanban(true);
  return React.createElement(EditorArea, { kanban });
}

function renderEditorArea(store = createTestStore()) {
  return {
    ...renderWithProviders(React.createElement(EditorAreaFixture), { store }),
    store,
  };
}

function advanceWorkspaceCiDelay(milliseconds = WORKSPACE_CI_ERROR_PERSISTENCE_DELAY_MS) {
  act(() => {
    vi.advanceTimersByTime(milliseconds);
  });
}

function harnessGitStatus(overrides: Partial<GitRepoStatus> = {}): GitRepoStatus {
  return {
    repoRoot: "/ws",
    displayName: "pivan-workspace",
    rootKind: "harness-control",
    rootKindLabel: "Harness control root",
    repoName: "pivan-workspace",
    worktreeName: null,
    branch: "main",
    upstream: "origin/main",
    aheadBy: 0,
    behindBy: 1,
    files: [{ path: "/ws/trace.md", repoRelativePath: "trace.md", status: "M" }],
    ...overrides,
  };
}

type TabStoreFixture = FixtureState & {
  tabs: Partial<EditorState["tabs"]> & Pick<EditorState["tabs"], "byId">;
} & Required<
    Pick<FixtureState, "uiPrefs" | "harness" | "sessions" | "git" | "workspace" | "selection">
  >;

function makeTabStoreState(tabs: OpenTab[], activeTabId: string | null = null): TabStoreFixture {
  const byId: Record<string, OpenTab> = {};
  for (const tab of tabs) {
    byId[tab.id] = tab;
  }
  return {
    tabs: {
      byId,
      order: tabs.map((t) => t.id),
      activeTabId: activeTabId ?? tabs[0]?.id ?? null,
      previousActiveTabId: null,
      markdownModeByTabId: {},
      markdownModeByPath: {},
      editorViewStateByTabId: {},
    },
    uiPrefs: {
      ...uiPrefsSlice.getInitialState(),
      sidebarView: "tasks",
      sidebarWidth: 280,
      hideDone: false,
      activeCockpitRailPanel: "checklist",
      workspaceError: null,
      sidebarHidden: false,
      cockpitVisible: false,
    },
    harness: {
      liveCockpitSessionId: null,
      sessionStatuses: {},
      piRpcSessionIds: [],
      piRpcSessionIdByCockpitId: {},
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
    selection: { ...selectionSlice.getInitialState() },
  };
}

describe("EditorArea component", () => {
  beforeEach(() => {
    resetMemoryChartMock();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
    localStorage.removeItem("pivan.new-session-epic");
    localStorage.removeItem("pivan.memory-indicator-visible");
    vi.clearAllMocks();
    shell.reset();
    vi.mocked(usePiSessionShell).mockReturnValue(shell.value);
    vi.mocked(findTaskForPath).mockReturnValue(null);
    Object.keys(mockTauriEventHandlers).forEach((key) => delete mockTauriEventHandlers[key]);
    mockTauriInvoke.mockImplementation((command: string, args?: Record<string, unknown>) => {
      if (command === "pi_rpc_start_session") return Promise.resolve(42);
      if (command === "pi_rpc_resolve_session_path") return Promise.resolve(args?.sessionPath);
      if (command === "pi_rpc_get_available_models_snapshot")
        return Promise.resolve({ models: [] });
      if (command === "pi_rpc_get_settings_snapshot") {
        return Promise.resolve({
          settings: { thinkingLevels: ["off", "minimal", "low", "medium", "high", "xhigh"] },
        });
      }
      if (command === "pi_rpc_list_sessions_snapshot") return Promise.resolve({ sessions: [] });
      if (command === "read_bundled_prompt_template") {
        const id = String(args?.id ?? "epic-assistant");
        const contentById: Record<string, string> = {
          "guided-create-task":
            "{{launchContextBlock}}\n{{workspaceContext}}\n{{inputContextBlock}}",
          "epic-assistant":
            "Pivan epic assistant focused on {{epicId}} — {{epicSlug}}. Use this session primarily as an advisory and operational companion.\n\nTask-creation decision order:\nOperational/read-only requests do not imply or authorize task creation. Do not create task files while waiting for that answer. Do not bypass ticket boundaries.\nRead {{epicPath}}/epic.md and {{reposPath}}. {{epicStatus}} {{workspaceRoot}}",
          "harness-sync-repair": "Pivan harness-sync repair Pi session\n{{diagnosticsBlock}}",
          "local-harness-check-repair":
            "Pivan local harness Check repair Pi session\n{{diagnosticsBlock}}",
        };
        return Promise.resolve({
          id,
          relativePath: `.agents/prompts/${id}.md`,
          path: `/ws/.agents/prompts/${id}.md`,
          content: contentById[id] ?? "{{diagnosticsBlock}}",
        });
      }
      if (command === "pi_rpc_send_raw" && typeof args?.json === "string") {
        const request = JSON.parse(args.json) as { type: string };
        queueMicrotask(() => {
          mockTauriEventHandlers["pi-rpc:response"]?.({
            payload: {
              sessionId: args.sessionId,
              command: request.type,
              success: true,
              data: {},
            },
          });
        });
      }
      return Promise.resolve();
    });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it("connects saved hidden startup and Settings toggles to the continuously mounted toolbar collector", async () => {
    vi.useFakeTimers();
    localStorage.setItem("pivan.memory-indicator-visible", "false");
    const original = mockTauriInvoke.getMockImplementation()!;
    mockTauriInvoke.mockImplementation((command: string, args?: Record<string, unknown>) => {
      if (command === "get_memory_snapshot") return Promise.resolve(memorySnapshot());
      if (command === "get_pivan_worktree_root_info")
        return Promise.resolve({ root: "/worktrees" });
      return original(command, args);
    });
    const store = createTestStore();
    const { container } = renderEditorArea(store);
    await act(async () => {});
    expect(container.querySelector(".memory-indicator")).toBeNull();
    await act(async () => {
      vi.advanceTimersByTime(60_000);
    });
    fireEvent.click(screen.getByRole("button", { name: "App Settings" }));
    await act(async () => {});
    const toggle = screen.getByRole("checkbox", { name: "Show memory indicator" });
    expect(toggle).not.toBeChecked();
    fireEvent.click(toggle);
    const trigger = container.querySelector(".memory-indicator")!;
    expect(trigger).toHaveTextContent("96M");
    openIndicatorDetails(trigger);
    expect(chartPoints()).toHaveLength(2);
    fireEvent.click(toggle);
    expect(container.querySelector(".memory-indicator")).toBeNull();
    expect(screen.queryByRole("dialog", { name: "Memory details" })).toBeNull();
    fireEvent.click(toggle);
    expect(screen.queryByRole("dialog", { name: "Memory details" })).toBeNull();
    expect(screen.getByRole("button", { name: "Scheduler" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "About Pivan" })).toBeEnabled();
    expect(
      mockTauriInvoke.mock.calls.filter(([command]) => command === "get_memory_snapshot"),
    ).toHaveLength(2);
  });

  it("retains the memory owner and history across editor, Cockpit and Kanban navigation", async () => {
    const original = mockTauriInvoke.getMockImplementation()!;
    mockTauriInvoke.mockImplementation((command: string, args?: Record<string, unknown>) =>
      command === "get_memory_snapshot"
        ? Promise.resolve(memorySnapshot())
        : original(command, args),
    );
    const file = makeProjectFileTab({ id: "memory-file", path: "/ws/README.md" });
    const store = createTestStore(makeTabStoreState([file], file.id));
    const { container } = renderEditorArea(store);
    await act(async () => {});
    const trigger = container.querySelector(".memory-indicator")!;
    openIndicatorDetails(trigger);
    expect(chartLatest()).toBeDefined();
    fireEvent.keyDown(trigger, { key: "Escape" });
    fireEvent.click(screen.getByTitle("Open live cockpit (⌘5)"));
    await act(async () => {});
    fireEvent.click(screen.getByTitle("Open Kanban board (⌘6)"));
    await act(async () => {});
    act(() => store.dispatch(userTabActivated(file.id)));
    expect(container.querySelector(".memory-indicator")).toBe(trigger);
    openIndicatorDetails(trigger);
    expect(chartLatest()).toBeDefined();
    expect(
      mockTauriInvoke.mock.calls.filter(([command]) => command === "get_memory_snapshot"),
    ).toHaveLength(1);
  });

  it.each(["click", "shortcut"])(
    "recalls revisited documents from Cockpit/Kanban via Editor %s",
    (gesture) => {
      const store = createTestStore();
      const a = makeProjectFileTab({ id: "a", name: "a.ts", path: "/ws/a.ts" });
      const b = makeProjectFileTab({ id: "b", name: "b.ts", path: "/source/b.ts" });
      store.dispatch(tabOpened(a));
      store.dispatch(tabOpened(b));
      store.dispatch(userTabActivated(a.id));
      renderEditorArea(store);
      fireEvent.click(screen.getByRole("button", { name: "Open live cockpit" }));
      fireEvent.click(screen.getByRole("button", { name: "Open Kanban board" }));
      if (gesture === "click") fireEvent.click(screen.getByRole("button", { name: "Open Editor" }));
      else fireEvent.keyDown(window, { key: "7", metaKey: true });
      expect(store.getState().tabs.activeTabId).toBe(a.id);
      expect(screen.queryByTestId("mock-kanban-board")).toBeNull();
      expect(screen.getByRole("button", { name: "Open Editor" }).className).toContain(" active");
      expect(screen.getByRole("button", { name: "Open live cockpit" }).className).not.toContain(
        " active",
      );
      expect(screen.getByRole("button", { name: "Open Kanban board" }).className).not.toContain(
        " active",
      );
      act(() => {
        store.dispatch(userTabClosed(a.id));
        store.dispatch(gitDiffTabOpened({ path: "/ws/change.ts" }));
      });
      fireEvent.keyDown(window, { key: "7", metaKey: true });
      expect(store.getState().tabs.activeTabId).toBe(b.id);
      fireEvent.click(screen.getByRole("button", { name: "Open Kanban board" }));
      fireEvent.keyDown(window, { key: "7", metaKey: true });
      expect(screen.queryByTestId("mock-kanban-board")).toBeNull();
      expect(store.getState().tabs.activeTabId).toBe(b.id);
    },
  );

  it("disposes real log refresh behind Kanban, Cockpit, diff and document surfaces without changing tab intent", async () => {
    vi.useFakeTimers();
    const store = createTestStore();
    store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/ws" })));
    const snapshot: LogTailSnapshot = {
      state: "ready",
      path: "/ws/tool.log",
      text: "live",
      size: 4,
      start: 0,
      version: "1",
      omittedPrefix: false,
      message: null,
    };
    const previousInvoke = currentTauriHandler();
    mockTauriInvoke.mockImplementation((command, args) =>
      command === "read_log_tail" ? Promise.resolve(snapshot) : previousInvoke(command, args),
    );
    store.dispatch(logPreviewOpened({ workspace: "/ws", lifetime: "composition", snapshot }));
    const id = store.getState().tabs.activeTabId!;
    const rendered = renderEditorArea(store);
    const flush = async () => {
      for (let i = 0; i < 20; i++) await Promise.resolve();
    };
    const reads = () =>
      mockTauriInvoke.mock.calls.filter(([name]) => name === "read_log_tail").length;
    await act(flush);
    expect(reads()).toBe(1);
    const hidePreviewActions: Array<() => void> = [
      () => fireEvent.click(screen.getByRole("button", { name: "Open Kanban board" })),
      () => fireEvent.click(screen.getByRole("button", { name: "Open live cockpit" })),
      () => store.dispatch(gitDiffTabOpened({ path: "/ws/change.ts" })),
      () =>
        store.dispatch(tabOpened(makeProjectFileTab({ id: "neighbor", path: "/ws/readme.md" }))),
    ];
    for (const hide of hidePreviewActions) {
      act(hide);
      expect(screen.queryByRole("region", { name: "Log text" })).toBeNull();
      const before = reads();
      await act(async () => vi.advanceTimersByTimeAsync(5000));
      expect(reads()).toBe(before);
      if (store.getState().tabs.documentViewHistory[0] === id)
        fireEvent.click(screen.getByRole("button", { name: "Open Editor" }));
      else act(() => store.dispatch(userTabActivated(id)));
      await act(flush);
      expect(reads()).toBe(before + 1);
      expect(screen.getByRole("checkbox", { name: "Auto-refresh" })).toBeChecked();
    }
    act(() => store.dispatch(logAutoRefreshChanged({ tabId: id, enabled: false })));
    const before = reads();
    fireEvent.click(screen.getByRole("button", { name: "Open Kanban board" }));
    fireEvent.keyDown(window, { key: "7", metaKey: true });
    await act(async () => vi.advanceTimersByTimeAsync(5000));
    expect(reads()).toBe(before);
    expect(screen.getByRole("checkbox", { name: "Auto-refresh" })).not.toBeChecked();
    rendered.unmount();
  });

  it.each(["click", "shortcut"])(
    "recalls a log via %s, then falls back to an image, artifact and empty without replacing tabs",
    (gesture) => {
      const store = createTestStore();
      store.dispatch(workspaceLoaded(makeWorkspaceSummary()));
      const artifact = {
        ...makeProjectFileTab({ id: "artifact", name: "plan.md" }),
        kind: "task-artifact" as const,
        isReadOnly: true,
      };
      const image = makeProjectFileTab({
        id: "image",
        name: "sample.png",
        isImage: true,
        isReadOnly: true,
        imageUrl: "data:image/png;base64,abc",
      });
      store.dispatch(tabOpened(artifact));
      store.dispatch(tabOpened(image));
      renderEditorArea(store);
      expect(screen.getByRole("img", { name: image.name })).toBeVisible();
      act(() =>
        store.dispatch(
          logPreviewOpened({
            workspace: "/ws",
            lifetime: "test-log",
            snapshot: {
              state: "ready",
              path: "/ws/tool.log",
              text: "tool output",
              size: 11,
              start: 0,
              version: "1",
              omittedPrefix: false,
              message: null,
            },
          }),
        ),
      );
      const button = (name: string) => screen.getByRole("button", { name });
      const editor = () => button("Open Editor");
      const autoRefresh = { name: "Auto-refresh" };
      const activeId = () => store.getState().tabs.activeTabId;
      const logId = activeId()!;
      const board = "Open Kanban board";
      const cockpit = "Open live cockpit";
      expect(editor()).toHaveAttribute("aria-pressed", "true");
      expect(editor()).toHaveClass("active");
      for (const name of [board, cockpit])
        expect(button(name)).toHaveAttribute("aria-pressed", "false");
      expect(button("Refresh")).toHaveAttribute("title", "Refresh log");
      expect(screen.getByRole("checkbox", autoRefresh)).toBeChecked();
      expect(screen.queryByTitle("Refresh content")).toBeNull();
      fireEvent.click(button(board));
      expect(screen.queryByRole("checkbox", autoRefresh)).toBeNull();
      expect(activeId()).toBe(logId);
      expect(button(board)).toHaveAttribute("aria-pressed", "true");
      expect(editor()).toHaveAttribute("aria-pressed", "false");
      act(() => store.dispatch(userTabActivated(logId)));
      fireEvent.click(button(cockpit));
      expect(editor()).toHaveAttribute("aria-pressed", "false");
      act(() => store.dispatch(gitDiffTabOpened({ path: "/ws/change.ts" })));
      expect(editor()).toHaveAttribute("aria-pressed", "false");
      act(() => store.dispatch(logAutoRefreshChanged({ tabId: logId, enabled: false })));
      const log = store.getState().tabs.byId[logId];
      const openEditor = () =>
        gesture === "click"
          ? fireEvent.click(editor())
          : fireEvent.keyDown(window, { key: "7", metaKey: true });
      for (const surface of [cockpit, board, board]) {
        fireEvent.click(button(surface));
        const before = store.getState().tabs.activationRequestId;
        openEditor();
        expect(store.getState().tabs.activationRequestId).toBe(before + 1);
        expect(activeId()).toBe(logId);
        expect(store.getState().tabs.byId[logId]).toEqual(log);
        expect(screen.queryByTestId("mock-kanban-board")).toBeNull();
        expect(screen.getByRole("region", { name: "Log text" })).toHaveTextContent("tool output");
        expect(screen.getByRole("checkbox", autoRefresh)).not.toBeChecked();
      }
      for (const tab of [logId, image.id, artifact.id]) {
        act(() => store.dispatch(userTabClosed(tab)));
        openEditor();
        if (tab === logId) expect(screen.getByRole("img", { name: image.name })).toBeVisible();
        if (tab === image.id) {
          expect(activeId()).toBe(artifact.id);
          expect(store.getState().tabs.byId[artifact.id]).toEqual(artifact);
          expect(editor()).toHaveAttribute("aria-pressed", "true");
        }
        if (tab === artifact.id) expect(screen.getByText("No file to view")).toBeVisible();
        expect(screen.queryByRole("checkbox", autoRefresh)).toBeNull();
      }
    },
  );

  it("opens explicit empty Editor without Cockpit fallback and leaves normally", () => {
    const store = createTestStore();
    renderEditorArea(store);
    expect(screen.getByTestId("mock-kanban-board")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Open live cockpit" }));
    fireEvent.keyDown(window, { key: "7", metaKey: true });
    expect(screen.getByText("No file to view")).toBeDefined();
    expect(
      screen.getByText("Open a file from Sidebar Files to edit or view it here."),
    ).toBeDefined();
    expect(screen.queryByTestId("mock-cockpit-pane")).toBeNull();
    expect(screen.getByRole("button", { name: "Open Editor" }).className).toContain(" active");
    fireEvent.keyDown(window, { key: "6", metaKey: true });
    expect(screen.getByTestId("mock-kanban-board")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Open Editor" }));
    expect(screen.getByText("No file to view")).toBeDefined();
    act(() => store.dispatch(tabOpened(makeProjectFileTab())));
    expect(screen.getByTestId("mock-editor")).toBeDefined();
    expect(screen.getByRole("button", { name: "Open Editor" }).className).toContain(" active");
    fireEvent.keyDown(window, { key: "5", metaKey: true });
    expect(screen.getByTestId("mock-cockpit-pane")).toBeDefined();
  });

  it.each([
    {},
    { ctrlKey: true },
    { metaKey: true, ctrlKey: true },
    { metaKey: true, altKey: true },
    { metaKey: true, shiftKey: true },
  ])("rejects modified Editor shortcut %j", (modifiers) => {
    const store = createTestStore();
    renderEditorArea(store);
    fireEvent.keyDown(window, { key: "7", ...modifiers });
    expect(screen.getByTestId("mock-kanban-board")).toBeDefined();
    expect(store.getState().tabs.activeTabId).toBeNull();
  });

  it("renders Kanban board as the default surface when no tabs are open", () => {
    const store = createTestStore(makeTabStoreState([]));
    const { container } = renderEditorArea(store);
    expect(screen.getByTestId("mock-kanban-board")).toBeDefined();
    expect(screen.queryByTestId("mock-cockpit-pane")).toBeNull();
    expect(screen.queryByText("Welcome")).toBeNull();
    expect(container.querySelector(".breadcrumb-filename")?.textContent).toBe("Kanban board");
    expect(container.textContent).not.toContain("projection-only");
  });

  it("keeps cockpit reachable through explicit operator action from the Kanban default", async () => {
    const store = createTestStore(makeTabStoreState([]));
    renderEditorArea(store);

    fireEvent.click(screen.getByTitle("Open live cockpit (⌘5)"));

    await waitFor(() => expect(screen.getByTestId("mock-cockpit-pane")).toBeDefined());
    expect(screen.queryByTestId("mock-kanban-board")).toBeNull();
    expect(store.getState().tabs.activeTabId).toBe("task-cockpit:live");
  });

  it.each(["toolbar", "shortcut", "activation"])(
    "leaves Kanban over active Cockpit via %s",
    async (gesture) => {
      const file = makeProjectFileTab({ name: "notes.md" });
      const state = makeTabStoreState([file], LIVE_COCKPIT_TAB_ID);
      state.tabs.previousActiveTabId = file.id;
      state.uiPrefs.cockpitVisible = true;
      const store = createTestStore(state);
      renderEditorArea(store);
      fireEvent.click(screen.getByTitle("Open Kanban board (⌘6)"));
      expect(screen.getByTestId("mock-kanban-board")).toBeVisible();
      if (gesture === "toolbar") fireEvent.click(screen.getByTitle("Open live cockpit (⌘5)"));
      else if (gesture === "shortcut") fireEvent.keyDown(window, { key: "5", metaKey: true });
      else
        act(() => {
          store.dispatch(userTabActivated(LIVE_COCKPIT_TAB_ID));
        });
      expect(await screen.findByTestId("mock-cockpit-pane")).toBeVisible();
      expect(screen.queryByTestId("mock-kanban-board")).toBeNull();
      expect(store.getState().tabs.activeTabId).toBe(LIVE_COCKPIT_TAB_ID);
      expect(store.getState().uiPrefs.cockpitVisible).toBe(true);
    },
  );

  it("honors a Pi session row's explicit Cockpit activation over a file", async () => {
    const file = makeProjectFileTab({ name: "notes.md" });
    const store = createTestStore(makeTabStoreState([file], file.id));
    renderEditorArea(store);
    act(() => {
      store.dispatch(uiPrefsSlice.actions.cockpitRailPanelSet("session"));
      store.dispatch(uiPrefsSlice.actions.cockpitShown());
      store.dispatch(userTabActivated(LIVE_COCKPIT_TAB_ID));
    });
    expect(await screen.findByTestId("mock-cockpit-pane")).toBeVisible();
    expect(screen.queryByTestId("mock-kanban-board")).toBeNull();
    expect(screen.queryByText(file.name)).toBeNull();
    expect(store.getState().uiPrefs.activeCockpitRailPanel).toBe("session");
    expect(store.getState().tabs.activeTabId).toBe(LIVE_COCKPIT_TAB_ID);
  });

  it("opens cockpit from a normal file tab without restoring the file on repeat", async () => {
    const fileTab = makeProjectFileTab({ id: "project:/ws/notes.md", name: "notes.md" });
    const store = createTestStore(makeTabStoreState([fileTab], fileTab.id));
    renderEditorArea(store);

    fireEvent.click(screen.getByTitle("Open live cockpit (⌘5)"));
    await waitFor(() => expect(screen.getByTestId("mock-cockpit-pane")).toBeDefined());

    fireEvent.click(screen.getByTitle("Open live cockpit (⌘5)"));

    expect(screen.queryByTestId("mock-editor")).toBeNull();
    expect(store.getState().uiPrefs.cockpitVisible).toBe(true);
    expect(store.getState().tabs.activeTabId).toBe(LIVE_COCKPIT_TAB_ID);
  });

  it("keeps an already-visible cockpit visible for repeated toolbar and ⌘5 actions", async () => {
    const fileTab = makeProjectFileTab({ id: "project:/ws/notes.md", name: "notes.md" });
    const state = makeTabStoreState([fileTab], LIVE_COCKPIT_TAB_ID);
    state.tabs.previousActiveTabId = fileTab.id;
    state.uiPrefs.cockpitVisible = true;
    const store = createTestStore(state);
    renderEditorArea(store);

    expect(screen.getByTestId("mock-cockpit-pane")).toBeDefined();

    fireEvent.click(screen.getByTitle("Open live cockpit (⌘5)"));
    fireEvent.keyDown(window, { key: "5", metaKey: true });

    expect(screen.getByTestId("mock-cockpit-pane")).toBeDefined();
    expect(screen.queryByTestId("mock-editor")).toBeNull();
    expect(store.getState().uiPrefs.cockpitVisible).toBe(true);
    expect(store.getState().tabs.activeTabId).toBe(LIVE_COCKPIT_TAB_ID);
  });

  it("keeps cockpit navigation explicit after Kanban opens over cockpit and a normal file tab is activated", async () => {
    const fileTab = makeProjectFileTab({ id: "project:/ws/notes.md", name: "notes.md" });
    const state = makeTabStoreState([fileTab], LIVE_COCKPIT_TAB_ID);
    state.tabs.previousActiveTabId = fileTab.id;
    state.uiPrefs.cockpitVisible = true;
    const store = createTestStore(state);
    renderEditorArea(store);

    fireEvent.click(screen.getByTitle("Open Kanban board (⌘6)"));
    expect(screen.getByTestId("mock-kanban-board")).toBeDefined();

    store.dispatch(userTabActivated(fileTab.id));
    await waitFor(() => expect(screen.getByText("notes.md")).toBeDefined());
    expect(screen.queryByTestId("mock-kanban-board")).toBeNull();

    fireEvent.click(screen.getByTitle("Open live cockpit (⌘5)"));

    await waitFor(() => expect(screen.getByTestId("mock-cockpit-pane")).toBeDefined());
    expect(screen.queryByTestId("mock-kanban-board")).toBeNull();
    expect(store.getState().uiPrefs.cockpitVisible).toBe(true);
    expect(store.getState().tabs.activeTabId).toBe(LIVE_COCKPIT_TAB_ID);
  });

  it("keeps Kanban open when ⌘6 repeats over a file tab", () => {
    const fileTab = makeProjectFileTab({ id: "project:/ws/notes.md", name: "notes.md" });
    const store = createTestStore(makeTabStoreState([fileTab], fileTab.id));
    renderEditorArea(store);

    fireEvent.keyDown(window, { key: "6", metaKey: true });
    expect(screen.getByTestId("mock-kanban-board")).toBeDefined();

    fireEvent.keyDown(window, { key: "6", metaKey: true });

    expect(screen.getByTestId("mock-kanban-board")).toBeDefined();
    expect(screen.queryByTestId("mock-editor")).toBeNull();
    expect(store.getState().tabs.activeTabId).toBe(fileTab.id);
  });

  it("does not trigger Cockpit or Kanban from modified shortcut variants", () => {
    const fileTab = makeProjectFileTab({ id: "project:/ws/notes.md", name: "notes.md" });
    const store = createTestStore(makeTabStoreState([fileTab], fileTab.id));
    renderEditorArea(store);

    const nonShortcuts = [
      { key: "5", ctrlKey: true },
      { key: "6", ctrlKey: true },
      { key: "5", metaKey: true, shiftKey: true },
      { key: "6", metaKey: true, shiftKey: true },
    ];

    for (const shortcut of nonShortcuts) {
      fireEvent.keyDown(window, shortcut);
      expect(screen.queryByTestId("mock-kanban-board")).toBeNull();
      expect(screen.queryByTestId("mock-cockpit-pane")).toBeNull();
      expect(screen.getByTestId("mock-editor")).toBeDefined();
      expect(store.getState().tabs.activeTabId).toBe(fileTab.id);
    }
  });

  it("keeps Kanban open when the toolbar action repeats over a read-only markdown tab", () => {
    const markdownTab = makeProjectFileTab({
      id: "project:/ws/notes.md",
      path: "/ws/notes.md",
      name: "notes.md",
      isMarkdown: true,
      isReadOnly: true,
    });
    const store = createTestStore(makeTabStoreState([markdownTab], markdownTab.id));
    renderEditorArea(store);

    fireEvent.click(screen.getByTitle("Open Kanban board (⌘6)"));
    expect(screen.getByTestId("mock-kanban-board")).toBeDefined();

    fireEvent.click(screen.getByTitle("Open Kanban board (⌘6)"));

    expect(screen.getByTestId("mock-kanban-board")).toBeDefined();
    expect(screen.queryByText("notes.md")).toBeNull();
    expect(store.getState().tabs.activeTabId).toBe(markdownTab.id);
  });

  it("keeps Source and Preview controls available for immutable built-ins without a disk refresh action", () => {
    const tab = {
      ...makeProjectFileTab({
        id: "built-in:skill",
        path: "pivan-bundled://skill.md",
        name: "skill.md",
        isMarkdown: true,
        isReadOnly: true,
      }),
      kind: "built-in" as const,
    };
    const store = createTestStore(makeTabStoreState([tab], tab.id));
    renderEditorArea(store);
    const source = screen.getByRole("button", { name: "source" });
    expect(source).toHaveClass("active");
    expect(screen.getByRole("button", { name: "preview" })).toBeVisible();
    expect(screen.queryByTitle("Refresh content")).toBeNull();
    fireEvent.click(source);
    expect(store.getState().tabs.markdownModeByTabId[tab.id]).toBe("source");
    expect(store.getState().tabs.byId[tab.id].isReadOnly).toBe(true);
  });

  it("renders a decorative vector clock at the adjacent Settings icon size", () => {
    const store = createTestStore(makeTabStoreState([]));
    renderEditorArea(store);

    const scheduler = screen.getByRole("button", { name: "Scheduler" });
    const clock = scheduler.querySelector("svg");
    const settingsIcon = screen.getByRole("button", { name: "App Settings" }).querySelector("svg");

    expect(scheduler).toHaveAttribute("title", "Scheduler");
    expect(scheduler).toHaveAttribute("aria-haspopup", "dialog");
    expect(scheduler).toHaveClass("editor-action-btn");
    expect(clock).toHaveAttribute("viewBox", "0 0 16 16");
    expect(clock).toHaveAttribute("width", "14");
    expect(clock).toHaveAttribute("height", "14");
    expect(clock?.getAttribute("width")).toBe(settingsIcon?.getAttribute("width"));
    expect(clock?.getAttribute("height")).toBe(settingsIcon?.getAttribute("height"));
    expect(clock).toHaveAttribute("aria-hidden", "true");
    expect(clock).toHaveAttribute("fill", "none");
    expect(clock).toHaveAttribute("stroke", "currentColor");
    expect(clock?.querySelector("circle")).toHaveAttribute("r", "6");
    expect(clock?.querySelector("path")).toHaveAttribute("d", "M8 4v4h4");
    expect(scheduler.querySelector("[tabindex], button, a")).toBeNull();
  });

  it("renders a decorative About icon at the adjacent controls' size and preserves its launcher", async () => {
    const store = createTestStore(makeTabStoreState([]));
    renderEditorArea(store);

    const about = screen.getByRole("button", { name: "About Pivan" });
    const icon = about.querySelector("svg");
    expect(about).toHaveAttribute("title", "About Pivan");
    expect(about).toHaveClass("editor-action-btn");
    expect(icon).toHaveAttribute("viewBox", "0 0 16 16");
    expect(icon).toHaveAttribute("width", "14");
    expect(icon).toHaveAttribute("height", "14");
    for (const name of ["App Settings", "Scheduler"]) {
      const neighbor = screen.getByRole("button", { name }).querySelector("svg");
      expect(icon?.getAttribute("width")).toBe(neighbor?.getAttribute("width"));
      expect(icon?.getAttribute("height")).toBe(neighbor?.getAttribute("height"));
    }
    expect(icon).toHaveAttribute("aria-hidden", "true");
    expect(icon).toHaveAttribute("fill", "none");
    expect(icon).toHaveAttribute("stroke", "currentColor");
    expect(icon).toHaveAttribute("stroke-width", "1.5");
    expect(icon?.querySelector("circle")).toHaveAttribute("r", "6");
    expect(icon?.querySelector('circle[fill="currentColor"]')).toBeTruthy();
    expect(icon?.querySelector("path")).toHaveAttribute("d", "M8 7.5v4");
    expect(about.querySelector("[tabindex], button, a")).toBeNull();

    await act(async () => fireEvent.click(about));
    expect(screen.getByRole("dialog", { name: "Pivan" })).toBeInTheDocument();
    expect(about).toHaveClass("active");
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog", { name: "Pivan" })).toBeNull();
    expect(about).not.toHaveClass("active");
    await act(async () => fireEvent.click(about));
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Pivan" })).toBeNull();
  });

  it("opens and reopens the real read-only Scheduler from its toolbar without starting jobs", async () => {
    const store = createTestStore(makeTabStoreState([]));
    renderEditorArea(store);
    mockTauriInvoke.mockResolvedValue([]);
    const before = mockTauriInvoke.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Scheduler" }));
    await screen.findByRole("dialog", { name: "Scheduler" });
    await waitFor(() => expect(screen.queryByText("Loading native collection…")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog", { name: "Scheduler" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Scheduler" }));
    await screen.findByRole("dialog", { name: "Scheduler" });
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Scheduler" })).toBeNull();
    expect(
      mockTauriInvoke.mock.calls
        .slice(before)
        .every(([command]) => command === "get_scheduler_observations"),
    ).toBe(true);
    expect(mockOpenPiSession).not.toHaveBeenCalled();
  });

  it("groups toolbar actions and keeps navigation shortcuts accessible", () => {
    const { container } = renderEditorArea(createTestStore(makeTabStoreState([])));
    const toolbar = container.querySelector(".editor-toolbar-actions")!;
    const groups = [...toolbar.querySelectorAll(".editor-toolbar-group")];
    const titles = (scope: Element, selector = "button[title], .memory-indicator") =>
      [...scope.querySelectorAll(selector)].map(
        (button) => button.getAttribute("title") ?? "memory-indicator",
      );
    const navigation = ["Open live cockpit (⌘5)", "Open Kanban board (⌘6)", "Open Editor (⌘7)"];
    expect(groups.map((group) => titles(group))).toEqual([
      ["New AI Session (⌘⇧N)", "Filters", "Velocity"],
      navigation,
      ["App Settings", "Scheduler", "About Pivan"],
      ["memory-indicator"],
    ]);
    expect(titles(toolbar, ".editor-action-btn--featured")).toEqual(navigation);
    expect(toolbar.querySelectorAll(".editor-toolbar-divider")).toHaveLength(3);
    const status = groups.at(-1)!;
    expect(status).toHaveClass("editor-toolbar-group--status");
    expect(status.previousElementSibling).toHaveClass("editor-toolbar-divider");
    for (const [name, shortcut, caption] of [
      ["New AI Session", "⌘⇧N", null],
      ["Open live cockpit", "⌘5", "Cockpit"],
      ["Open Kanban board", "⌘6", "Kanban"],
    ] as const) {
      const button = screen.getByRole("button", { name });
      expect(button.querySelector(".editor-action-shortcut")).toHaveTextContent(shortcut);
      if (caption) expect(button).toHaveTextContent(caption);
    }
  });

  it("shows bounded refresh for individual markdown file tabs", () => {
    const markdownTab = makeProjectFileTab({
      id: "project-file:/ws/notes.md",
      name: "notes.md",
      path: "/ws/notes.md",
      isMarkdown: true,
    });
    const store = createTestStore(makeTabStoreState([markdownTab], markdownTab.id));
    renderEditorArea(store);

    expect(screen.getByRole("button", { name: "Refresh content" })).toBeVisible();
  });

  it("refreshes the displayed image from disk when Refresh content is clicked", async () => {
    const image = makeProjectFileTab({
      id: "task-artifact:/ws/artifacts/00-overview.png",
      kind: "task-artifact",
      name: "00-overview.png",
      path: "/ws/artifacts/00-overview.png",
      isImage: true,
      isReadOnly: true,
      imageUrl: "data:image/png;base64,old",
    });
    const store = createTestStore(makeTabStoreState([image], image.id));
    mockTauriInvoke.mockImplementation(async (command: string) =>
      command === "read_workspace_asset_data_url" ? "data:image/png;base64,new" : undefined,
    );
    renderEditorArea(store);

    const preview = screen.getByRole("img", { name: image.name });
    expect(preview).toHaveAttribute("src", image.imageUrl);
    fireEvent.click(screen.getByRole("button", { name: "Refresh content" }));
    await waitFor(() => expect(preview).toHaveAttribute("src", "data:image/png;base64,new"));
    expect(store.getState().tabs.activeTabId).toBe(image.id);
  });

  it("does not show broad refresh on Kanban, cockpit, or git diff surfaces", () => {
    renderEditorArea(createTestStore(makeTabStoreState([])));
    expect(screen.queryByTitle("Refresh content")).toBeNull();

    cleanup();
    const cockpitTab = {
      ...makeProjectFileTab({ id: "task-cockpit:live", name: "Live" }),
      kind: "live-cockpit" as const,
      isReadOnly: true,
      isMarkdown: true,
    };
    renderEditorArea(createTestStore(makeTabStoreState([cockpitTab], cockpitTab.id)));
    expect(screen.queryByTitle("Refresh content")).toBeNull();

    cleanup();
    const diffTab = {
      ...makeProjectFileTab({ id: "git-diff:/ws/file.ts", name: "file.ts", path: "/ws/file.ts" }),
      kind: "git-diff" as const,
      isReadOnly: true,
      isMarkdown: false,
    };
    renderEditorArea(createTestStore(makeTabStoreState([diffTab], diffTab.id)));
    expect(screen.queryByTitle("Refresh content")).toBeNull();
  });

  it.each([
    ["local-harness", "passed", null],
    ["harness-control", "pending", "example/pivan-workspace"],
    ["harness-control", "unknown", null],
  ] as const)("keeps unactionable CI out of the toolbar (%s: %s)", (source, status, repository) => {
    const state = makeTabStoreState([]);
    state.ciMonitor = workspaceCiState({
      workspaceHealth: makeWorkspaceCiMonitorRecord({ source, state: status, repository }),
    });
    const { container } = renderEditorArea(createTestStore(state));
    expect(container.querySelector(".workspace-ci-indicator")).toBeNull();
    expect(mockCiIndicatorOpenUrl).not.toHaveBeenCalled();
  });

  it("opens repository Actions for completed harness/control CI even when a previous run URL is present", () => {
    vi.useFakeTimers();
    mockCiIndicatorOpenUrl.mockClear();
    const state = makeTabStoreState([]);
    state.ciMonitor = workspaceCiState({
      workspaceHealth: makeWorkspaceCiMonitorRecord({
        repository: "OWNER/pivan-workspace",
        state: "failed",
        summary: "Harness/control CI failed: Harness Guardrails",
        checkedAt: "2026-06-19T00:01:00Z",
        runId: 42,
        runName: "Harness Guardrails",
        runUrl: "https://github.com/OWNER/pivan-workspace/actions/runs/42",
        headSha: "abc123",
        failingChecks: [
          {
            name: "Harness Guardrails",
            status: "completed",
            conclusion: "failure",
            detailsUrl: null,
          },
        ],
        error: "guardrail failed",
      }),
      lastSweepAt: "2026-06-19T00:01:00Z",
    });
    renderEditorArea(createTestStore(state));

    expect(screen.queryByRole("button", { name: /Open repository Actions/i })).toBeNull();
    advanceWorkspaceCiDelay();

    const ciButton = screen.getByRole("button", {
      name: /Harness\/control CI failed: Harness\/control CI failed: Harness Guardrails\. Open repository Actions/,
    });
    expect(ciButton).toHaveTextContent("CI !");
    expect(ciButton).toHaveClass("workspace-ci-indicator--danger");
    expect(ciButton).not.toHaveAttribute("title");
    openIndicatorDetails(ciButton);
    const navigationDetails = document.querySelector(".status-details-text") as HTMLElement | null;
    expect(navigationDetails?.textContent).toContain(
      "Navigation: Open repository Actions: https://github.com/OWNER/pivan-workspace/actions",
    );

    fireEvent.click(ciButton);
    expect(mockCiIndicatorOpenUrl).toHaveBeenCalledWith(
      "https://github.com/OWNER/pivan-workspace/actions",
    );
  });

  it.each([false, true])(
    "keeps legacy task counts unavailable while Local Check retains its delay (task detail: %s)",
    (withTaskDetail) => {
      vi.useFakeTimers();
      const state = makeTabStoreState([]);
      state.workspace = { ...state.workspace, summary: makeWorkspaceSummary({ root: "/ws" }) };
      state.ciMonitor = workspaceCiState({
        workspaceHealth: makeWorkspaceCiMonitorRecord({
          source: "local-harness",
          repository: null,
          branch: "selected workspace",
          state: "failed",
          summary: "Local harness checks failed: Harness validation",
          checkedAt: "2026-07-10T13:08:00Z",
          runId: null,
          runName: "Local harness checks",
          runUrl: null,
          headSha: null,
          failingChecks: [
            {
              name: "Harness validation",
              status: "completed",
              conclusion: "failure",
              detailsUrl: null,
            },
          ],
          error: "INDEX audit failed",
        }),
        lastSweepAt: "2026-07-10T13:08:00Z",
      });
      state.remoteCiMonitor = {
        snapshot: {
          checkedAt: "2026-07-10T13:09:00Z",
          workspaceRoot: "/ws",
          state: "failed",
          summary: "Remote CI hygiene: 0 active, 0 resolved, 2 failed, 0 unavailable",
          active: 0,
          resolved: 0,
          failed: 2,
          unavailable: 0,
          mergePending: 0,
          changedTasks: 2,
          raw: withTaskDetail
            ? { items: [{ path: "/ws/epics/E0005-pivan/T1258-scope/kanban.json", failed: 2 }] }
            : null,
          error: null,
        },
        inFlight: false,
        lastSweepAt: "2026-07-10T13:09:00Z",
        lastError: null,
      };
      renderEditorArea(createTestStore(state));

      expect(screen.queryByRole("button", { name: /click to open repair session/i })).toBeNull();
      const remoteStatus = screen.getByRole("status", { name: /Remote CI\./i });
      expect(remoteStatus.textContent).toBe("☁ CI —");
      expect(remoteStatus.getAttribute("aria-label")).toBe("Remote CI. Protected CI unavailable");
      expect(remoteStatus.getAttribute("aria-description")).toBe("Protected CI unavailable");
      expect(remoteStatus.getAttribute("aria-label")).not.toContain("task count");

      advanceWorkspaceCiDelay();

      expect(
        screen.getByRole("button", { name: /click to open repair session/i }),
      ).toHaveTextContent("CI !");
      expect(screen.queryByText("CI ✓")).toBeNull();
      expect(screen.queryByText("☁ CI ✓")).toBeNull();
    },
  );

  it("updates Remote CI visibility without changing tab or selection state", () => {
    const state = makeTabStoreState([]);
    state.workspace = { ...state.workspace, summary: makeWorkspaceSummary({ root: "/ws" }) };
    const store = createTestStore(state);
    renderEditorArea(store);
    const selection = store.getState().selection;
    const tabs = store.getState().tabs;
    expect(screen.queryByRole("status", { name: /Remote CI\./i })).toBeNull();
    act(() => store.dispatch(remoteCiMonitorSnapshotReceived(branchSnapshot())));
    openIndicatorDetails(screen.getByRole("status", { name: /Remote CI\./i }));
    expect(screen.getByRole("dialog")).toHaveTextContent("main · Failed");
    act(() =>
      store.dispatch(
        remoteCiMonitorSnapshotReceived(
          branchSnapshot([protectedBranch({ state: "passed", failures: {} })]),
        ),
      ),
    );
    expect(screen.queryByRole("status", { name: /Remote CI\./i })).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(store.getState().selection).toEqual(selection);
    expect(store.getState().tabs).toEqual(tabs);
    expect(store.getState().remoteCiMonitor.snapshot).not.toBeNull();
  });

  it("does not open Create task directly with the deprecated ⌘⇧T shortcut", async () => {
    const store = createTestStore(makeTabStoreState([]));
    renderEditorArea(store);

    fireEvent.keyDown(window, { key: "t", metaKey: true, shiftKey: true });

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(mockOpenPiSession).not.toHaveBeenCalled();
  });

  it("opens New AI Session by toolbar and keyboard and lands a plain session", async () => {
    const store = createTestStore(makeTabStoreState([]));
    renderEditorArea(store);
    const dialog = within(await openNewSession());
    const root = screen.getByRole("dialog", { name: "New AI Session" });
    expect(dialog.getAllByRole("radio").map((radio) => radio.getAttribute("value"))).toEqual([
      "create-task",
      "epic-assistant",
      "resume",
      "plain",
    ]);
    expect(dialog.getByLabelText(/Create task/)).toBeChecked();
    expect(dialog.getByRole("button", { name: "Proceed" })).toBeDisabled();
    const footer = root.lastElementChild!;
    expect(footer).toHaveClass("new-pi-session-mode-actions");
    expect(footer.querySelectorAll("input, button")).toEqual(
      expect.objectContaining({ length: 3 }),
    );
    expect(footer.firstElementChild).toContainElement(
      dialog.getByRole("checkbox", { name: "Autostart implementation" }),
    );
    for (const [label, mode] of [
      [/Resume existing session/, "resume"],
      [/Epic assistant/, "epic-assistant"],
      [/Plain session/, "plain"],
    ] as const) {
      fireEvent.click(dialog.getByLabelText(label));
      expect(dialog.getByLabelText(label)).toBeChecked();
      expect(root).toHaveAttribute("data-mode", mode);
      expect(dialog.queryByRole("checkbox", { name: "Autostart implementation" })).toBeNull();
      expect(root.lastElementChild).toHaveClass("new-pi-session-mode-actions");
    }
    expect(mockOpenPiSession).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog", { name: "New AI Session" })).toBeNull();
    fireEvent.keyDown(window, { key: "n", metaKey: true, shiftKey: true });
    const reopened = within(await screen.findByRole("dialog", { name: "New AI Session" }));
    expect(reopened.getByLabelText(/Create task/)).toBeChecked();
    fireEvent.click(reopened.getByLabelText(/Plain session/));
    fireEvent.click(reopened.getByRole("button", { name: "Start plain session" }));
    await waitFor(() =>
      expect(mockOpenPiSession).toHaveBeenCalledExactlyOnceWith({
        showCockpit: true,
        canLand: expect.any(Function),
        overrides: undefined,
      }),
    );
    expect(store.getState().uiPrefs).toMatchObject({
      sidebarView: "pi-sessions",
      activeCockpitRailPanel: "session",
    });
    expect(store.getState().tabs.activeTabId).toBe(LIVE_COCKPIT_TAB_ID);
  });

  it("filters guided intake choices and carries the original brief into the next step", async () => {
    const state = makeTabStoreState([]);
    state.workspace.summary = makeWorkspaceSummary({
      epics: [
        makeEpicSummary({ id: "E0002", slug: "cli-harness", statusText: "✅ Done" }),
        makeEpicSummary({ id: "E0010", slug: "recent-operator-flow" }),
        makeEpicSummary({ id: "E0007", slug: "repohub-gui" }),
      ],
    });
    renderEditorArea(createTestStore(state));
    const dialog = within(await openNewSession());
    const proceed = dialog.getByRole("button", { name: "Proceed" });
    const type = dialog.getByRole("combobox", { name: "Task type" });
    const epic = dialog.getByRole("combobox", { name: "Epic" });
    const idea = dialog.getByRole("textbox", { name: "Rough idea" });
    const lookback = "Recent AI session lookback";
    expect(type).toHaveValue("General task (no template)");
    expect(dialog.queryByRole("listbox")).toBeNull();
    expect(dialog.queryByLabelText("Proposed new epic name")).toBeNull();
    expect(dialog.getByRole("group", { name: "Planning session overrides" })).toBeVisible();
    expect(proceed).toBeDisabled();
    const categoryList = async () => {
      fireEvent.click(type);
      return within(await screen.findByRole("listbox", { name: "Task type options" }));
    };
    fireEvent.click(type);
    fireEvent.change(type, { target: { value: "zzzz" } });
    expect(await screen.findByText("No task types match the current filter.")).toBeVisible();
    expect(type).toHaveValue("zzzz");
    const help =
      idea.closest("form")?.querySelector(".guided-create-task-category-help") ??
      document.querySelector(".guided-create-task-category-help")!;
    for (const [query, label, description] of [
      ["documentation", "Improve documentation", "Shrink documentation within size limits"],
      ["optimize", "Optimize CI", "Choose one evidence-led CI investment"],
      ["dormant", "Remove dormant code", "Find unused code, tools and CI jobs worth deleting."],
    ]) {
      fireEvent.change(type, { target: { value: query } });
      const list = within(await screen.findByRole("listbox", { name: "Task type options" }));
      const option = list.getByRole("option", { name: label });
      expect(list.getAllByRole("option")).toEqual([option]);
      fireEvent.click(option);
      expect(type).toHaveValue(label);
      expect(help).toHaveTextContent(description);
      expect(dialog.queryByLabelText(lookback)).toBeNull();
      expect(proceed).toBeDisabled();
      expect(screen.queryByRole("listbox", { name: "Task type options" })).toBeNull();
      fireEvent.click(type);
    }
    fireEvent.click(epic);
    const epics = within(await screen.findByRole("listbox", { name: "Epic options" }));
    expect(epics.getAllByRole("option").map((option) => option.textContent)).toEqual([
      "New epic — clarify with AI",
      "E0010 — recent-operator-flow",
      "E0007 — repohub-gui",
      "E0002 — cli-harness",
    ]);
    fireEvent.change(epic, { target: { value: "missing" } });
    expect(epics.getByText("No epic targets match the current filter.")).toBeVisible();
    expect(proceed).toBeDisabled();
    fireEvent.change(epic, { target: { value: "repohub" } });
    fireEvent.click(epics.getByRole("option", { name: "E0007 — repohub-gui" }));
    fireEvent.click((await categoryList()).getByRole("option", { name: "Friction scan" }));
    const fields = [epic, type, help, dialog.getByLabelText(lookback), idea];
    fields.slice(1).forEach((field, i) => {
      expect(
        fields[i].compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    });
    const authored = "Clarify unified Create task intake.\nAdd enough detail to grow.";
    const originalStyles = window.getComputedStyle;
    const styles = vi.spyOn(window, "getComputedStyle").mockImplementation((element) => {
      const current = originalStyles(element);
      if (element === idea) Object.defineProperty(current, "maxHeight", { value: "180px" });
      return current;
    });
    Object.defineProperty(idea, "scrollHeight", { configurable: true, value: 240 });
    try {
      fireEvent.change(idea, { target: { value: authored } });
      await waitFor(() => expect(idea).toHaveStyle({ height: "180px", overflowY: "auto" }));
    } finally {
      styles.mockRestore();
    }
    await waitFor(() => expect(proceed).toBeEnabled());
    fireEvent.click(proceed);
    expect(mockOpenPiSession).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Rough idea (optional)")).toHaveValue(authored);
  });

  it("submits an explicit new-epic intent without inventing a name", async () => {
    const onStart = vi.fn();
    renderWithProviders(
      <NewPiSessionModeDialog
        workspace={makeWorkspaceSummary()}
        onCancel={vi.fn()}
        onStart={onStart}
      />,
    );
    const dialog = within(await screen.findByRole("dialog", { name: "New AI Session" }));
    const epic = dialog.getByRole("combobox", { name: "Epic" });
    fireEvent.click(epic);
    fireEvent.click(await screen.findByRole("option", { name: /New epic — clarify with AI/ }));
    expect(epic).toHaveValue("New epic — clarify with AI");
    expect(dialog.queryByLabelText("Proposed new epic name")).toBeNull();
    expect(dialog.getByText(/New epic requests start as clarification/)).toBeVisible();
    const idea = "Start a new automation initiative.";
    fireEvent.change(dialog.getByRole("textbox", { name: "Rough idea" }), {
      target: { value: idea },
    });
    fireEvent.click(dialog.getByRole("button", { name: "Proceed" }));
    await waitFor(() =>
      expect(onStart).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          mode: "create-task",
          guidedCreateTaskIntake: {
            idea,
            autostartImplementation: false,
            category: "general",
            frictionLookbackSessions: undefined,
            target: { mode: "new" },
          },
        }),
      ),
    );
    expect(mockOpenPiSession).not.toHaveBeenCalled();
  });

  it("starts Resume mode with an inline selected session and no second picker", async () => {
    mockTauriInvoke.mockImplementation((command: string, args?: Record<string, unknown>) => {
      if (command === "pi_rpc_resolve_session_path") return Promise.resolve(args?.sessionPath);
      if (command === "pi_rpc_list_sessions_snapshot") {
        return Promise.resolve({
          sessions: [
            {
              id: "resume-1",
              path: "/tmp/resume-1.jsonl",
              label: "Resume me",
              timestamp: "2026-07-22T10:00:00Z",
            },
          ],
        });
      }
      if (command === "pi_rpc_get_available_models_snapshot")
        return Promise.resolve({ models: [] });
      if (command === "pi_rpc_get_settings_snapshot") {
        return Promise.resolve({
          settings: { thinkingLevels: ["off", "minimal", "low", "medium", "high", "xhigh"] },
        });
      }
      return Promise.resolve(args);
    });
    const store = createTestStore(makeTabStoreState([]));
    renderEditorArea(store);

    const dialog = await openResume();

    const startButton = within(dialog).getByRole("button", {
      name: "Start resume existing session",
    });
    expect(startButton).toBeDisabled();
    expect(within(dialog).queryByText("Optional model/thinking overrides")).toBeNull();
    expect(
      within(dialog).queryByRole("group", { name: "Optional AI session overrides" }),
    ).toBeNull();
    expect(within(dialog).getByText(/Resume restores the session's last-used/)).toBeInTheDocument();
    await screen.findByText("Resume me");
    fireEvent.click(within(dialog).getByRole("radio", { name: /Resume me/ }));
    await waitFor(() => expect(startButton).not.toBeDisabled());
    fireEvent.click(startButton);

    await waitFor(() =>
      expect(mockOpenPiSession).toHaveBeenCalledWith({
        showCockpit: true,
        overrides: undefined,
        canLand: expect.any(Function),
        resumeSession: {
          id: "resume-1",
          path: "/tmp/resume-1.jsonl",
          label: "Resume me",
          timestamp: "2026-07-22T10:00:00Z",
        },
      }),
    );
    expect(mockOpenPiSession.mock.calls[0][0]).not.toHaveProperty("openResumePicker");
    expect(mockOpenPiSession.mock.calls[0][0]).not.toHaveProperty("label");
    expect(mockOpenPiSession.mock.calls[0][0]).not.toHaveProperty("sessionName");
    expect(mockOpenPiSession.mock.calls[0][0]).not.toHaveProperty("initialPrompt");
  });

  it("wires actual shell membership into Resume availability without hiding histories", async () => {
    const history = {
      id: "open",
      path: "/sessions/open.jsonl",
      label: "Still visible",
      timestamp: "",
    };
    const fallback = currentTauriHandler();
    mockTauriInvoke.mockImplementation((command, args) =>
      command === "pi_rpc_list_sessions_snapshot"
        ? Promise.resolve({ sessions: [history] })
        : fallback(command, args),
    );
    shell.value.tabs = [
      {
        sessionId: "rpc-open",
        cockpitSessionId: null,
        label: "Different label",
        status: "disconnected",
        resumeSessionPath: history.path,
      },
    ];
    renderEditorArea(createTestStore(makeTabStoreState([])));
    const dialog = await openResume();
    const row = await within(dialog).findByRole("radio", { name: /Still visible/ });
    expect(row).toBeDisabled();
    expect(row).toHaveAccessibleDescription("Already open");
    expect(
      within(dialog).getByRole("button", { name: "Start resume existing session" }),
    ).toBeDisabled();
    expect(mockOpenPiSession).not.toHaveBeenCalled();
  });

  it("searches beyond recent results and resumes the exact older match", async () => {
    const recent = { id: "recent", path: "/recent.jsonl", label: "Recent session", timestamp: "" };
    const older = {
      id: "older",
      path: "/other-workspace/older.jsonl",
      label: "Archived design",
      timestamp: "",
    };
    const fallback = currentTauriHandler();
    mockTauriInvoke.mockImplementation((command, args) =>
      command === "pi_rpc_list_sessions_snapshot"
        ? Promise.resolve({ sessions: args?.query ? [older] : [recent] })
        : fallback(command, args),
    );
    renderEditorArea(createTestStore(makeTabStoreState([])));
    const dialog = await openResume();
    fireEvent.click(await within(dialog).findByRole("radio", { name: /Recent session/ }));
    const start = within(dialog).getByRole("button", { name: "Start resume existing session" });
    expect(start).toBeEnabled();
    const search = within(dialog).getByLabelText("Search all local sessions");
    expect(search).toHaveAttribute("autocapitalize", "off");
    expect(search).toHaveAttribute("autocorrect", "off");
    expect(search).toHaveAttribute("spellcheck", "false");
    fireEvent.change(search, { target: { value: "  Archived  " } });
    expect(search).toHaveValue("  Archived  ");
    expect(start).toBeDisabled();
    expect(search).toBeEnabled();
    expect(within(dialog).queryByText("Recent session")).not.toBeInTheDocument();
    fireEvent.click(await within(dialog).findByRole("radio", { name: /Archived design/ }));
    expect(mockTauriInvoke).toHaveBeenCalledWith("pi_rpc_list_sessions_snapshot", {
      query: "Archived",
      picker: expect.objectContaining({
        scope: expect.any(String),
        generation: expect.any(Number),
      }),
    });
    fireEvent.click(start);
    await waitFor(() =>
      expect(mockOpenPiSession).toHaveBeenCalledWith({
        showCockpit: true,
        overrides: undefined,
        canLand: expect.any(Function),
        resumeSession: older,
      }),
    );
  });

  it.each(["01a11a5b-26f9-75a4-b119-486b42ea7233", "workflow-20261007-133225-T1239-a2c7728d"])(
    "accepts pasted identifier %s without selecting or launching a match",
    async (identifier) => {
      const matches = [1, 2].map((attempt) => ({
        id: `archive-${attempt}`,
        path: `/other-workspace/archive-${attempt}.jsonl`,
        label: `Saved attempt ${attempt}`,
        timestamp: "",
      }));
      const fallback = currentTauriHandler();
      mockTauriInvoke.mockImplementation((command, args) =>
        command === "pi_rpc_list_sessions_snapshot"
          ? Promise.resolve({ sessions: args?.query ? matches : [] })
          : fallback(command, args),
      );
      renderEditorArea(createTestStore(makeTabStoreState([])));
      const dialog = await openResume();
      await within(dialog).findByText("No recent AI sessions are available to resume.");
      const search = within(dialog).getByLabelText("Search all local sessions");
      expect(search).toHaveAttribute("placeholder", "Label, path, session ID or run ID…");
      const pasted = `  ${identifier.toUpperCase()}  `;
      fireEvent.paste(search, { clipboardData: { getData: () => pasted } });
      fireEvent.change(search, { target: { value: pasted } });
      expect(search).toHaveValue(pasted);
      const first = await within(dialog).findByRole("radio", { name: /Saved attempt 1/ });
      const second = within(dialog).getByRole("radio", { name: /Saved attempt 2/ });
      expect(mockTauriInvoke).toHaveBeenCalledWith("pi_rpc_list_sessions_snapshot", {
        query: identifier.toUpperCase(),
        picker: expect.objectContaining({
          scope: expect.any(String),
          generation: expect.any(Number),
        }),
      });
      const start = within(dialog).getByRole("button", { name: "Start resume existing session" });
      expect(first).not.toBeChecked();
      expect(second).not.toBeChecked();
      expect(start).toBeDisabled();
      expect(mockOpenPiSession).not.toHaveBeenCalled();
      fireEvent.click(first);
      expect(start).toBeEnabled();
      fireEvent.change(search, { target: { value: "" } });
      expect(start).toBeDisabled();
      await within(dialog).findByText("No recent AI sessions are available to resume.");
      fireEvent.change(search, { target: { value: identifier } });
      fireEvent.click(await within(dialog).findByRole("radio", { name: /Saved attempt 2/ }));
      fireEvent.click(start);
      await waitFor(() =>
        expect(mockOpenPiSession).toHaveBeenCalledWith({
          showCockpit: true,
          overrides: undefined,
          canLand: expect.any(Function),
          resumeSession: matches[1],
        }),
      );
      expect(mockTauriInvoke).toHaveBeenCalledWith("pi_rpc_resolve_session_path", {
        sessionPath: matches[1].path,
      });
    },
  );

  it.each(["work", "wrkfloww", "MiXeD-Case", "/tmp/work-flow_01.jsonl"])(
    "preserves literal Resume search input and query: %s",
    async (value) => {
      renderEditorArea(createTestStore(makeTabStoreState([])));
      const dialog = await openResume();
      const search = within(dialog).getByLabelText("Search all local sessions");
      fireEvent.change(search, { target: { value } });
      expect(search).toHaveValue(value);
      await waitFor(() =>
        expect(mockTauriInvoke).toHaveBeenCalledWith("pi_rpc_list_sessions_snapshot", {
          query: value,
          picker: expect.objectContaining({
            scope: expect.any(String),
            generation: expect.any(Number),
          }),
        }),
      );
      expect(search).toHaveValue(value);
      expect(mockOpenPiSession).not.toHaveBeenCalled();
    },
  );

  it("discards stale searches after query changes, clearing, mode exit and dialog close", async () => {
    const pending = new Map();
    const fallback = currentTauriHandler();
    mockTauriInvoke.mockImplementation((command, args) => {
      if (command !== "pi_rpc_list_sessions_snapshot") return fallback(command, args);
      if (!args?.query) return Promise.resolve({ sessions: [] });
      return new Promise((resolve, reject) => pending.set(args.query, { resolve, reject }));
    });
    renderEditorArea(createTestStore(makeTabStoreState([])));
    const dialog = await openResume();
    await within(dialog).findByText("No recent AI sessions are available to resume.");
    const search = within(dialog).getByLabelText("Search all local sessions");
    const stale = {
      sessions: [{ id: "stale", path: "/stale.jsonl", label: "Obsolete", timestamp: "" }],
    };
    fireEvent.change(search, { target: { value: "first" } });
    await waitFor(() => expect(pending.has("first")).toBe(true));
    fireEvent.change(search, { target: { value: "second" } });
    expect(pending.has("second")).toBe(false);
    expect(mockTauriInvoke).toHaveBeenCalledWith(
      "pi_rpc_list_sessions_snapshot",
      expect.objectContaining({ picker: expect.objectContaining({ cancel: true }) }),
    );
    await act(async () => pending.get("first").resolve(stale));
    await waitFor(() => expect(pending.has("second")).toBe(true));
    expect(within(dialog).getByText("Searching all local AI sessions…")).toBeInTheDocument();
    expect(within(dialog).queryByText("Obsolete")).not.toBeInTheDocument();
    await act(async () => pending.get("second").resolve({ sessions: [] }));
    expect(
      within(dialog).getByText("No local sessions match the current search."),
    ).toBeInTheDocument();
    fireEvent.change(search, { target: { value: "clear-me" } });
    await waitFor(() => expect(pending.has("clear-me")).toBe(true));
    fireEvent.change(search, { target: { value: "   " } });
    await act(async () => pending.get("clear-me").reject(new Error("stale failure")));
    await within(dialog).findByText("No recent AI sessions are available to resume.");
    expect(within(dialog).queryByText(/stale failure/)).not.toBeInTheDocument();
    fireEvent.change(search, { target: { value: "leave" } });
    await waitFor(() => expect(pending.has("leave")).toBe(true));
    fireEvent.click(within(dialog).getByLabelText(/Plain session/));
    await act(async () => pending.get("leave").resolve(stale));
    fireEvent.click(within(dialog).getByLabelText(/Resume existing session/));
    expect(within(dialog).queryByText("Obsolete")).not.toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText("Search all local sessions"), {
      target: { value: "close" },
    });
    await waitFor(() => expect(pending.has("close")).toBe(true));
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await act(async () => pending.get("close").resolve(stale));
    expect(screen.queryByRole("dialog", { name: "New AI Session" })).not.toBeInTheDocument();
    expect(mockOpenPiSession).not.toHaveBeenCalled();
  });

  it("refuses a selected file deleted after search instead of starting a substitute session", async () => {
    const fallback = currentTauriHandler();
    mockTauriInvoke.mockImplementation((command, args) => {
      if (command === "pi_rpc_resolve_session_path") return Promise.resolve(null);
      if (command === "pi_rpc_list_sessions_snapshot")
        return Promise.resolve({
          sessions: [{ id: "gone", path: "/gone.jsonl", label: "Deleted session", timestamp: "" }],
        });
      return fallback(command, args);
    });
    renderEditorArea(createTestStore(makeTabStoreState([])));
    const dialog = await openResume();
    fireEvent.click(await within(dialog).findByRole("radio", { name: /Deleted session/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Start resume existing session" }));
    await within(dialog).findByText(/selected session file is no longer available/);
    expect(mockOpenPiSession).not.toHaveBeenCalled();
    expect(within(dialog).getByRole("button", { name: "Retry" })).toBeEnabled();
  });

  it("keeps search editable after failure and retries the current query", async () => {
    let failed = true;
    const fallback = currentTauriHandler();
    mockTauriInvoke.mockImplementation((command, args) => {
      if (command !== "pi_rpc_list_sessions_snapshot") return fallback(command, args);
      return args?.query && failed
        ? Promise.reject(new Error("search unavailable"))
        : Promise.resolve({ sessions: [] });
    });
    renderEditorArea(createTestStore(makeTabStoreState([])));
    const dialog = await openResume();
    const search = within(dialog).getByLabelText("Search all local sessions");
    fireEvent.change(search, { target: { value: "older" } });
    await within(dialog).findByText(/Could not search local AI sessions: search unavailable/);
    expect(search).toBeEnabled();
    failed = false;
    fireEvent.click(within(dialog).getByRole("button", { name: "Retry" }));
    await within(dialog).findByText("No local sessions match the current search.");
    expect(
      within(dialog).getByRole("button", { name: "Start resume existing session" }),
    ).toBeDisabled();
  });

  it("shows empty and error inline Resume states without starting a blank session", async () => {
    const store = createTestStore(makeTabStoreState([]));
    renderEditorArea(store);

    const dialog = await openResume();

    await screen.findByText("No recent AI sessions are available to resume.");
    expect(
      within(dialog).getByRole("button", { name: "Start resume existing session" }),
    ).toBeDisabled();
    expect(mockOpenPiSession).not.toHaveBeenCalled();

    mockTauriInvoke.mockImplementation((command: string) => {
      if (command === "pi_rpc_list_sessions_snapshot") return Promise.reject(new Error("boom"));
      if (command === "pi_rpc_get_available_models_snapshot")
        return Promise.resolve({ models: [] });
      if (command === "pi_rpc_get_settings_snapshot") {
        return Promise.resolve({
          settings: { thinkingLevels: ["off", "minimal", "low", "medium", "high", "xhigh"] },
        });
      }
      return Promise.resolve();
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Retry" }));
    await screen.findByText(/Could not load recent AI sessions: boom/);
    expect(
      within(dialog).getByRole("button", { name: "Start resume existing session" }),
    ).toBeDisabled();
    expect(mockOpenPiSession).not.toHaveBeenCalled();
  });

  it("validates and starts Epic assistant mode with a filter-selected epic label, session name, and prompt", async () => {
    const state = makeTabStoreState([]);
    state.workspace.summary = {
      root: "/ws",
      epics: [
        {
          id: "E0001",
          slug: "harness",
          path: "/ws/epics/E0001-harness",
          statusText: "🟡 In progress",
          tasks: [],
        },
        {
          id: "E0010",
          slug: "recent-operator-flow",
          path: "/ws/epics/E0010-recent-operator-flow",
          statusText: "✅ Done",
          tasks: [],
        },
        {
          id: "E0007",
          slug: "repohub-gui",
          path: "/ws/epics/E0007-repohub-gui",
          statusText: "🟡 In progress",
          tasks: [],
        },
      ],
      repos: [],
    };
    const store = createTestStore(state);
    renderEditorArea(store);

    const dialog = await openNewSession();
    fireEvent.click(within(dialog).getByLabelText(/Epic assistant/));

    const startButton = within(dialog).getByText("Start epic assistant");
    expect(startButton).toBeDisabled();
    const assistantEpicInput = within(dialog).getByLabelText("Epic");
    expect(screen.queryByRole("listbox", { name: "Epic options" })).toBeNull();
    fireEvent.click(assistantEpicInput);
    const assistantEpicList = await screen.findByRole("listbox", { name: "Epic options" });
    expect(
      within(assistantEpicList)
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["E0010 — recent-operator-flow", "E0007 — repohub-gui", "E0001 — harness"]);
    fireEvent.change(assistantEpicInput, { target: { value: "E0007" } });
    expect(
      within(assistantEpicList).getByRole("option", { name: "E0007 — repohub-gui" }),
    ).toBeTruthy();
    expect(within(assistantEpicList).queryByRole("option", { name: "E0001 — harness" })).toBeNull();
    fireEvent.click(within(assistantEpicList).getByRole("option", { name: "E0007 — repohub-gui" }));
    expect(startButton).not.toBeDisabled();
    fireEvent.click(startButton);

    await waitFor(() => expect(mockOpenPiSession).toHaveBeenCalledTimes(1));
    expect(mockOpenPiSession).toHaveBeenCalledWith(
      expect.objectContaining({
        showCockpit: true,
        overrides: undefined,
        label: "Epic assistant",
        sessionName: "Epic assistant",
      }),
    );
    const prompt = firstLaunchOptions().initialPrompt;
    expect(prompt).toContain("E0007 — repohub-gui");
    expect(prompt).toContain("/ws/epics/E0007-repohub-gui/epic.md");
    expect(prompt).toContain("advisory and operational companion");
    expect(prompt).toContain("Task-creation decision order:");
    expect(prompt).toContain(
      "Operational/read-only requests do not imply or authorize task creation",
    );
    expect(prompt).toContain("Do not create task files while waiting for that answer");
    expect(prompt).toContain("Do not bypass ticket boundaries");
  });

  it("keeps the New AI Session dialog and UI landing untouched when an epic prompt fails", async () => {
    mockReadBundledPromptTemplate.mockRejectedValueOnce(new Error("prompt boom"));
    const state = makeTabStoreState([]);
    state.workspace.summary = {
      root: "/ws",
      epics: [
        {
          id: "E0007",
          slug: "repohub-gui",
          path: "/ws/epics/E0007-repohub-gui",
          statusText: "🟡 In progress",
          tasks: [],
        },
      ],
      repos: [],
    };
    state.selection.epicId = "E0007";
    const store = createTestStore(state);
    renderEditorArea(store);

    const dialog = await openNewSession();
    fireEvent.click(within(dialog).getByLabelText(/Epic assistant/));
    expect(within(dialog).getByLabelText("Epic")).toHaveValue("None");
    fireEvent.click(within(dialog).getByLabelText("Epic"));
    fireEvent.click(await screen.findByRole("option", { name: "E0007 — repohub-gui" }));
    fireEvent.click(within(dialog).getByText("Start epic assistant"));

    expect(await within(dialog).findByText("prompt boom")).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "New AI Session" })).toBeInTheDocument();
    expect(mockOpenPiSession).not.toHaveBeenCalled();
    expect(store.getState().uiPrefs.sidebarView).toBe("tasks");
    expect(store.getState().uiPrefs.activeCockpitRailPanel).toBe("checklist");
    expect(store.getState().uiPrefs.cockpitVisible).toBe(false);
    expect(store.getState().tabs.activeTabId).toBeNull();
  });

  it("opens and reopens Settings without backup UI, IO, state or help launch", async () => {
    const state = makeTabStoreState([]);
    state.workspace.summary = { root: "/ws", epics: [], repos: [] };
    const store = createTestStore(state);
    renderEditorArea(store);
    for (let i = 0; i < 2; i += 1) {
      fireEvent.click(screen.getByRole("button", { name: "App Settings" }));
      const settings = await screen.findByRole("dialog", { name: "App Settings" });
      expect(
        within(settings).queryByText(/Artifact Drive backup|Help me configure a backup/),
      ).toBeNull();
      expect(within(settings).getByText("Scheduled cleanup expiration")).toBeInTheDocument();
      fireEvent.keyDown(window, { key: "Escape" });
      await waitFor(() =>
        expect(screen.queryByRole("dialog", { name: "App Settings" })).toBeNull(),
      );
    }
    expect(store.getState().uiPrefs).not.toHaveProperty("artifactBackup");
    expect(screen.queryByRole("status", { name: /backup/i })).toBeNull();
    expect(mockReadBundledPromptTemplate).not.toHaveBeenCalled();
    expect(mockOpenPiSession).not.toHaveBeenCalled();
    expect(
      mockTauriInvoke.mock.calls.some(([command]) =>
        /artifact_backup|pi_rpc_start_session/.test(command),
      ),
    ).toBe(false);
  });

  it.each([
    ["sync", 0],
    ["sync", 1],
    ["check", 0],
    ["check", 1],
  ] as const)(
    "requires confirmation from the %s repair badge (event detail %i)",
    async (kind, detail) => {
      const sync = kind === "sync";
      const state = sync ? harnessSyncFailureState() : localCheckFailureState();
      const label = sync ? "Harness sync repair" : "Local Check repair";
      const dialogName = `Start ${sync ? "harness sync" : "local harness Check"} repair AI session`;
      const query = { name: /click to open repair session/i };
      const store = createTestStore(state);
      vi.useFakeTimers();
      renderEditorArea(store);
      expect(screen.queryByRole("button", query)).toBeNull();
      advanceWorkspaceCiDelay(sync ? 5_000 : undefined);
      vi.useRealTimers();
      const badge = screen.getByRole("button", query);
      expect(badge).toHaveAttribute("type", "button");
      if (!sync) {
        expect(badge).toHaveTextContent("CI !");
        expect(badge).toHaveClass(
          "workspace-ci-indicator--danger",
          "workspace-ci-indicator--repair",
        );
        expect(badge).not.toHaveAttribute("title");
      }
      openIndicatorDetails(badge);
      expect(badge).toHaveFocus();
      expect(screen.getByText("Click to open repair session.")).toBeVisible();
      expect(screen.queryByRole("dialog", { name: dialogName })).toBeNull();
      const open = async () => {
        fireEvent.click(badge, { detail });
        const dialog = within(await screen.findByRole("dialog", { name: dialogName }));
        expect(mockOpenPiSession).not.toHaveBeenCalled();
        expect(mockCiIndicatorOpenUrl).not.toHaveBeenCalled();
        return dialog;
      };
      fireEvent.click((await open()).getByRole("button", { name: "Cancel" }));
      expect(screen.queryByRole("dialog", { name: dialogName })).toBeNull();
      fireEvent.click((await open()).getByRole("button", { name: "Start repair session" }));
      await waitFor(() => expect(mockOpenPiSession).toHaveBeenCalledTimes(1));
      const options = firstLaunchOptions();
      expect(options).toMatchObject({
        showCockpit: true,
        overrides: undefined,
        label,
        sessionName: label,
      });
      expect(options.initialPrompt).toContain("Workspace root: /ws");
      for (const fact of sync
        ? [
            "Pivan harness-sync repair Pi session",
            "Branch: main",
            "Behind by: 1",
            "Changed file 1 status: M",
            "Changed file 1 path: trace.md",
          ]
        : [
            "Pivan local harness Check repair Pi session",
            "State: failed",
            "Failing checks 1 name: Harness validation",
            "Failing checks 1 status: completed",
            "Failing checks 1 conclusion: failure",
            "INDEX audit failed",
            "Local check sweep in flight: yes",
          ]) {
        expect(options.initialPrompt).toContain(fact);
      }
      expect(store.getState().uiPrefs.sidebarView).toBe("pi-sessions");
      expect(store.getState().tabs.activeTabId).toBe(LIVE_COCKPIT_TAB_ID);
    },
  );

  it("keeps a repair dialog and UI landing untouched when its prompt build fails", async () => {
    mockReadBundledPromptTemplate.mockRejectedValueOnce(new Error("repair prompt unavailable"));
    const store = createTestStore(harnessSyncFailureState());
    vi.useFakeTimers();
    renderEditorArea(store);
    act(() => vi.advanceTimersByTime(5_000));
    vi.useRealTimers();

    fireEvent.click(
      screen.getByRole("button", {
        name: /harness git.*click to open repair session/i,
      }),
    );

    const dialog = await screen.findByRole("dialog", {
      name: "Start harness sync repair AI session",
    });
    fireEvent.click(within(dialog).getByText("Start repair session"));

    expect(await within(dialog).findByText("repair prompt unavailable")).toBeInTheDocument();
    expect(
      screen.getByRole("dialog", { name: "Start harness sync repair AI session" }),
    ).toBeInTheDocument();
    expect(mockOpenPiSession).not.toHaveBeenCalled();
    expect(store.getState().uiPrefs.sidebarView).toBe("tasks");
    expect(store.getState().uiPrefs.activeCockpitRailPanel).toBe("checklist");
    expect(store.getState().uiPrefs.cockpitVisible).toBe(false);
    expect(store.getState().tabs.activeTabId).toBeNull();
  });

  it.each(["general", "friction"] as const)(
    "keeps analysis in its owning Cockpit surface (%s)",
    (activeCockpitRailPanel) => {
      const state = makeTabStoreState([], LIVE_COCKPIT_TAB_ID);
      state.uiPrefs.cockpitVisible = true;
      state.uiPrefs.activeCockpitRailPanel = activeCockpitRailPanel;
      state.workspace.summary = makeWorkspaceSummary();
      state.harness.liveCockpitSessionId = 1;
      state.harness.piRpcSessionIds = [1];
      state.harness.piRpcSessionIdByCockpitId = { 1: "live-rpc" };
      const { container } = renderEditorArea(createTestStore(state));
      expect(
        screen.queryByRole("button", { name: /Analyze Cockpit.*optimization/i, hidden: true }),
      ).toBeNull();
      expect(screen.getByTitle("New AI Session (⌘⇧N)")).toBeEnabled();
      expect(
        container.querySelector(".editor-toolbar-group")?.querySelectorAll("button"),
      ).toHaveLength(1);
      expect(mockOpenPiSession).not.toHaveBeenCalled();
    },
  );

  it("shows the Kanban Filters and Velocity actions only on the Kanban board surface", async () => {
    const fileTab = makeProjectFileTab({ id: "project:/ws/notes.md", name: "notes.md" });
    const store = createTestStore(makeTabStoreState([fileTab], fileTab.id));
    renderEditorArea(store);

    expect(screen.queryByRole("button", { name: "Filters" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Velocity" })).toBeNull();

    fireEvent.click(screen.getByTitle("Open Kanban board (⌘6)"));

    const filtersButton = screen.getByRole("button", { name: "Filters" });
    const velocityButton = screen.getByRole("button", { name: "Velocity" });
    await waitFor(() => expect(filtersButton).toHaveAttribute("aria-expanded", "false"));
    expect(velocityButton).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(filtersButton);

    expect(mockKanbanFilterToggle).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(filtersButton).toHaveAttribute("aria-expanded", "true"));
    expect(screen.getByTestId("mock-kanban-filter-panel")).toBeTruthy();

    fireEvent.click(velocityButton);
    expect(screen.getByRole("dialog", { name: "Velocity + Median Execution time" })).toBeTruthy();
    await waitFor(() => expect(velocityButton).toHaveAttribute("aria-pressed", "true"));
  });

  it("mounts only the active tab body so inactive tabs release heavyweight DOM", () => {
    const tab1 = makeProjectFileTab({ id: "tab-1", name: "file1.ts", path: "/ws/file1.ts" });
    const tab2 = makeProjectFileTab({ id: "tab-2", name: "file2.md", path: "/ws/file2.md" });
    const store = createTestStore(makeTabStoreState([tab1, tab2], tab1.id));
    const { container } = renderEditorArea(store);
    expect(screen.getByText("file1.ts")).toBeDefined();
    const panels = container.querySelectorAll(".tab-panel-inner");
    expect(panels).toHaveLength(1);
    expect(panels[0].className).toContain("is-active");
    expect(screen.getAllByTestId("mock-editor")).toHaveLength(1);
  });

  it("requests guarded harness cleanup when a git diff tab becomes active", () => {
    const tab = {
      ...makeProjectFileTab({
        id: "git-diff:/ws/file.ts",
        name: "file.ts (diff)",
        path: "/ws/file.ts",
      }),
      kind: "git-diff" as const,
      isReadOnly: true,
    };
    const store = createTestStore(makeTabStoreState([tab], tab.id));

    renderEditorArea(store);

    expect(mockRequestHarnessGitCleanup).toHaveBeenCalledWith(expect.any(Function), "/ws/file.ts");
  });

  it("renders git diff tabs with syntax highlighting enabled in unified mode", () => {
    const tab = {
      ...makeProjectFileTab({
        id: "git-diff:/ws/file.ts",
        name: "file.ts (diff)",
        path: "/ws/file.ts",
      }),
      kind: "git-diff" as const,
      isReadOnly: true,
    };
    const state = makeTabStoreState([tab], tab.id);
    state.git = {
      ...state.git,
      selectedDiffPath: "/ws/file.ts",
      diffOriginalContent: "old git",
      diffModifiedContent: "new git",
    };
    const store = createTestStore(state);

    renderEditorArea(store);

    const diff = screen.getByTestId("git-read-only-diff-viewer");
    expect(diff.getAttribute("data-original")).toBe("old git");
    expect(diff.getAttribute("data-modified")).toBe("new git");
    expect(diff.getAttribute("data-split-view")).toBe("false");
    expect(diff.getAttribute("data-enable-syntax-highlight")).toBe("true");
    expect(diff.getAttribute("data-syntax-highlight-language")).toBe("typescript");
  });

  it("renders the Sidebar image instead of text and retains it through same-path refresh", () => {
    const tab = {
      ...makeProjectFileTab({ id: "git-diff:/ws/image.png", path: "/ws/image.png" }),
      kind: "git-diff" as const,
      isReadOnly: true,
    };
    const state = makeTabStoreState([tab], tab.id);
    state.git = {
      ...state.git,
      selectedDiffPath: tab.path,
      diffOriginalContent: "",
      diffModifiedContent: "",
      diffPreview: { kind: "image", source: "working-tree", mime: "image/png", data: "YWJj" },
    };
    const store = createTestStore(state);
    renderEditorArea(store);
    const image = screen.getByRole("img", { name: /image.png/ });
    expect(screen.queryByTestId("git-read-only-diff-viewer")).toBeNull();
    act(() =>
      store.dispatch(
        gitSlice.actions.gitDiffLoadStarted({ path: tab.path, requestId: "image-refresh" }),
      ),
    );
    expect(screen.getByRole("img", { name: /image.png/ })).toBe(image);
    expect(screen.queryByText("Loading diff")).toBeNull();
  });

  it("retains the git viewer and scroll container while the same comparison refreshes", () => {
    const tab = {
      ...makeProjectFileTab({ id: "git-diff:/ws/file.ts", path: "/ws/file.ts" }),
      kind: "git-diff" as const,
      isReadOnly: true,
    };
    const state = makeTabStoreState([tab], tab.id);
    state.git = {
      ...state.git,
      selectedDiffPath: tab.path,
      diffOriginalContent: "",
      diffModifiedContent: "new file",
      diffNotice: "New file — no HEAD version yet.",
    };
    const store = createTestStore(state);
    renderEditorArea(store);
    const viewer = screen.getByTestId("git-read-only-diff-viewer");
    const scroll = viewer.parentElement;
    const text = viewer.querySelector("pre")?.firstChild;
    const selection = window.getSelection();
    assert(scroll && text && selection, "Expected a scroll container, diff text and DOM selection");
    scroll.scrollTop = 80;
    const range = document.createRange();
    range.selectNodeContents(text);
    selection.removeAllRanges();
    selection.addRange(range);
    act(() =>
      store.dispatch(gitSlice.actions.gitDiffLoadStarted({ path: tab.path, requestId: "refresh" })),
    );
    expect(screen.queryByText("Loading diff")).toBeNull();
    expect(screen.getByTestId("git-read-only-diff-viewer")).toBe(viewer);
    expect(viewer.parentElement).toBe(scroll);
    expect(scroll.scrollTop).toBe(80);
    expect(viewer.querySelector("pre")?.firstChild).toBe(text);
    expect(selection.anchorNode).toBe(text);
    expect(screen.getByText("New file — no HEAD version yet.")).toBeDefined();
    act(() =>
      store.dispatch(
        gitSlice.actions.gitDiffLoaded({
          path: tab.path,
          requestId: "refresh",
          original: "",
          modified: "new file",
          notice: "New file — no HEAD version yet.",
        }),
      ),
    );
    expect(viewer.querySelector("pre")?.firstChild).toBe(text);
    expect(selection.anchorNode).toBe(text);
    expect(scroll.scrollTop).toBe(80);
  });

  it("does not keep heavy read-only diff DOM mounted for inactive diff tabs", () => {
    const activeTab = {
      ...makeProjectFileTab({
        id: "git-diff:/ws/active.ts",
        name: "active.ts (diff)",
        path: "/ws/active.ts",
      }),
      kind: "git-diff" as const,
      isReadOnly: true,
    };
    const inactiveTab = {
      ...makeProjectFileTab({
        id: "git-diff:/ws/inactive.ts",
        name: "inactive.ts (diff)",
        path: "/ws/inactive.ts",
      }),
      kind: "git-diff" as const,
      isReadOnly: true,
    };
    const state = makeTabStoreState([activeTab, inactiveTab], activeTab.id);
    state.git = {
      ...state.git,
      selectedDiffPath: "/ws/active.ts",
      diffOriginalContent: "old active",
      diffModifiedContent: "new active",
    };
    const store = createTestStore(state);

    renderEditorArea(store);

    expect(screen.getAllByTestId("git-read-only-diff-viewer")).toHaveLength(1);
  });
});
