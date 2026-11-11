// @ts-nocheck
import { createRemoteCiRepair } from "../services/remoteCiRepair";
vi.mock("../services/remoteCiRepair", () => ({ createRemoteCiRepair: vi.fn() }));
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { configureStore } from "@reduxjs/toolkit";
import React from "react";
import { openIndicatorDetails, renderWithProviders } from "./test-utils";
import { EditorArea } from "../surfaces/EditorArea";
import { NewPiSessionModeDialog } from "../features/session-launch/ui/NewPiSessionModeDialog";
import type { GitRepoStatus } from "../shared/git";
import type { OpenTab, MarkdownMode } from "../shared/editorTabs";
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
import { uiPrefsSlice } from "../store/slices/uiPrefsSlice";
import {
  harnessSlice,
  userLiveSessionChanged,
  piRpcSessionUnregistered,
} from "../store/slices/harnessSlice";
import { usePiSessionShell } from "../features/session-launch/hooks/usePiSessionShell";
import { sessionsSlice } from "../store/slices/sessionsSlice";
import { gitSlice } from "../features/git/state/gitSlice";
import { workspaceSlice, workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { makeWorkspaceSummary } from "./factories/workspace";
import { selectionSlice } from "../features/workspace/state/selectionSlice";
import { recentsSlice } from "../features/editor/state/recentsSlice";
import { ciMonitorSlice } from "../features/monitoring/state/ciMonitorSlice";
import {
  remoteCiMonitorSlice,
  remoteCiMonitorSnapshotReceived,
} from "../features/monitoring/state/remoteCiMonitorSlice";
import { branchSnapshot, protectedBranch } from "./factories/branchHealth";
import { piRpcSlice } from "../features/session-interaction/state/piRpcSlice";
import { diffRecordsSlice } from "../store/slices/diffRecordsSlice";
import { makeProjectFileTab } from "./factories/index";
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
  mockReadWorkspacePromptTemplate,
} = vi.hoisted(() => {
  const contentById: Record<string, string> = {
    "guided-create-task":
      "{{launchContextBlock}}\n{{workspaceContext}}\n{{inputContextBlock}}\n{{operatorOverrideProtocolBlock}} {{executionFirstAnalysisBlock}} {{readyToCreateContractBlock}} {{artifactOwnershipBlock}} {{technicalSpecContractBlock}} {{deviationContractBlock}}",
    "epic-assistant":
      "Pivan epic assistant focused on {{epicId}} — {{epicSlug}}. Use this session primarily as an advisory and operational companion.\n\nTask-creation decision order:\nOperational/read-only requests do not imply or authorize task creation. Do not create task files while waiting for that answer. Do not bypass ticket boundaries.\nRead {{epicPath}}/epic.md and {{reposPath}}. {{epicStatus}} {{workspaceRoot}}",
    "harness-sync-repair": "Pivan harness-sync repair Pi session\n{{diagnosticsBlock}}",
    "local-harness-check-repair":
      "Pivan local harness Check repair Pi session\n{{diagnosticsBlock}}",
    "remote-ci-repair": "Pivan remote CI repair Pi session\n{{REMOTE_CI_EVIDENCE}}",
  };
  return {
    mockRequestHarnessGitCleanup: vi.fn(),
    mockKanbanFilterToggle: vi.fn(),
    mockCiIndicatorOpenUrl: vi.fn(() => Promise.resolve()),
    mockTauriInvoke: vi.fn(),
    mockTauriEventHandlers: {} as Record<string, (event: { payload: unknown }) => void>,
    mockReadWorkspacePromptTemplate: vi.fn(async (id: string) => ({
      id,
      relativePath: `.agents/prompts/${id}.md`,
      path: `/ws/.agents/prompts/${id}.md`,
      content: contentById[id] ?? "{{diagnosticsBlock}}",
    })),
  };
});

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
      ciMonitor: ciMonitorSlice.reducer,
      remoteCiMonitor: remoteCiMonitorSlice.reducer,
      piRpc: piRpcSlice.reducer,
      diffRecords: diffRecordsSlice.reducer,
    },
    preloadedState: initialState as any,
  });
}

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

vi.mock("@tauri-apps/api/core", () => ({
  invoke: mockTauriInvoke,
}));
vi.mock("../services/window", () => ({ isWindowDisplayed: async () => true }));

vi.mock("@tauri-apps/plugin-opener", () => ({
  openUrl: mockCiIndicatorOpenUrl,
}));

vi.mock("../services/promptTemplates", () => ({
  readWorkspacePromptTemplate: mockReadWorkspacePromptTemplate,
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
  const { ReadOnlyDiffViewer: RealDiffViewer } = await importOriginal();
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
      onRemoteCiRepair,
    }: {
      onFilterToolbarStateChange?: (
        state: { filtersCollapsed: boolean; toggleFilters: () => void } | null,
      ) => void;
      onRemoteCiRepair?: (
        task: unknown,
        request: unknown,
        selection: string,
        action: string,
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
          <button
            type="button"
            onClick={() =>
              onRemoteCiRepair?.(
                {
                  id: "T0713",
                  slug: "editor-area-pi-session-launch-boundary-refactor",
                  path: "/ws/epics/E0007-repohub-gui/T0713-editor-area-pi-session-launch-boundary-refactor",
                  statusText: "🟡 In progress",
                  kanban: {
                    remoteCi: {
                      activeRequests: [],
                      runHistory: [
                        {
                          runId: 99,
                          attempt: 1,
                          runUrl: "https://github.example/runs/old",
                          repository: {
                            label: "repohub-gui",
                            owner: "example-org",
                            name: "repohub-gui",
                          },
                          workflow: { id: "ci", name: "CI", path: ".github/workflows/ci.yaml" },
                          branch: "feature/old",
                          headSha: "old-sha",
                          status: "completed",
                          conclusion: "failure",
                          observedAt: "2026-07-24T09:00:00Z",
                          requestIds: ["other-request"],
                          epicId: "E0007",
                          taskId: "T0713",
                          checks: [],
                        },
                        {
                          runId: 101,
                          attempt: 2,
                          runUrl: "https://github.example/runs/selected",
                          repository: {
                            label: "repohub-gui",
                            owner: "example-org",
                            name: "repohub-gui",
                          },
                          workflow: { id: "ci", name: "CI", path: ".github/workflows/ci.yaml" },
                          branch: "feature/t0713",
                          headSha: "selected-sha",
                          status: "completed",
                          conclusion: "failure",
                          observedAt: "2026-07-24T10:00:00Z",
                          requestIds: ["selected-request"],
                          epicId: "E0007",
                          taskId: "T0713",
                          checks: [
                            {
                              name: "Lint / Format / TS Build",
                              status: "completed",
                              conclusion: "failure",
                              detailsUrl: "https://github.example/checks/lint",
                            },
                          ],
                        },
                      ],
                    },
                  },
                },
                {
                  requestId: "selected-request",
                  epicId: "E0007",
                  epicPath: "/ws/epics/E0007-repohub-gui",
                  taskId: "T0713",
                  taskPath:
                    "/ws/epics/E0007-repohub-gui/T0713-editor-area-pi-session-launch-boundary-refactor",
                  repository: { label: "repohub-gui", owner: "example-org", name: "repohub-gui" },
                  kind: "feature",
                  workflow: { id: "ci", name: "CI", path: ".github/workflows/ci.yaml" },
                  requiredChecks: ["Lint / Format / TS Build"],
                  targetBranch: "main",
                  targetRef: "refs/heads/main",
                  requiredSha: "required-sha",
                  pullRequest: { number: 713, url: "https://github.example/pr/713" },
                  registeredAt: "2026-07-24T09:30:00Z",
                  state: "failed",
                  lastObservation: {
                    runId: 101,
                    runUrl: "https://github.example/runs/selected",
                    branch: "feature/t0713",
                    headSha: "selected-sha",
                    status: "completed",
                    conclusion: "failure",
                    observedAt: "2026-07-24T10:00:00Z",
                    error: "lint failed",
                    checks: [],
                  },
                },
                "verified-selected-job",
                "create-only",
              )
            }
          >
            Trigger remote CI repair
          </button>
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
  relativeTime: vi.fn(() => "1m ago"),
  workspaceRelativePath: vi.fn((path: string) => path),
}));

vi.mock("../features/cockpit/domain/cockpit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../features/cockpit/domain/cockpit")>()),
  DIFF_EDIT_WINDOW_SIZE: 5,
  computeEditWindow: (edits: unknown[], windowStart: number) => {
    const visibleEdits = edits.slice(windowStart, windowStart + 5);
    return {
      visibleEdits,
      windowEnd: windowStart + visibleEdits.length,
      olderCount: windowStart,
      newerCount: Math.max(0, edits.length - windowStart - visibleEdits.length),
    };
  },
  initialWindowStart: () => 0,
  canShowAllEdits: () => true,
}));

vi.mock("../lib/format", () => ({
  formatError: vi.fn(() => "mock error"),
  formatRelativeTime: vi.fn(() => "just now"),
}));

vi.mock("../features/git/state/explicitCleanup", () => ({
  requestHarnessGitCleanup: (dispatch: unknown, reasonPath: string, options?: unknown) =>
    mockRequestHarnessGitCleanup(dispatch, reasonPath, options),
}));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const WORKSPACE_CI_ERROR_PERSISTENCE_DELAY_MS = 60_000;

function renderEditorArea(store = createTestStore()) {
  const setIsWhatsLeftExpanded = vi.fn();
  return {
    ...renderWithProviders(
      React.createElement(EditorArea, {
        isWhatsLeftExpanded: false,
        setIsWhatsLeftExpanded,
      }),
      { store },
    ),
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
      sessionActivity: {},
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
      if (command === "read_workspace_prompt_template") {
        const id = String(args?.id ?? "epic-assistant");
        const contentById: Record<string, string> = {
          "guided-create-task":
            "{{launchContextBlock}}\n{{workspaceContext}}\n{{inputContextBlock}}\n{{operatorOverrideProtocolBlock}} {{executionFirstAnalysisBlock}} {{readyToCreateContractBlock}} {{artifactOwnershipBlock}} {{technicalSpecContractBlock}} {{deviationContractBlock}}",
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
    expect(
      document.querySelector(".memory-sparkline polyline")!.getAttribute("points")!.split(" "),
    ).toHaveLength(2);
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
    expect(document.querySelector(".memory-sparkline circle")).not.toBeNull();
    fireEvent.keyDown(trigger, { key: "Escape" });
    fireEvent.click(screen.getByTitle("Open live cockpit (⌘5)"));
    await act(async () => {});
    fireEvent.click(screen.getByTitle("Open Kanban board (⌘6)"));
    await act(async () => {});
    act(() => store.dispatch(userTabActivated(file.id)));
    expect(container.querySelector(".memory-indicator")).toBe(trigger);
    openIndicatorDetails(trigger);
    expect(document.querySelector(".memory-sparkline circle")).not.toBeNull();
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
    const snapshot = {
      state: "ready",
      path: "/ws/tool.log",
      text: "live",
      size: 4,
      start: 0,
      version: "1",
      omittedPrefix: false,
      message: null,
    };
    const previousInvoke = mockTauriInvoke.getMockImplementation();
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
    for (const hide of [
      () => fireEvent.click(screen.getByRole("button", { name: "Open Kanban board" })),
      () => fireEvent.click(screen.getByRole("button", { name: "Open live cockpit" })),
      () => store.dispatch(gitDiffTabOpened({ path: "/ws/change.ts" })),
      () =>
        store.dispatch(tabOpened(makeProjectFileTab({ id: "neighbor", path: "/ws/readme.md" }))),
    ]) {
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
      store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/ws" })));
      const artifact = {
        ...makeProjectFileTab({ id: "artifact", name: "plan.md" }),
        kind: "task-artifact",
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
      expect(screen.getByRole("img", { name: "sample.png" })).toBeDefined();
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
      expect(screen.getByRole("button", { name: "Open Editor" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      expect(screen.getByRole("button", { name: "Open Editor" }).className).toContain(" active");
      for (const name of ["Open live cockpit", "Open Kanban board"])
        expect(screen.getByRole("button", { name })).toHaveAttribute("aria-pressed", "false");
      expect(screen.getByRole("button", { name: "Refresh" })).toHaveAttribute(
        "title",
        "Refresh log",
      );
      expect(screen.getByRole("checkbox", { name: "Auto-refresh" })).toBeChecked();
      expect(screen.queryByTitle("Refresh content")).toBeNull();
      const logId = store.getState().tabs.activeTabId!;
      fireEvent.click(screen.getByRole("button", { name: "Open Kanban board" }));
      expect(screen.queryByRole("checkbox", { name: "Auto-refresh" })).toBeNull();
      expect(store.getState().tabs.activeTabId).toBe(logId);
      expect(screen.getByRole("button", { name: "Open Kanban board" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      expect(screen.getByRole("button", { name: "Open Editor" })).toHaveAttribute(
        "aria-pressed",
        "false",
      );
      act(() => store.dispatch(userTabActivated(logId)));
      fireEvent.click(screen.getByRole("button", { name: "Open live cockpit" }));
      expect(screen.getByRole("button", { name: "Open Editor" })).toHaveAttribute(
        "aria-pressed",
        "false",
      );
      act(() => store.dispatch(gitDiffTabOpened({ path: "/ws/change.ts" })));
      expect(screen.getByRole("button", { name: "Open Editor" })).toHaveAttribute(
        "aria-pressed",
        "false",
      );
      act(() => store.dispatch(logAutoRefreshChanged({ tabId: logId, enabled: false })));
      const retained = store.getState().tabs.byId[logId];
      const openEditor = () =>
        gesture === "click"
          ? fireEvent.click(screen.getByRole("button", { name: "Open Editor" }))
          : fireEvent.keyDown(window, { key: "7", metaKey: true });
      for (const leave of ["Open live cockpit", "Open Kanban board", "Open Kanban board"]) {
        fireEvent.click(screen.getByRole("button", { name: leave }));
        const request = store.getState().tabs.activationRequestId;
        openEditor();
        expect(store.getState().tabs.activationRequestId).toBe(request + 1);
        expect(store.getState().tabs.activeTabId).toBe(logId);
        // The real preview captures its view on unmount; value/lifetime must survive.
        expect(store.getState().tabs.byId[logId]).toEqual(retained);
        expect(screen.queryByTestId("mock-kanban-board")).toBeNull();
        expect(screen.getByRole("region", { name: "Log text" })).toHaveTextContent("tool output");
        expect(screen.getByRole("checkbox", { name: "Auto-refresh" })).not.toBeChecked();
      }
      act(() => store.dispatch(userTabClosed(logId)));
      openEditor();
      expect(screen.getByRole("img", { name: "sample.png" })).toBeDefined();
      expect(screen.queryByRole("checkbox", { name: "Auto-refresh" })).toBeNull();
      act(() => store.dispatch(userTabClosed(image.id)));
      fireEvent.keyDown(window, { key: "7", metaKey: true });
      expect(store.getState().tabs.activeTabId).toBe(artifact.id);
      expect(store.getState().tabs.byId[artifact.id]).toEqual(artifact);
      expect(screen.getByRole("button", { name: "Open Editor" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      act(() => store.dispatch(userTabClosed(artifact.id)));
      fireEvent.keyDown(window, { key: "7", metaKey: true });
      expect(screen.getByText("No file to view")).toBeDefined();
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

  it("opens the cockpit in one click when Kanban is overlaying an active cockpit tab", async () => {
    const fileTab = makeProjectFileTab({ id: "project:/ws/notes.md", name: "notes.md" });
    const state = makeTabStoreState([fileTab], LIVE_COCKPIT_TAB_ID);
    state.tabs.previousActiveTabId = fileTab.id;
    state.uiPrefs.cockpitVisible = true;
    const store = createTestStore(state);
    renderEditorArea(store);

    fireEvent.click(screen.getByTitle("Open Kanban board (⌘6)"));
    expect(screen.getByTestId("mock-kanban-board")).toBeDefined();

    fireEvent.click(screen.getByTitle("Open live cockpit (⌘5)"));

    await waitFor(() => expect(screen.getByTestId("mock-cockpit-pane")).toBeDefined());
    expect(screen.queryByTestId("mock-kanban-board")).toBeNull();
    expect(store.getState().uiPrefs.cockpitVisible).toBe(true);
    expect(store.getState().tabs.activeTabId).toBe(LIVE_COCKPIT_TAB_ID);
  });

  it("reveals cockpit when a repeated live-cockpit activation occurs under Kanban", async () => {
    const fileTab = makeProjectFileTab({ id: "project:/ws/notes.md", name: "notes.md" });
    const state = makeTabStoreState([fileTab], LIVE_COCKPIT_TAB_ID);
    state.tabs.previousActiveTabId = fileTab.id;
    state.uiPrefs.cockpitVisible = true;
    const store = createTestStore(state);
    renderEditorArea(store);

    fireEvent.click(screen.getByTitle("Open Kanban board (⌘6)"));
    expect(screen.getByTestId("mock-kanban-board")).toBeDefined();

    store.dispatch(userTabActivated(LIVE_COCKPIT_TAB_ID));

    await waitFor(() => expect(screen.getByTestId("mock-cockpit-pane")).toBeDefined());
    expect(screen.queryByTestId("mock-kanban-board")).toBeNull();
    expect(store.getState().tabs.activeTabId).toBe(LIVE_COCKPIT_TAB_ID);
  });

  it("reveals cockpit from a file tab when a Pi session row requests live cockpit", async () => {
    const fileTab = makeProjectFileTab({ id: "project:/ws/notes.md", name: "notes.md" });
    const store = createTestStore(makeTabStoreState([fileTab], fileTab.id));
    renderEditorArea(store);

    store.dispatch(uiPrefsSlice.actions.cockpitRailPanelSet("session"));
    store.dispatch(uiPrefsSlice.actions.cockpitShown());
    store.dispatch(userTabActivated(LIVE_COCKPIT_TAB_ID));

    await waitFor(() => expect(screen.getByTestId("mock-cockpit-pane")).toBeDefined());
    expect(screen.queryByTestId("mock-kanban-board")).toBeNull();
    expect(store.getState().uiPrefs.activeCockpitRailPanel).toBe("session");
    expect(store.getState().tabs.activeTabId).toBe(LIVE_COCKPIT_TAB_ID);
  });

  it("reveals cockpit from a normal file tab when a Pi session row requests live cockpit", async () => {
    const fileTab = makeProjectFileTab({ id: "project:/ws/notes.md", name: "notes.md" });
    const store = createTestStore(makeTabStoreState([fileTab], fileTab.id));
    renderEditorArea(store);

    store.dispatch(uiPrefsSlice.actions.cockpitRailPanelSet("session"));
    store.dispatch(uiPrefsSlice.actions.cockpitShown());
    store.dispatch(userTabActivated(LIVE_COCKPIT_TAB_ID));

    await waitFor(() => expect(screen.getByTestId("mock-cockpit-pane")).toBeDefined());
    expect(screen.queryByText("notes.md")).toBeNull();
    expect(store.getState().tabs.activeTabId).toBe(LIVE_COCKPIT_TAB_ID);
  });

  it("opens the cockpit with ⌘5 when Kanban is overlaying an active cockpit tab", async () => {
    const fileTab = makeProjectFileTab({ id: "project:/ws/notes.md", name: "notes.md" });
    const state = makeTabStoreState([fileTab], LIVE_COCKPIT_TAB_ID);
    state.tabs.previousActiveTabId = fileTab.id;
    state.uiPrefs.cockpitVisible = true;
    const store = createTestStore(state);
    renderEditorArea(store);

    fireEvent.click(screen.getByTitle("Open Kanban board (⌘6)"));
    expect(screen.getByTestId("mock-kanban-board")).toBeDefined();

    fireEvent.keyDown(window, { key: "5", metaKey: true });

    await waitFor(() => expect(screen.getByTestId("mock-cockpit-pane")).toBeDefined());
    expect(screen.queryByTestId("mock-kanban-board")).toBeNull();
    expect(store.getState().uiPrefs.cockpitVisible).toBe(true);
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

  it("renders breadcrumb with active file name", () => {
    const tab = makeProjectFileTab({ id: "tab-1", name: "file1.ts" });
    const store = createTestStore(makeTabStoreState([tab], tab.id));
    renderEditorArea(store);
    expect(screen.getByText("file1.ts")).toBeDefined();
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

  it("keeps only non-shortcut toolbar actions in grouped natural order", () => {
    const store = createTestStore(makeTabStoreState([]));
    const { container } = renderEditorArea(store);

    expect(screen.queryByTitle("Recent files (⌘E)")).toBeNull();
    expect(screen.queryByTitle("Recent AI messages (⌘⇧E)")).toBeNull();

    const toolbar = container.querySelector(".editor-toolbar-actions");
    expect(toolbar).toBeTruthy();

    const actionTitles = Array.from(
      toolbar?.querySelectorAll("button[title], .workspace-ci-indicator, .memory-indicator") ?? [],
    ).map((element) => {
      if (element.classList.contains("workspace-ci-indicator")) return "workspace-ci-indicator";
      if (element.classList.contains("memory-indicator")) return "memory-indicator";
      return element.getAttribute("title") ?? element.className;
    });

    expect(actionTitles).toEqual([
      "New AI Session (⌘⇧N)",
      "Filters",
      "Velocity",
      "Open live cockpit (⌘5)",
      "Open Kanban board (⌘6)",
      "Open Editor (⌘7)",
      "App Settings",
      "Scheduler",
      "About Pivan",
      "memory-indicator",
    ]);

    const groupTitles = Array.from(toolbar?.querySelectorAll(".editor-toolbar-group") ?? []).map(
      (group) =>
        Array.from(group.querySelectorAll("button[title], button.memory-indicator")).map(
          (button) =>
            button.classList.contains("memory-indicator")
              ? "memory-indicator"
              : (button.getAttribute("title") ?? ""),
        ),
    );

    expect(groupTitles).toEqual([
      ["New AI Session (⌘⇧N)", "Filters", "Velocity"],
      ["Open live cockpit (⌘5)", "Open Kanban board (⌘6)", "Open Editor (⌘7)"],
      ["App Settings", "Scheduler", "About Pivan"],
      ["memory-indicator"],
    ]);
    expect(toolbar?.querySelectorAll(".editor-toolbar-divider")).toHaveLength(3);

    const featuredButtons = Array.from(
      toolbar?.querySelectorAll(".editor-action-btn--featured") ?? [],
    );
    expect(featuredButtons.map((button) => button.getAttribute("title"))).toEqual([
      "Open live cockpit (⌘5)",
      "Open Kanban board (⌘6)",
      "Open Editor (⌘7)",
    ]);
    expect(screen.queryByTitle("Create task (⌘⇧T)")).toBeNull();

    const newPiButton = screen.getByTitle("New AI Session (⌘⇧N)");
    expect(newPiButton).toHaveAttribute("aria-label", "New AI Session");
    expect(newPiButton.querySelector(".editor-action-shortcut")?.textContent?.trim()).toBe("⌘⇧N");

    const cockpitButton = screen.getByTitle("Open live cockpit (⌘5)");
    const kanbanButton = screen.getByTitle("Open Kanban board (⌘6)");
    expect(cockpitButton).toHaveTextContent("Cockpit");
    expect(cockpitButton.querySelector(".editor-action-shortcut")?.textContent?.trim()).toBe("⌘5");
    expect(cockpitButton).toHaveAttribute("aria-label", "Open live cockpit");
    expect(kanbanButton).toHaveTextContent("Kanban");
    expect(kanbanButton.querySelector(".editor-action-shortcut")?.textContent?.trim()).toBe("⌘6");
    expect(kanbanButton).toHaveAttribute("aria-label", "Open Kanban board");

    const aboutButton = screen.getByTitle("About Pivan");
    const statusGroup = aboutButton.parentElement?.nextElementSibling?.nextElementSibling;
    const ciIndicators = container.querySelectorAll(".workspace-ci-indicator");
    const memoryIndicator = container.querySelector(".memory-indicator");
    const finalDivider = aboutButton.parentElement?.nextElementSibling;

    expect(ciIndicators).toHaveLength(0);
    expect(memoryIndicator).toBeTruthy();
    expect(finalDivider).toHaveClass("editor-toolbar-divider");
    expect(statusGroup).toHaveClass("editor-toolbar-group", "editor-toolbar-group--status");
    expect(statusGroup?.contains(memoryIndicator)).toBe(true);
  });

  it("shows bounded refresh only for individual markdown file tabs", () => {
    const markdownTab = makeProjectFileTab({
      id: "project-file:/ws/notes.md",
      name: "notes.md",
      path: "/ws/notes.md",
      isMarkdown: true,
    });
    const store = createTestStore(makeTabStoreState([markdownTab], markdownTab.id));
    renderEditorArea(store);

    expect(screen.getByTitle("Refresh content")).toBeDefined();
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

  it("hides a compact successful local harness check from the toolbar", () => {
    const state = makeTabStoreState([]);
    state.ciMonitor = {
      recordsByTaskPath: {},
      workspaceHealth: {
        source: "local-harness",
        repository: null,
        branch: "selected workspace",
        state: "passed",
        summary: "Local harness check passed: harness validation",
        checkedAt: "2026-07-10T13:08:00Z",
        runId: null,
        runName: "Local harness checks",
        runUrl: null,
        headSha: null,
        failingChecks: [],
        pendingChecks: [],
        error: null,
      },
      inFlight: false,
      lastSweepAt: "2026-07-10T13:08:00Z",
      lastError: null,
    };
    renderEditorArea(createTestStore(state));

    expect(screen.queryByText("CI ✓")).toBeNull();
    expect(screen.queryByRole("status", { name: /Local harness Check passed/i })).toBeNull();
  });

  it("hides compact pending harness/control CI state", () => {
    mockCiIndicatorOpenUrl.mockClear();
    const state = makeTabStoreState([]);
    state.ciMonitor = {
      recordsByTaskPath: {},
      workspaceHealth: {
        source: "harness-control",
        repository: "OWNER/pivan-workspace",
        branch: "main",
        state: "pending",
        summary: "Harness/control CI running: Harness Guardrails",
        checkedAt: "2026-06-19T00:01:00Z",
        runId: 42,
        runName: "Harness Guardrails",
        runUrl: "https://github.com/OWNER/pivan-workspace/actions/runs/42",
        headSha: "abc123",
        failingChecks: [],
        pendingChecks: [
          {
            name: "Harness Guardrails",
            status: "in_progress",
            conclusion: null,
            detailsUrl: null,
          },
        ],
        error: null,
      },
      inFlight: false,
      lastSweepAt: "2026-06-19T00:01:00Z",
      lastError: null,
    };
    renderEditorArea(createTestStore(state));

    expect(screen.queryByText("CI …")).toBeNull();
    expect(screen.queryByRole("button", { name: /Harness\/control CI pending/i })).toBeNull();
    expect(mockCiIndicatorOpenUrl).not.toHaveBeenCalled();
  });

  it("opens repository Actions for completed harness/control CI even when a previous run URL is present", () => {
    vi.useFakeTimers();
    mockCiIndicatorOpenUrl.mockClear();
    const state = makeTabStoreState([]);
    state.ciMonitor = {
      recordsByTaskPath: {},
      workspaceHealth: {
        source: "harness-control",
        repository: "OWNER/pivan-workspace",
        branch: "main",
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
        pendingChecks: [],
        error: "guardrail failed",
      },
      inFlight: false,
      lastSweepAt: "2026-06-19T00:01:00Z",
      lastError: null,
    };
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

  it("hides unknown-repository harness/control CI", () => {
    const state = makeTabStoreState([]);
    state.ciMonitor = {
      recordsByTaskPath: {},
      workspaceHealth: {
        source: "harness-control",
        repository: null,
        branch: "main",
        state: "unknown",
        summary: "Harness/control CI status unknown",
        checkedAt: "2026-06-19T00:01:00Z",
        runId: null,
        runName: null,
        runUrl: null,
        headSha: null,
        failingChecks: [],
        pendingChecks: [],
        error: null,
      },
      inFlight: false,
      lastSweepAt: "2026-06-19T00:01:00Z",
      lastError: null,
    };
    const { container } = renderEditorArea(createTestStore(state));

    expect(screen.queryByText("CI ?")).toBeNull();
    expect(screen.queryByRole("status", { name: /Harness\/control CI unknown/i })).toBeNull();
    expect(container.querySelector("button.workspace-ci-indicator")).toBeNull();
  });

  it.each([false, true])(
    "keeps legacy task counts unavailable while Local Check retains its delay (task detail: %s)",
    (withTaskDetail) => {
      vi.useFakeTimers();
      const state = makeTabStoreState([]);
      state.workspace = { ...state.workspace, summary: makeWorkspaceSummary({ root: "/ws" }) };
      state.ciMonitor = {
        recordsByTaskPath: {},
        workspaceHealth: {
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
          pendingChecks: [],
          error: "INDEX audit failed",
        },
        inFlight: false,
        lastSweepAt: "2026-07-10T13:08:00Z",
        lastError: null,
      };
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

  it("opens the New AI Session mode dialog with the toolbar button and ⌘⇧N shortcut", async () => {
    const store = createTestStore(makeTabStoreState([]));
    renderEditorArea(store);

    fireEvent.click(screen.getByTitle("New AI Session (⌘⇧N)"));
    // Dialog should appear instead of calling openPiSession immediately
    await waitFor(() =>
      expect(screen.getByRole("dialog", { name: "New AI Session" })).toBeTruthy(),
    );
    const dialog = screen.getByRole("dialog", { name: "New AI Session" });
    const modeGroup = within(dialog).getByRole("group", { name: "Session mode" });
    expect(
      within(modeGroup)
        .getAllByRole("radio")
        .map((radio) => radio.getAttribute("value")),
    ).toEqual(["create-task", "epic-assistant", "resume", "plain"]);
    expect(within(modeGroup).getByLabelText(/Create task/)).toBeChecked();
    expect(dialog).toHaveClass("new-pi-session-mode-dialog");
    expect(dialog).toHaveAttribute("data-mode", "create-task");
    const actionRow = dialog.querySelector(".new-pi-session-mode-actions");
    expect(actionRow).toBeInTheDocument();
    expect(actionRow?.parentElement).toBe(dialog);
    expect(dialog.lastElementChild).toBe(actionRow);
    const autostart = within(dialog).getByRole("checkbox", { name: "Autostart implementation" });
    expect(
      within(dialog).getAllByRole("checkbox", { name: "Autostart implementation" }),
    ).toHaveLength(1);
    expect(Array.from(actionRow!.querySelectorAll("input, button"))).toEqual([
      autostart,
      within(dialog).getByRole("button", { name: "Cancel" }),
      within(dialog).getByRole("button", { name: "Proceed" }),
    ]);
    expect(within(dialog).getByLabelText("Task type")).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Rough idea")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Proceed" })).toBeDisabled();
    expect(mockOpenPiSession).not.toHaveBeenCalled();

    // Switch all modes before canceling to pin the stable frame and bottom action-row contract.
    fireEvent.click(within(modeGroup).getByLabelText(/Resume existing session/));
    expect(within(modeGroup).getByLabelText(/Resume existing session/)).toBeChecked();
    expect(dialog).toHaveAttribute("data-mode", "resume");
    expect(within(dialog).queryByRole("checkbox", { name: "Autostart implementation" })).toBeNull();
    expect(dialog.querySelector(".new-pi-session-mode-actions")?.parentElement).toBe(dialog);
    expect(dialog.lastElementChild).toBe(dialog.querySelector(".new-pi-session-mode-actions"));

    fireEvent.click(within(modeGroup).getByLabelText(/Epic assistant/));
    expect(within(modeGroup).getByLabelText(/Epic assistant/)).toBeChecked();
    expect(dialog).toHaveAttribute("data-mode", "epic-assistant");
    expect(within(dialog).queryByRole("checkbox", { name: "Autostart implementation" })).toBeNull();
    expect(dialog.querySelector(".new-pi-session-mode-actions")?.parentElement).toBe(dialog);
    expect(dialog.lastElementChild).toBe(dialog.querySelector(".new-pi-session-mode-actions"));

    fireEvent.click(within(modeGroup).getByLabelText(/Plain session/));
    expect(within(modeGroup).getByLabelText(/Plain session/)).toBeChecked();
    expect(dialog).toHaveAttribute("data-mode", "plain");
    expect(within(dialog).queryByRole("checkbox", { name: "Autostart implementation" })).toBeNull();
    expect(dialog.querySelector(".new-pi-session-mode-actions")?.parentElement).toBe(dialog);
    expect(dialog.lastElementChild).toBe(dialog.querySelector(".new-pi-session-mode-actions"));
    fireEvent.click(screen.getByText("Cancel"));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "New AI Session" })).toBeNull(),
    );

    // ⌘⇧N opens the dialog too
    fireEvent.keyDown(window, { key: "n", metaKey: true, shiftKey: true });
    const reopenedDialog = await screen.findByRole("dialog", { name: "New AI Session" });
    expect(within(reopenedDialog).getByLabelText(/Create task/)).toBeChecked();

    // Plain mode triggers the existing manual open contract: no name, label, prompt, or resume picker.
    fireEvent.click(within(reopenedDialog).getByLabelText(/Plain session/));
    fireEvent.click(within(reopenedDialog).getByText("Start plain session"));
    await waitFor(() =>
      expect(mockOpenPiSession).toHaveBeenCalledWith({ showCockpit: true, overrides: undefined }),
    );
    expect(store.getState().uiPrefs.sidebarView).toBe("pi-sessions");
    expect(store.getState().uiPrefs.activeCockpitRailPanel).toBe("session");
    expect(store.getState().tabs.activeTabId).toBe(LIVE_COCKPIT_TAB_ID);
  });

  it("starts Create task mode from the unified dialog with inline intake", async () => {
    const state = makeTabStoreState([]);
    state.workspace.summary = {
      root: "/ws",
      epics: [
        {
          id: "E0002",
          slug: "cli-harness",
          path: "/ws/epics/E0002-cli-harness",
          statusText: "✅ Done",
          tasks: [],
        },
        {
          id: "E0010",
          slug: "recent-operator-flow",
          path: "/ws/epics/E0010-recent-operator-flow",
          statusText: "🟡 In progress",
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

    fireEvent.click(screen.getByTitle("New AI Session (⌘⇧N)"));
    const dialog = await screen.findByRole("dialog", { name: "New AI Session" });
    expect(within(dialog).getByLabelText(/Create task/)).toBeChecked();
    expect(dialog).toHaveAttribute("data-mode", "create-task");
    expect(dialog).toHaveClass("new-pi-session-mode-dialog--create-task");

    expect(screen.getByRole("button", { name: "Proceed" })).toBeDisabled();
    expect(screen.getByText(/standard guided task flow/)).toBeInTheDocument();
    const taskTypeInput = within(dialog).getByLabelText("Task type");
    const epicInput = within(dialog).getByLabelText("Epic");
    const roughIdeaInput = within(dialog).getByLabelText("Rough idea") as HTMLTextAreaElement;
    const categoryHelp = dialog.querySelector(".guided-create-task-category-help");

    expect(taskTypeInput).toBeInTheDocument();
    expect(taskTypeInput).toHaveAttribute("role", "combobox");
    expect(taskTypeInput).toHaveValue("General task (no template)");
    expect(screen.queryByRole("listbox", { name: "Task type options" })).toBeNull();
    expect(screen.queryByRole("listbox", { name: "Epic options" })).toBeNull();
    expect(epicInput).toBeInTheDocument();
    expect(epicInput).toHaveAttribute("role", "combobox");
    expect(within(dialog).queryByRole("group", { name: "Target" })).toBeNull();
    expect(within(dialog).queryByLabelText("Proposed new epic name")).toBeNull();
    expect(roughIdeaInput).toBeInTheDocument();
    expect(roughIdeaInput).toHaveAttribute("rows", "5");
    expect(roughIdeaInput).toHaveClass("guided-create-task-idea");
    expect(categoryHelp).not.toBeNull();
    expect(
      epicInput.compareDocumentPosition(taskTypeInput) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      taskTypeInput.compareDocumentPosition(categoryHelp!) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      categoryHelp!.compareDocumentPosition(roughIdeaInput) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(within(dialog).getByRole("group", { name: "Planning session overrides" })).toBeTruthy();

    fireEvent.click(taskTypeInput);
    const taskTypeList = await screen.findByRole("listbox", { name: "Task type options" });
    fireEvent.change(taskTypeInput, { target: { value: "zzzz" } });
    expect(within(taskTypeList).getByText("No task types match the current filter.")).toBeTruthy();
    expect(taskTypeInput).toHaveValue("zzzz");

    fireEvent.change(taskTypeInput, { target: { value: "documentation" } });
    expect(
      within(taskTypeList).getByRole("option", { name: "improve documentation" }),
    ).toBeTruthy();
    expect(within(taskTypeList).queryByRole("option", { name: "friction scan" })).toBeNull();
    fireEvent.click(within(taskTypeList).getByRole("option", { name: "improve documentation" }));
    expect(categoryHelp).toHaveTextContent(
      "Find compact docs improvements and recent-change drift.",
    );

    await waitFor(() =>
      expect(screen.queryByRole("listbox", { name: "Task type options" })).toBeNull(),
    );
    expect(taskTypeInput).toHaveValue("improve documentation");

    fireEvent.click(taskTypeInput);
    fireEvent.change(taskTypeInput, { target: { value: "optimize" } });
    const optimizeList = await screen.findByRole("listbox", { name: "Task type options" });
    expect(within(optimizeList).getAllByRole("option")).toHaveLength(1);
    fireEvent.click(within(optimizeList).getByRole("option", { name: "Optimize CI" }));
    expect(taskTypeInput).toHaveValue("Optimize CI");
    expect(categoryHelp).toHaveTextContent("Choose one evidence-led CI investment");
    expect(within(dialog).queryByLabelText("Recent AI session lookback")).toBeNull();
    expect(screen.getByRole("button", { name: "Proceed" })).toBeDisabled();

    fireEvent.click(epicInput);
    const epicList = await screen.findByRole("listbox", { name: "Epic options" });
    expect(
      within(epicList)
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual([
      "New epic — clarify with AI",
      "E0010 — recent-operator-flow",
      "E0007 — repohub-gui",
      "E0002 — cli-harness",
    ]);
    expect(
      within(epicList).getByRole("option", { name: "New epic — clarify with AI" }),
    ).toBeTruthy();
    fireEvent.change(epicInput, { target: { value: "missing" } });
    expect(within(epicList).getByText("No epic targets match the current filter.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Proceed" })).toBeDisabled();
    fireEvent.change(epicInput, { target: { value: "repohub" } });
    fireEvent.click(within(epicList).getByRole("option", { name: "E0007 — repohub-gui" }));
    expect(within(dialog).queryByLabelText("Recent AI session lookback")).toBeNull();
    fireEvent.click(taskTypeInput);
    fireEvent.click(await screen.findByRole("option", { name: "friction scan" }));
    const lookbackInput = within(dialog).getByLabelText("Recent AI session lookback");
    expect(
      epicInput.compareDocumentPosition(taskTypeInput) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      taskTypeInput.compareDocumentPosition(categoryHelp!) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      categoryHelp!.compareDocumentPosition(lookbackInput) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      lookbackInput.compareDocumentPosition(roughIdeaInput) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    const actualGetComputedStyle = window.getComputedStyle;
    const getComputedStyleSpy = vi
      .spyOn(window, "getComputedStyle")
      .mockImplementation((element) => {
        const styles = actualGetComputedStyle(element);
        return new Proxy(styles, {
          get(target, property, receiver) {
            if (element === roughIdeaInput && property === "maxHeight") return "180px";
            const value = Reflect.get(target, property, receiver);
            return typeof value === "function" ? value.bind(target) : value;
          },
        });
      });
    Object.defineProperty(roughIdeaInput, "scrollHeight", { configurable: true, value: 240 });
    const roughIdea = "Clarify unified Create task intake.\nAdd enough detail to grow.";
    try {
      fireEvent.change(roughIdeaInput, {
        target: { value: roughIdea },
      });
      await waitFor(() => expect(roughIdeaInput.style.height).toBe("180px"));
      expect(roughIdeaInput.style.overflowY).toBe("auto");
    } finally {
      getComputedStyleSpy.mockRestore();
    }
    await waitFor(() => expect(screen.getByRole("button", { name: "Proceed" })).not.toBeDisabled());
    fireEvent.click(screen.getByRole("button", { name: "Proceed" }));

    expect(mockOpenPiSession).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Rough idea")).toHaveValue(roughIdea);
  });

  it("starts Create task mode with New epic selected from the Epic picker", async () => {
    const onStart = vi.fn();
    renderWithProviders(
      <NewPiSessionModeDialog
        workspace={{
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
              id: "E0007",
              slug: "repohub-gui",
              path: "/ws/epics/E0007-repohub-gui",
              statusText: "🟡 In progress",
              tasks: [],
            },
          ],
          repos: [],
        }}
        onCancel={vi.fn()}
        onStart={onStart}
      />,
    );

    const dialog = await screen.findByRole("dialog", { name: "New AI Session" });
    const epicInput = within(dialog).getByLabelText("Epic");
    fireEvent.click(epicInput);
    const epicList = await screen.findByRole("listbox", { name: "Epic options" });
    expect(
      within(epicList)
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["New epic — clarify with AI", "E0007 — repohub-gui", "E0001 — harness"]);
    fireEvent.click(within(epicList).getByRole("option", { name: "New epic — clarify with AI" }));

    expect(epicInput).toHaveValue("New epic — clarify with AI");
    const taskTypeInput = within(dialog).getByLabelText("Task type");
    const categoryHelp = dialog.querySelector(".guided-create-task-category-help");
    const roughIdeaInput = within(dialog).getByLabelText("Rough idea");
    expect(categoryHelp).not.toBeNull();
    expect(
      epicInput.compareDocumentPosition(taskTypeInput) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      taskTypeInput.compareDocumentPosition(categoryHelp!) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      categoryHelp!.compareDocumentPosition(roughIdeaInput) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(within(dialog).queryByLabelText("Proposed new epic name")).toBeNull();
    expect(within(dialog).getByText(/New epic requests start as clarification/)).toBeTruthy();

    fireEvent.change(within(dialog).getByLabelText("Rough idea"), {
      target: { value: "Start a new automation initiative." },
    });
    await waitFor(() => expect(screen.getByRole("button", { name: "Proceed" })).not.toBeDisabled());
    fireEvent.click(screen.getByRole("button", { name: "Proceed" }));

    await waitFor(() => expect(onStart).toHaveBeenCalledTimes(1));
    expect(onStart).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: "create-task",
        guidedCreateTaskIntake: {
          idea: "Start a new automation initiative.",
          autostartImplementation: false,
          category: "general",
          frictionLookbackSessions: undefined,
          target: { mode: "new" },
        },
      }),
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

    fireEvent.click(screen.getByTitle("New AI Session (⌘⇧N)"));
    const dialog = await screen.findByRole("dialog", { name: "New AI Session" });
    fireEvent.click(within(dialog).getByLabelText(/Resume existing session/));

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
    const fallback = mockTauriInvoke.getMockImplementation();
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
        isActive: false,
        resumeSessionPath: history.path,
      },
    ];
    renderEditorArea(createTestStore(makeTabStoreState([])));
    fireEvent.click(screen.getByTitle("New AI Session (⌘⇧N)"));
    const dialog = await screen.findByRole("dialog", { name: "New AI Session" });
    fireEvent.click(within(dialog).getByLabelText(/Resume existing session/));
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
    const fallback = mockTauriInvoke.getMockImplementation();
    mockTauriInvoke.mockImplementation((command, args) =>
      command === "pi_rpc_list_sessions_snapshot"
        ? Promise.resolve({ sessions: args?.query ? [older] : [recent] })
        : fallback(command, args),
    );
    renderEditorArea(createTestStore(makeTabStoreState([])));
    fireEvent.click(screen.getByTitle("New AI Session (⌘⇧N)"));
    const dialog = await screen.findByRole("dialog", { name: "New AI Session" });
    fireEvent.click(within(dialog).getByLabelText(/Resume existing session/));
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
      const fallback = mockTauriInvoke.getMockImplementation();
      mockTauriInvoke.mockImplementation((command, args) =>
        command === "pi_rpc_list_sessions_snapshot"
          ? Promise.resolve({ sessions: args?.query ? matches : [] })
          : fallback(command, args),
      );
      renderEditorArea(createTestStore(makeTabStoreState([])));
      fireEvent.click(screen.getByTitle("New AI Session (⌘⇧N)"));
      const dialog = await screen.findByRole("dialog", { name: "New AI Session" });
      fireEvent.click(within(dialog).getByLabelText(/Resume existing session/));
      await within(dialog).findByText("No recent AI sessions are available to resume.");
      const search = within(dialog).getByLabelText("Search all local sessions");
      expect(search).toHaveAttribute("placeholder", "Label, path, session ID or run ID…");
      const pasted = `  ${identifier.toUpperCase()}  `;
      fireEvent.paste(search, { clipboardData: { getData: () => pasted } });
      // jsdom has no browser default paste insertion; supply the resulting input event.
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
      fireEvent.click(screen.getByTitle("New AI Session (⌘⇧N)"));
      const dialog = await screen.findByRole("dialog", { name: "New AI Session" });
      fireEvent.click(within(dialog).getByLabelText(/Resume existing session/));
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
    const fallback = mockTauriInvoke.getMockImplementation();
    mockTauriInvoke.mockImplementation((command, args) => {
      if (command !== "pi_rpc_list_sessions_snapshot") return fallback(command, args);
      if (!args?.query) return Promise.resolve({ sessions: [] });
      return new Promise((resolve, reject) => pending.set(args.query, { resolve, reject }));
    });
    renderEditorArea(createTestStore(makeTabStoreState([])));
    fireEvent.click(screen.getByTitle("New AI Session (⌘⇧N)"));
    const dialog = await screen.findByRole("dialog", { name: "New AI Session" });
    fireEvent.click(within(dialog).getByLabelText(/Resume existing session/));
    await within(dialog).findByText("No recent AI sessions are available to resume.");
    const search = within(dialog).getByLabelText("Search all local sessions");
    const stale = {
      sessions: [{ id: "stale", path: "/stale.jsonl", label: "Obsolete", timestamp: "" }],
    };
    fireEvent.change(search, { target: { value: "first" } });
    await waitFor(() => expect(pending.has("first")).toBe(true));
    fireEvent.change(search, { target: { value: "second" } });
    // A newer query cancels the native generation immediately but cannot admit
    // another scan until the prior promise settles. No overlapping full scans.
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
    const fallback = mockTauriInvoke.getMockImplementation();
    mockTauriInvoke.mockImplementation((command, args) => {
      if (command === "pi_rpc_resolve_session_path") return Promise.resolve(null);
      if (command === "pi_rpc_list_sessions_snapshot")
        return Promise.resolve({
          sessions: [{ id: "gone", path: "/gone.jsonl", label: "Deleted session", timestamp: "" }],
        });
      return fallback(command, args);
    });
    renderEditorArea(createTestStore(makeTabStoreState([])));
    fireEvent.click(screen.getByTitle("New AI Session (⌘⇧N)"));
    const dialog = await screen.findByRole("dialog", { name: "New AI Session" });
    fireEvent.click(within(dialog).getByLabelText(/Resume existing session/));
    fireEvent.click(await within(dialog).findByRole("radio", { name: /Deleted session/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Start resume existing session" }));
    await within(dialog).findByText(/selected session file is no longer available/);
    expect(mockOpenPiSession).not.toHaveBeenCalled();
    expect(within(dialog).getByRole("button", { name: "Retry" })).toBeEnabled();
  });

  it("keeps search editable after failure and retries the current query", async () => {
    let failed = true;
    const fallback = mockTauriInvoke.getMockImplementation();
    mockTauriInvoke.mockImplementation((command, args) => {
      if (command !== "pi_rpc_list_sessions_snapshot") return fallback(command, args);
      return args?.query && failed
        ? Promise.reject(new Error("search unavailable"))
        : Promise.resolve({ sessions: [] });
    });
    renderEditorArea(createTestStore(makeTabStoreState([])));
    fireEvent.click(screen.getByTitle("New AI Session (⌘⇧N)"));
    const dialog = await screen.findByRole("dialog", { name: "New AI Session" });
    fireEvent.click(within(dialog).getByLabelText(/Resume existing session/));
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

    fireEvent.click(screen.getByTitle("New AI Session (⌘⇧N)"));
    const dialog = await screen.findByRole("dialog", { name: "New AI Session" });
    fireEvent.click(within(dialog).getByLabelText(/Resume existing session/));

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

    fireEvent.click(screen.getByTitle("New AI Session (⌘⇧N)"));
    const dialog = await screen.findByRole("dialog", { name: "New AI Session" });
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
    const prompt = mockOpenPiSession.mock.calls[0][0].initialPrompt;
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
    mockReadWorkspacePromptTemplate.mockRejectedValueOnce(new Error("prompt boom"));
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

    fireEvent.click(screen.getByTitle("New AI Session (⌘⇧N)"));
    const dialog = await screen.findByRole("dialog", { name: "New AI Session" });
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
    expect(mockReadWorkspacePromptTemplate).not.toHaveBeenCalled();
    expect(mockOpenPiSession).not.toHaveBeenCalled();
    expect(
      mockTauriInvoke.mock.calls.some(([command]) =>
        /artifact_backup|pi_rpc_start_session/.test(command),
      ),
    ).toBe(false);
  });

  it.each(["pointer", "keyboard-generated click"])(
    "opens harness sync repair from badge %s and confirms one bounded session",
    async (activation) => {
      const state = makeTabStoreState([]);
      state.workspace.summary = { root: "/ws", epics: [], repos: [] };
      state.git.allReposGitStatus = [harnessGitStatus()];
      const store = createTestStore(state);
      vi.useFakeTimers();
      renderEditorArea(store);
      expect(screen.queryByRole("button", { name: /harness git.*repair/i })).toBeNull();
      act(() => vi.advanceTimersByTime(5_000));
      vi.useRealTimers();

      const badge = screen.getByRole("button", {
        name: /harness git.*click to open repair session/i,
      });
      expect(badge).toHaveAttribute("type", "button");
      // Native Enter/Space activation delivers a detail=0 click; jsdom does not synthesize it.
      const activate = () => fireEvent.click(badge, { detail: activation === "pointer" ? 1 : 0 });
      openIndicatorDetails(badge);
      expect(badge).toHaveFocus();
      expect(screen.getByText("Click to open repair session.")).toBeVisible();
      expect(mockOpenPiSession).not.toHaveBeenCalled();
      await activate();

      const dialog = await screen.findByRole("dialog", {
        name: "Start harness sync repair AI session",
      });
      expect(dialog).toBeTruthy();
      expect(mockOpenPiSession).not.toHaveBeenCalled();

      fireEvent.click(screen.getByText("Cancel"));
      await waitFor(() =>
        expect(
          screen.queryByRole("dialog", { name: "Start harness sync repair AI session" }),
        ).toBeNull(),
      );
      expect(mockOpenPiSession).not.toHaveBeenCalled();

      await activate();
      fireEvent.click(await screen.findByText("Start repair session"));

      await waitFor(() => expect(mockOpenPiSession).toHaveBeenCalledTimes(1));
      expect(mockOpenPiSession).toHaveBeenCalledWith(
        expect.objectContaining({
          showCockpit: true,
          overrides: undefined,
          label: "Harness sync repair",
          sessionName: "Harness sync repair",
        }),
      );
      const options = mockOpenPiSession.mock.calls[0][0];
      expect(options.initialPrompt).toContain("Pivan harness-sync repair Pi session");
      expect(options.initialPrompt).toContain("Workspace root: /ws");
      expect(options.initialPrompt).toContain("Branch: main");
      expect(options.initialPrompt).toContain("Behind by: 1");
      expect(options.initialPrompt).toContain("Changed file 1 status: M");
      expect(options.initialPrompt).toContain("Changed file 1 path: trace.md");
      expect(store.getState().uiPrefs.sidebarView).toBe("pi-sessions");
      expect(store.getState().tabs.activeTabId).toBe(LIVE_COCKPIT_TAB_ID);
    },
  );

  it("keeps a repair dialog and UI landing untouched when its prompt build fails", async () => {
    mockReadWorkspacePromptTemplate.mockRejectedValueOnce(new Error("repair prompt unavailable"));
    const state = makeTabStoreState([]);
    state.workspace.summary = { root: "/ws", epics: [], repos: [] };
    state.git.allReposGitStatus = [harnessGitStatus()];
    const store = createTestStore(state);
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

  it.each(["pointer", "keyboard-generated click"])(
    "opens local Check repair from badge %s and confirms one bounded session",
    async (entry) => {
      vi.useFakeTimers();
      const state = makeTabStoreState([]);
      state.workspace.summary = { root: "/ws", epics: [], repos: [] };
      state.ciMonitor = {
        recordsByTaskPath: {},
        workspaceHealth: {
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
          pendingChecks: [],
          error: "INDEX audit failed",
        },
        inFlight: true,
        lastSweepAt: "2026-07-07T10:15:00Z",
        lastError: null,
      };
      const store = createTestStore(state);
      renderEditorArea(store);

      expect(screen.queryByRole("button", { name: /click to open repair session/i })).toBeNull();
      advanceWorkspaceCiDelay();
      vi.useRealTimers();

      const repairButton = screen.getByRole("button", {
        name: /click to open repair session/i,
      });
      expect(repairButton).toHaveTextContent("CI !");
      expect(repairButton).toHaveClass("workspace-ci-indicator--danger");
      expect(repairButton).toHaveClass("workspace-ci-indicator--repair");
      expect(repairButton).not.toHaveAttribute("title");
      openIndicatorDetails(repairButton);
      const repairDetails = document.querySelector(".status-details-text") as HTMLElement | null;
      expect(repairDetails?.textContent).toContain("Local harness Check failed");
      expect(repairButton.getAttribute("aria-label")).toContain("Click to open repair session.");
      expect(screen.getByText("Click to open repair session.")).toBeVisible();
      expect(screen.queryByRole("button", { name: "Start repair session…" })).toBeNull();
      expect(mockOpenPiSession).not.toHaveBeenCalled();
      expect(repairButton).toHaveAttribute("type", "button");
      const openRepair = () =>
        fireEvent.click(repairButton, { detail: entry === "pointer" ? 1 : 0 });
      await openRepair();

      expect(
        await screen.findByRole("dialog", { name: "Start local harness Check repair AI session" }),
      ).toBeTruthy();
      expect(mockCiIndicatorOpenUrl).not.toHaveBeenCalled();
      expect(mockOpenPiSession).not.toHaveBeenCalled();
      const dialog = screen.getByRole("dialog", {
        name: "Start local harness Check repair AI session",
      });
      fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
      expect(
        screen.queryByRole("dialog", { name: "Start local harness Check repair AI session" }),
      ).toBeNull();
      expect(mockOpenPiSession).not.toHaveBeenCalled();
      await openRepair();

      fireEvent.click(screen.getByText("Start repair session"));

      await waitFor(() => expect(mockOpenPiSession).toHaveBeenCalledTimes(1));
      expect(mockOpenPiSession).toHaveBeenCalledWith(
        expect.objectContaining({
          showCockpit: true,
          overrides: undefined,
          label: "Local Check repair",
          sessionName: "Local Check repair",
        }),
      );
      const options = mockOpenPiSession.mock.calls[0][0];
      expect(options.initialPrompt).toContain("Pivan local harness Check repair Pi session");
      expect(options.initialPrompt).toContain("Workspace root: /ws");
      expect(options.initialPrompt).toContain("State: failed");
      expect(options.initialPrompt).toContain("Failing checks 1 name: Harness validation");
      expect(options.initialPrompt).toContain("Failing checks 1 status: completed");
      expect(options.initialPrompt).toContain("Failing checks 1 conclusion: failure");
      expect(options.initialPrompt).toContain("INDEX audit failed");
      expect(options.initialPrompt).toContain("Local check sweep in flight: yes");
      expect(store.getState().uiPrefs.sidebarView).toBe("pi-sessions");
      expect(store.getState().tabs.activeTabId).toBe(LIVE_COCKPIT_TAB_ID);
    },
  );

  it("does not wire the retired historical/feature Kanban repair callback or session bypass", () => {
    vi.mocked(createRemoteCiRepair).mockResolvedValue({
      key: "a".repeat(64),
      taskPath: "/ws/epics/E0007-repohub-gui/T0999-repair",
      taskId: "T0999",
      publication: { state: "published" },
      start: { state: "not-requested" },
      replayed: false,
      nextAction: "Normal Start",
    });
    const state = makeTabStoreState([]);
    state.workspace.summary = { root: "/ws", epics: [], repos: [] };
    const store = createTestStore(state);
    renderEditorArea(store);
    fireEvent.click(screen.getByText("Trigger remote CI repair"));
    expect(createRemoteCiRepair).not.toHaveBeenCalled();
    expect(mockOpenPiSession).not.toHaveBeenCalled();
    expect(mockReadWorkspacePromptTemplate).not.toHaveBeenCalledWith("remote-ci-repair");
  });

  function makeLiveCockpitTab(): OpenTab {
    return {
      ...makeProjectFileTab({ id: LIVE_COCKPIT_TAB_ID, name: "Cockpit", path: "/ws/cockpit" }),
      kind: "live-cockpit" as const,
      isReadOnly: true,
    };
  }

  function makeCockpitOptimizationToolbarState({
    evidence = true,
    liveSession = true,
    railPanel = "general",
  }: {
    evidence?: boolean;
    liveSession?: boolean;
    railPanel?: string;
  } = {}) {
    const state = makeTabStoreState([makeLiveCockpitTab()], LIVE_COCKPIT_TAB_ID);
    state.uiPrefs.activeCockpitRailPanel = railPanel;
    state.uiPrefs.cockpitVisible = true;
    state.workspace.summary = { root: "/ws", epics: [], repos: [] };
    if (liveSession) {
      state.harness.liveCockpitSessionId = 1;
      state.harness.piRpcSessionIds = [1];
      state.harness.sessionStatuses = { 1: { status: "idle" } };
      state.harness.piRpcSessionIdByCockpitId = { 1: "rpc-1" };
      state.sessions.byId = {
        1: {
          taskPath: "/ws/epics/E0005-pivan/T0817-cockpit-general-optimization-toolbar-icon",
          cockpitTechSpecPath:
            "/ws/epics/E0005-pivan/T0817-cockpit-general-optimization-toolbar-icon/tech-spec.md",
          cockpitTechSpecContent: "# Tech spec",
        },
      };
      state.piRpc = {
        sessions: {
          "rpc-1": {
            sessionId: "rpc-1",
            isConnected: true,
            isRunning: false,
            status: "idle",
            currentModel: "openai/gpt-5.5",
            currentThinkingLevel: "medium",
            contextPct: evidence ? 12 : 0,
            turnCount: evidence ? 2 : 0,
            sessionCost: evidence ? 0.12 : 0,
            activeQuestion: null,
            error: null,
            activeSessionPath: "/Users/example/.pi/sessions/rpc-1.jsonl",
            activityLog: evidence
              ? [
                  {
                    type: "tool-use",
                    id: "bash-1",
                    name: "bash",
                    input: { command: "npm test" },
                    ts: 1,
                  },
                  {
                    type: "tool-result",
                    toolUseId: "bash-1",
                    toolName: "bash",
                    content: `${"x".repeat(600)} SECRET_AFTER_BOUNDARY`,
                    isError: false,
                    exactResultBytes: 4096,
                    durationMs: 7000,
                    ts: 2,
                  },
                ]
              : [],
          },
        },
      };
    }
    return state;
  }

  it.each(["general", "friction"])(
    "shows an enabled icon-only optimization action on %s for a selected idle session",
    (railPanel) => {
      const store = createTestStore(makeCockpitOptimizationToolbarState({ railPanel }));
      const { container } = renderEditorArea(store);

      const button = screen.getByRole("button", {
        name: "Analyze Cockpit optimization opportunities",
      });

      expect(button.textContent?.trim()).toBe("🔧");
      expect(button).toHaveAttribute(
        "title",
        "Open a dedicated AI session to analyze bounded General and recorded Friction evidence.",
      );
      expect(button).not.toBeDisabled();
      expect(screen.queryByText("Analyze optimizations")).toBeNull();

      const firstToolbarGroup = container.querySelector(".editor-toolbar-group");
      const groupButtons = Array.from(
        firstToolbarGroup?.querySelectorAll("button[title]") ?? [],
      ).map((element) => element.getAttribute("title"));
      expect(groupButtons).toEqual([
        "New AI Session (⌘⇧N)",
        "Open a dedicated AI session to analyze bounded General and recorded Friction evidence.",
      ]);
    },
  );

  it.each(["general", "friction"])(
    "launches a dedicated optimization-analysis Pi session from %s",
    (railPanel) => {
      vi.mocked(findTaskForPath).mockReturnValue({
        epic: { id: "E0005", path: "/ws/epics/E0005-pivan" },
        task: {
          id: "T0817",
          slug: "cockpit-general-optimization-toolbar-icon",
          path: "/ws/epics/E0005-pivan/T0817-cockpit-general-optimization-toolbar-icon",
        },
      } as any);
      const store = createTestStore(makeCockpitOptimizationToolbarState({ railPanel }));
      renderEditorArea(store);

      fireEvent.click(
        screen.getByRole("button", {
          name: "Analyze Cockpit optimization opportunities",
        }),
      );

      expect(mockOpenPiSession).toHaveBeenCalledWith(
        expect.objectContaining({
          showCockpit: true,
          label: "Optimize from Cockpit",
          sessionName: "Optimize from Cockpit",
          initialPrompt: expect.stringContaining("Cockpit wrench (General or Friction)"),
          shellContext: null,
        }),
      );
      const call = mockOpenPiSession.mock.calls[mockOpenPiSession.mock.calls.length - 1]?.[0];
      expect(call?.initialPrompt).toContain(
        "Default justified optimization follow-ups to E0001 in the selected workspace",
      );
      expect(call?.initialPrompt).not.toContain(
        "Route Pivan GUI/source implementation findings to E0007",
      );
      expect(call?.initialPrompt).toContain("Largest tool results");
      expect(call?.initialPrompt).toContain(
        "Raw Pi session file: /Users/example/.pi/sessions/rpc-1.jsonl",
      );
      expect(call?.initialPrompt).not.toContain("SECRET_AFTER_BOUNDARY");
    },
  );

  it.each(["no sessions", "unselected existing session", "missing RPC mapping"])(
    "omits the Cockpit General optimization action with %s",
    (scenario) => {
      const state = makeCockpitOptimizationToolbarState({
        liveSession: scenario !== "no sessions",
      });
      if (scenario === "unselected existing session") state.harness.liveCockpitSessionId = null;
      if (scenario === "missing RPC mapping") state.harness.piRpcSessionIdByCockpitId = {};
      const { container } = renderEditorArea(createTestStore(state));

      expect(
        screen.queryByRole("button", {
          name: "Analyze Cockpit optimization opportunities",
          hidden: true,
        }),
      ).toBeNull();
      expect(
        container.querySelector(".editor-toolbar-group")?.querySelectorAll("button"),
      ).toHaveLength(1);
      expect(screen.getByTitle("New AI Session (⌘⇧N)")).not.toBeDisabled();
      expect(mockOpenPiSession).not.toHaveBeenCalled();
    },
  );

  it.each(["general", "friction"])(
    "updates optimization visibility on %s as selection is cleared, restored, and removed",
    (railPanel) => {
      const store = createTestStore(makeCockpitOptimizationToolbarState({ railPanel }));
      renderEditorArea(store);
      const optimizationButton = () =>
        screen.queryByRole("button", {
          name: "Analyze Cockpit optimization opportunities",
          hidden: true,
        });

      expect(optimizationButton()).not.toBeDisabled();
      act(() => {
        store.dispatch(userLiveSessionChanged(null));
      });
      expect(optimizationButton()).toBeNull();
      expect(store.getState().harness.piRpcSessionIds).toEqual([1]);
      act(() => {
        store.dispatch(userLiveSessionChanged(1));
      });
      expect(optimizationButton()).not.toBeDisabled();
      act(() => {
        store.dispatch(piRpcSessionUnregistered(1));
      });
      expect(optimizationButton()).toBeNull();
      expect(mockOpenPiSession).not.toHaveBeenCalled();
    },
  );

  it.each([
    [false, true, "No useful General or recorded Friction evidence is available yet."],
    [true, false, "AI sessions cannot be opened until a workspace is loaded."],
  ])(
    "retains selected-session disabling with evidence=%s and launch=%s",
    (evidence, canOpenPiSession, reason) => {
      vi.mocked(usePiSessionShell).mockReturnValue({
        openPiSession: mockOpenPiSession,
        canOpenPiSession,
      });
      renderEditorArea(createTestStore(makeCockpitOptimizationToolbarState({ evidence })));
      const button = screen.getByRole("button", {
        name: "Analyze Cockpit optimization opportunities",
      });
      expect(button).toBeDisabled();
      expect(button).toHaveAttribute("title", reason);
      fireEvent.click(button);
      expect(mockOpenPiSession).not.toHaveBeenCalled();
    },
  );

  it.each(["general", "friction"])(
    "enables %s from recorded friction alone but retains the workspace guard",
    (railPanel) => {
      const state = makeCockpitOptimizationToolbarState({ evidence: false, railPanel });
      state.sessions.byId[1].cockpitFrictionPath = "/exact/source/friction.md";
      state.sessions.byId[1].cockpitFrictionContent =
        "### 2026-09-07 12:00 — Friction only\n- Scope: task\n- Finding: avoid repeated reads";
      renderEditorArea(createTestStore(state));
      const button = screen.getByRole("button", {
        name: "Analyze Cockpit optimization opportunities",
      });
      expect(button).not.toBeDisabled();
      fireEvent.click(button);
      expect(mockOpenPiSession.mock.calls[0][0].initialPrompt).toContain("Friction only");
      expect(mockOpenPiSession.mock.calls[0][0].initialPrompt).toContain("Turns: 0");
      cleanup();
      vi.mocked(usePiSessionShell).mockReturnValue({
        openPiSession: mockOpenPiSession,
        canOpenPiSession: false,
      });
      renderEditorArea(createTestStore(state));
      expect(
        screen.getByRole("button", { name: "Analyze Cockpit optimization opportunities" }),
      ).toBeDisabled();
    },
  );

  it.each(["general", "friction"])("keeps empty evidence disabled on %s", (railPanel) => {
    renderEditorArea(
      createTestStore(makeCockpitOptimizationToolbarState({ evidence: false, railPanel })),
    );
    expect(
      screen.getByRole("button", { name: "Analyze Cockpit optimization opportunities" }),
    ).toBeDisabled();
  });

  it.each(["session", "checklist", "trace", "plan", "tech-spec", "diff"])(
    "hides optimization on unrelated %s tab",
    (railPanel) => {
      renderEditorArea(createTestStore(makeCockpitOptimizationToolbarState({ railPanel })));
      expect(
        screen.queryByRole("button", { name: "Analyze Cockpit optimization opportunities" }),
      ).toBeNull();
    },
  );

  it("hides the Cockpit optimization action on other surfaces", () => {
    const sessionStore = createTestStore(
      makeCockpitOptimizationToolbarState({ railPanel: "session" }),
    );
    renderEditorArea(sessionStore);
    expect(
      screen.queryByRole("button", { name: "Analyze Cockpit optimization opportunities" }),
    ).toBeNull();
    cleanup();

    const fileTab = makeProjectFileTab({ id: "project:/ws/notes.md", name: "notes.md" });
    const fileState = makeCockpitOptimizationToolbarState();
    fileState.tabs.byId[fileTab.id] = fileTab;
    fileState.tabs.order = [fileTab.id];
    fileState.tabs.activeTabId = fileTab.id;
    const fileStore = createTestStore(fileState);
    renderEditorArea(fileStore);
    expect(
      screen.queryByRole("button", { name: "Analyze Cockpit optimization opportunities" }),
    ).toBeNull();
    cleanup();

    const kanbanStore = createTestStore(makeCockpitOptimizationToolbarState());
    renderEditorArea(kanbanStore);
    fireEvent.click(screen.getByTitle("Open Kanban board (⌘6)"));
    expect(
      screen.queryByRole("button", { name: "Analyze Cockpit optimization opportunities" }),
    ).toBeNull();
    expect(screen.getByRole("button", { name: "Filters" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Velocity" })).toBeTruthy();
  });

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
    // Breadcrumb shows active tab name only
    expect(screen.getByText("file1.ts")).toBeDefined();
    // Only the active heavyweight panel exists in DOM.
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

    expect(mockRequestHarnessGitCleanup).toHaveBeenCalledWith(expect.any(Function), "/ws/file.ts", {
      bypassCooldown: true,
    });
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
    scroll.scrollTop = 80;
    const text = viewer.querySelector("pre").firstChild;
    const range = document.createRange();
    range.selectNodeContents(text);
    window.getSelection().removeAllRanges();
    window.getSelection().addRange(range);
    act(() =>
      store.dispatch(gitSlice.actions.gitDiffLoadStarted({ path: tab.path, requestId: "refresh" })),
    );
    expect(screen.queryByText("Loading diff")).toBeNull();
    expect(screen.getByTestId("git-read-only-diff-viewer")).toBe(viewer);
    expect(viewer.parentElement).toBe(scroll);
    expect(scroll.scrollTop).toBe(80);
    expect(viewer.querySelector("pre").firstChild).toBe(text);
    expect(window.getSelection().anchorNode).toBe(text);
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
    expect(viewer.querySelector("pre").firstChild).toBe(text);
    expect(window.getSelection().anchorNode).toBe(text);
    expect(scroll.scrollTop).toBe(80);
  });

  it("renders agent diff tabs with the shared read-only diff viewer", () => {
    const tab = {
      ...makeProjectFileTab({
        id: "agent-diff:/ws/file.ts",
        name: "file.ts diff",
        path: "/ws/file.ts",
      }),
      kind: "agent-diff" as const,
      isReadOnly: true,
      agentDiffEdits: [
        { ts: 1000, before: "old agent", after: "new agent", source: "pi-rpc" as const },
      ],
      agentDiffSelectedIndex: 0,
      agentDiffWindowStart: 0,
    };
    const store = createTestStore(makeTabStoreState([tab], tab.id));

    renderEditorArea(store);

    const diff = screen.getByTestId("agent-read-only-diff-viewer");
    expect(diff.getAttribute("data-original")).toBe("old agent");
    expect(diff.getAttribute("data-modified")).toBe("new agent");
    expect(diff.getAttribute("data-split-view")).toBe("true");
    expect(diff.getAttribute("data-enable-syntax-highlight")).not.toBe("true");
    expect(diff.getAttribute("data-syntax-highlight-language") ?? "").toBe("");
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
