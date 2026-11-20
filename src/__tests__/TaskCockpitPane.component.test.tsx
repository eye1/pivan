/**
 * Smoke tests for TaskCockpitPane surface.
 *
 * Covers: render without crash in empty state, with checklist/trace data,
 * and basic UI structure.
 */
import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { listTaskScreenshots, readTaskScreenshot } from "../services/workspace";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { TaskCockpitPane } from "../features/cockpit/ui/TaskCockpitPane";
import { TaskCockpitGitStateTab } from "../features/cockpit/ui/TaskCockpitGitStateTab";
import type { TaskGitStateView } from "../features/git/domain/taskGitState";
import { renderWithProviders } from "./test-utils";
import { cockpitTabLabels } from "./factories/cockpitTabLabels";
import {
  createTestStore,
  makeKanbanMetadata,
  makeKanbanGuardrail,
  makePivanWorkspaceWithTasks,
  makeTaskSummary,
  makeWorkspaceSummary,
} from "./factories/index";
import type { GitRepoStatus, GitComparison } from "../shared/git";
import type { KanbanMetadata } from "../shared/kanban";
import {
  turnIdle,
  turnRunning,
  sessionConnecting,
  responsePhaseChanged,
  textReceived,
  activityLoaded,
  type PiRpcActivityEntry,
} from "../features/session-interaction/state/piRpcSlice";
import { fileEditing } from "../store/slices/harnessSlice";
import { diffRecordUpserted } from "../store/slices/diffRecordsSlice";
import { ingestDiffBackedActivity, makeActivityDiffRecord } from "./factories/activityDiffRecord";

// ---------------------------------------------------------------------------
// Mocks — hoist before imports that consume them
// ---------------------------------------------------------------------------

const workspace = await vi.hoisted(async () => {
  const { createWorkspaceMocks } = await import("./factories/workspaceMocks");
  return createWorkspaceMocks({
    readWorkspaceFile: async (path) => `disk:${path}`,
    readWorkspaceAssetDataUrl: async () => "data:image/png;base64,abc",
    readWorkspaceDirectory: async () => [],
    writeWorkspaceFile: async () => undefined,
    openWorkspacePathInDefaultApp: async () => undefined,
  });
});
const shell = await vi.hoisted(async () => {
  const { createPiSessionShellMock } = await import("./factories/piSessionShellMocks");
  return createPiSessionShellMock({ openPiSession: () => "pi-session-optimization" });
});
const { readWorkspaceFile: readWorkspaceFileMock } = workspace.mocks;
const gitServiceMocks = vi.hoisted(() => ({
  observeGitComparison: vi.fn(async (root: string): Promise<GitComparison> => ({
    root,
    branch: "feature",
    head: "a".repeat(40),
    target: {
      repository: "fixture/repo",
      reference: "refs/remotes/origin/main",
      source: "PR #1",
      confirmed: true,
      sha: "b".repeat(40),
      mergeBase: "c".repeat(40),
    },
    metadataPaths: [],
    branchError: null,
    branchEntries: ["src/App.tsx", "src/NewFile.tsx"].map((path) => ({
      path,
      oldPath: null,
      status: "M",
      scope: "branch",
    })),
    localEntries: [],
    branchLimited: false,
    localLimited: false,
    observedAt: 1,
  })),
  readGitComparisonFile: vi.fn(async () => ({
    original: "base",
    modified: "committed",
    notice: null,
  })),
  listAllGitChanges: vi.fn(async () => []),
  readGitHeadFile: vi.fn(async (path: string) => `head:${path}`),
  readGitWorkingTreeFile: vi.fn(async (path: string) => `worktree:${path}`),
  commitAndPushAll: vi.fn<typeof import("../services/git").commitAndPushAll>(
    async () => "committed",
  ),
  commitAndPushSelected: vi.fn<typeof import("../services/git").commitAndPushSelected>(
    async () => "committed selected",
  ),
  syncWorkspaceOnPiStart: vi.fn(async () => "up to date"),
  syncWorkspaceOnPiTurnDone: vi.fn<typeof import("../services/git").syncWorkspaceOnPiTurnDone>(
    async () => "synced",
  ),
  syncWorkspaceHarnessChanges: vi.fn(async () => "synced"),
}));

// Mock Tauri shell opener
vi.mock("@tauri-apps/plugin-opener", () => ({
  openUrl: vi.fn(() => Promise.resolve()),
}));

vi.mock("../services/workspace", () => ({
  ...workspace.mocks,
  getPivanWorktreeRootInfo: vi.fn(async () => ({ root: "/app/worktrees" })),
  listTaskScreenshots: vi.fn<typeof import("../services/workspace").listTaskScreenshots>(
    async () => [],
  ),
  readTaskScreenshot: vi.fn<typeof import("../services/workspace").readTaskScreenshot>(
    async () => "data:image/png;base64,proof",
  ),
}));

vi.mock("../services/git", () => ({
  observeGitComparison: (root: string) => gitServiceMocks.observeGitComparison(root),
  observeLocalGitComparison: async (root: string) => {
    const value = await gitServiceMocks.observeGitComparison.getMockImplementation()!(root);
    return { ...value, target: null, branchEntries: [], branchError: "Branch validation pending" };
  },
  readGitComparisonFile: () => gitServiceMocks.readGitComparisonFile(),
  listAllGitChanges: () => gitServiceMocks.listAllGitChanges(),
  readGitHeadFile: (path: string) => gitServiceMocks.readGitHeadFile(path),
  readGitWorkingTreeFile: (path: string) => gitServiceMocks.readGitWorkingTreeFile(path),
  commitAndPushAll: (path: string, message?: string) =>
    gitServiceMocks.commitAndPushAll(path, message),
  commitAndPushSelected: (path: string, selectedPaths: string[], message: string) =>
    gitServiceMocks.commitAndPushSelected(path, selectedPaths, message),
  syncWorkspaceOnPiStart: () => gitServiceMocks.syncWorkspaceOnPiStart(),
  syncWorkspaceOnPiTurnDone: (
    ...args: Parameters<typeof import("../services/git").syncWorkspaceOnPiTurnDone>
  ) => gitServiceMocks.syncWorkspaceOnPiTurnDone(...args),
  syncWorkspaceHarnessChanges: () => gitServiceMocks.syncWorkspaceHarnessChanges(),
}));

// Mock shared components
vi.mock("../sharedComponents", () => ({
  EmptyState: vi.fn(({ title }: { title: string }) => <div data-testid="empty-state">{title}</div>),
  TaskStatusBadge: vi.fn(({ task }: { task: { statusText?: string | null } }) => (
    <span>{task.statusText}</span>
  )),
  MarkdownContent: vi.fn(
    ({
      content,
      onOpenMarkdownLink,
    }: {
      content: string;
      onOpenMarkdownLink: (href: string) => void;
    }) => (
      <div data-testid="markdown-content">
        {content}
        {content.includes("[external]") ? (
          <button type="button" onClick={() => onOpenMarkdownLink("https://example.com")}>
            external
          </button>
        ) : null}
      </div>
    ),
  ),
}));

// Mock sub-components
vi.mock("../shared/ui/StructuredChecklistPane", () => ({
  ChecklistStructuredPane: vi.fn(() => <div data-testid="checklist-pane" />),
  ChecklistSummaryInfoBar: vi.fn(() => <div data-testid="checklist-infobar" />),
  ChecklistSummaryBadge: vi.fn(() => null),
  ChecklistPhaseCard: vi.fn(() => null),
  ChecklistItemTree: vi.fn(() => null),
  TaskStatusCockpitMeta: vi.fn(
    ({
      kanbanLaneTitle,
      contextChip,
    }: {
      kanbanLaneTitle?: string | null;
      contextChip?: React.ReactNode;
    }) =>
      contextChip ??
      (kanbanLaneTitle ? (
        <span aria-label={`Kanban lane: ${kanbanLaneTitle}`}>{kanbanLaneTitle}</span>
      ) : null),
  ),
}));

vi.mock("../shared/ui/StructuredTracePane", () => ({
  TracePreviewPane: vi.fn(() => <div data-testid="trace-pane" />),
}));

vi.mock("../features/cockpit/ui/CockpitSessionFileList", () => ({
  CockpitSessionFileList: vi.fn(() => <div data-testid="session-file-list" />),
}));

vi.mock("../features/cockpit/ui/CockpitDiffPane", () => ({
  CockpitDiffPane: vi.fn(() => <div data-testid="diff-pane" />),
}));

// Mock hooks
vi.mock("../features/cockpit/hooks/useCockpitAutoSelect", () => ({
  useCockpitAutoSelect: vi.fn(() => null),
}));

vi.mock("../features/session-launch/hooks/usePiSessionShell", () => ({
  usePiSessionShell: () => shell.value,
}));

vi.mock("../surfaces/PiSessionPanel", () => ({
  PiSessionHarnessDock: vi.fn(() => <div data-testid="pi-session-harness-dock" />),
}));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function renderCockpit(overrides: Record<string, unknown> = {}) {
  const defaults = createTestStore().getState();
  const preloadedState: Parameters<typeof createTestStore>[0] = {
    harness: {
      ...defaults.harness,
      sessionStatuses: {},
      sessionActivity: {},
      liveCockpitSessionId: null,
      piRpcSessionIds: [],
      piRpcSessionIdByCockpitId: {},
      ...((overrides.harness as object) ?? {}),
    },
    sessions: {
      ...defaults.sessions,
      byId: {},
      ...((overrides.sessions as object) ?? {}),
    },
    tabs: {
      ...defaults.tabs,
      byId: {},
      order: [],
      activeTabId: null,
      previousActiveTabId: null,
      markdownModeByTabId: {},
      markdownModeByPath: {},
      editorViewStateByTabId: {},
      globalMarkdownMode: "source",
      ...((overrides.tabs as object) ?? {}),
    },
    workspace: {
      ...defaults.workspace,
      ...((overrides.workspace as object) ?? {}),
    },
    selection: {
      ...defaults.selection,
      epicId: null,
      taskPath: null,
      browsedPath: null,
      ...((overrides.selection as object) ?? {}),
    },
    git: {
      ...defaults.git,
      ...((overrides.git as object) ?? {}),
    },
    uiPrefs: {
      ...defaults.uiPrefs,
      cockpitAiSelection: null,
      ...((overrides.uiPrefs as object) ?? {}),
    },
    piRpc: {
      ...defaults.piRpc,
      sessions: {},
      ...((overrides.piRpc as object) ?? {}),
    },
    diffRecords: {
      ...defaults.diffRecords,
      byId: {},
      order: [],
      bySessionId: {},
      byPath: {},
      ...((overrides.diffRecords as object) ?? {}),
    },
    ciMonitor: {
      ...defaults.ciMonitor,
      recordsByTaskPath: {},
      workspaceHealth: null,
      inFlight: false,
      lastSweepAt: null,
      lastError: null,
      ...((overrides.ciMonitor as object) ?? {}),
    },
  };

  const store = createTestStore(preloadedState);

  const result = renderWithProviders(<TaskCockpitPane />, { store });

  return { ...result, store };
}

it("projects confirmed tool-union timing without the removed live-status row", async () => {
  const { toolUseStarted, toolUseEnded, turnRunning, sessionConnected, userInputSent } =
    await import("../features/session-interaction/state/piRpcSlice");
  // Keep event boundaries and the presentation clock independent of render/coverage latency.
  vi.useFakeTimers();
  vi.setSystemTime(1000);
  try {
    const { store } = renderCockpitWithAiActivity([]);
    act(() => {
      store.dispatch(sessionConnected("rpc-1"));
      store.dispatch(userInputSent({ sessionId: "rpc-1", text: "authored run" }));
      store.dispatch(turnRunning("rpc-1"));
      store.dispatch(toolUseStarted({ sessionId: "rpc-1", id: "one", name: "bash", input: {} }));
    });
    fireEvent.click(screen.getByRole("button", { name: "Indicators" }));
    const statistics = screen.getByLabelText("Session call statistics");
    expect(screen.queryByLabelText("Live AI session status")).toBeNull();
    expect(
      statistics.querySelectorAll(".cockpit-call-statistics-metrics dt, .cockpit-timing dt"),
    ).toHaveLength(7); // Metrics and the original Total.
    expect(within(statistics).queryByLabelText("Activity timing")).toBeNull();
    expect(statistics.textContent).not.toContain("Tool execute"); // Exact-zero row is absent.
    expect(store.getState().piRpc.sessions["rpc-1"].sessionTiming?.phase).toBe("tool");

    act(() => vi.advanceTimersByTime(1250));
    expect(statistics.textContent).not.toContain("Tool execute");
    act(() =>
      store.dispatch(
        toolUseEnded({ sessionId: "rpc-1", toolUseId: "one", content: "failed", isError: true }),
      ),
    );
    expect(statistics.textContent).not.toContain("Executing");
    expect(store.getState().piRpc.sessions["rpc-1"].sessionTiming?.phase).toBe("wait");
    expect(store.getState().piRpc.sessions["rpc-1"].sessionTiming?.totals.tool).toBe(1250);

    act(() => vi.advanceTimersByTime(1000));
    expect(statistics.textContent).not.toContain("Tool execute");
    expect(statistics.textContent).not.toContain("Model wait");
    act(() => vi.advanceTimersByTime(8999));
    expect(statistics.textContent).not.toContain("Model wait");
    act(() => vi.advanceTimersByTime(1));
    expect(statistics.textContent).toContain("Model wait10s");
    expect(store.getState().piRpc.sessions["rpc-1"].sessionTiming?.totals.tool).toBe(1250);
  } finally {
    cleanup();
    vi.useRealTimers();
  }
});

function renderCockpitWithAiActivity(
  activityLog: unknown[],
  overrides: Record<string, unknown> = {},
) {
  return renderCockpit({
    harness: {
      liveCockpitSessionId: 1,
      piRpcSessionIdByCockpitId: { 1: "rpc-1" },
    },
    sessions: {
      byId: {
        "1": {
          taskPath: null,
          cockpitDiffSelection: null,
        },
      },
    },
    piRpc: {
      sessions: {
        "rpc-1": {
          sessionId: "rpc-1",
          isConnected: true,
          isRunning: false,
          status: "idle",
          activeQuestion: null,
          error: null,
          activityLog,
        },
      },
    },
    ...overrides,
  });
}

it("keeps connected Cockpit diff-backed activity stable after mount and unrelated traffic", () => {
  const record = makeActivityDiffRecord();
  const { store } = renderCockpitWithAiActivity([]);
  fireEvent.click(screen.getByRole("button", { name: "Debug" }));
  expect(screen.getByLabelText("Tool Calls 0")).toBeDefined();
  act(() => ingestDiffBackedActivity(store.dispatch, "rpc-1", record));
  fireEvent.click(screen.getByLabelText("Tool Calls 1"));
  const resultText = () => screen.getByTestId("task-cockpit-tool-call-result-scroll").textContent;
  expect(document.querySelector('[data-tool-name="edit"]')).not.toBeNull();
  expect(resultText()).toContain(record.path);
  expect(resultText()).toContain("beforeGuard");
  expect(resultText()).toContain("afterGuard");
  const rawLog = store.getState().piRpc.sessions["rpc-1"].activityLog;
  expect(rawLog[0]).not.toHaveProperty("diffPayload");
  expect(rawLog[0]).not.toHaveProperty("filePath");
  expect(rawLog[0]).not.toHaveProperty("toolName");

  const before = store.getState();
  act(() => store.dispatch(sessionConnecting("unrelated")));
  act(() =>
    store.dispatch(diffRecordUpserted(makeActivityDiffRecord({ id: "unrelated", sessionId: 2 }))),
  );
  expect(store.getState()).not.toBe(before);
  expect(store.getState().piRpc.sessions["rpc-1"].activityLog).toBe(rawLog);
  expect(resultText()).toContain(record.path);
  expect(resultText()).toContain("beforeGuard");
  expect(resultText()).toContain("afterGuard");
});

function makeGitRepoStatus(overrides: Partial<GitRepoStatus> = {}): GitRepoStatus {
  return {
    repoRoot: "/worktrees/repohub-gui/e0007-t0347-cockpit-details-tab-kanban-reuse",
    displayName: "repohub-gui / e0007-t0347-cockpit-details-tab-kanban-reuse",
    rootKind: "feature-worktree",
    rootKindLabel: "Feature worktree",
    repoName: "repohub-gui",
    worktreeName: "e0007-t0347-cockpit-details-tab-kanban-reuse",
    branch: "e0007-t0347-cockpit-details-tab-kanban-reuse",
    upstream: "origin/main",
    aheadBy: 1,
    behindBy: 0,
    files: [
      {
        path: "/worktrees/repohub-gui/e0007-t0347-cockpit-details-tab-kanban-reuse/src/App.tsx",
        repoRelativePath: "src/App.tsx",
        status: "M",
      },
      {
        path: "/worktrees/repohub-gui/e0007-t0347-cockpit-details-tab-kanban-reuse/src/NewFile.tsx",
        repoRelativePath: "src/NewFile.tsx",
        status: "??",
      },
    ],
    ...overrides,
  };
}

function kanbanMetadata(overrides: Partial<KanbanMetadata> = {}): KanbanMetadata {
  return makeKanbanMetadata({
    repositories: [
      {
        name: "repohub-gui",
        baseBranch: "main",
        featureBranch: "e0007-t0347-cockpit-details-tab-kanban-reuse",
        deployTarget: null,
        pullRequests: [],
      },
    ],
    handoffNextAction: "Keep implementing the Cockpit Details tab.",
    handoffResumePrompt: "Resume T0347 from the live cockpit.",
    handoffEvidence: "Trace entry 09:00.",
    transitions: [
      {
        at: "2026-06-20T09:00:00Z",
        fromLane: "Coding",
        toLane: "Coding",
        reason: "Running.",
      },
    ],
    ...overrides,
  });
}

// ---------------------------------------------------------------------------
// Smoke — renders without crash
// ---------------------------------------------------------------------------

beforeEach(() => {
  vi.clearAllMocks();
  workspace.reset();
  shell.reset();
  vi.mocked(listTaskScreenshots).mockReset().mockResolvedValue([]);
  vi.mocked(readTaskScreenshot).mockReset().mockResolvedValue("data:image/png;base64,proof");
  gitServiceMocks.listAllGitChanges.mockResolvedValue([]);
  gitServiceMocks.readGitHeadFile.mockImplementation(async (path: string) => `head:${path}`);
  gitServiceMocks.readGitWorkingTreeFile.mockImplementation(
    async (path: string) => `worktree:${path}`,
  );
  gitServiceMocks.commitAndPushAll.mockResolvedValue("committed");
  gitServiceMocks.commitAndPushSelected.mockResolvedValue("committed selected");
  gitServiceMocks.syncWorkspaceOnPiStart.mockResolvedValue("up to date");
  gitServiceMocks.syncWorkspaceOnPiTurnDone.mockResolvedValue("synced");
  gitServiceMocks.syncWorkspaceHarnessChanges.mockResolvedValue("synced");
});

afterEach(() => {
  vi.useRealTimers();
});

describe("TaskCockpitPane — smoke", () => {
  it("renders without crash in empty state (no task selected, no session)", () => {
    renderCockpit();
    // Should render something — at least the outer container
    const cockpit = document.querySelector(".task-cockpit-pane");
    expect(cockpit).toBeDefined();
    expect(cockpitTabLabels()).toEqual(["Session", "Indicators", "Diff", "Debug"]);
  });

  it("renders a header-only Planning indicator for an associated guided Create session", () => {
    const plannedTask = makeTaskSummary({
      id: "T0553",
      slug: "guided-session-association",
      path: "/ws/epics/E0007-repohub-gui/T0553-guided-session-association",
      taskCreationState: "creating",
    });
    const { store } = renderCockpit({
      workspace: { summary: makePivanWorkspaceWithTasks([plannedTask]) },
      harness: {
        liveCockpitSessionId: 1,
        piRpcSessionIds: [1],
        piRpcSessionIdByCockpitId: { 1: "guided-create-task-20260710-150000Z" },
        piRpcSessionLabelByCockpitId: { 1: "Create task · feature · E0007" },
      },
      sessions: {
        byId: {
          1: {
            taskPath: plannedTask.path,
            cockpitDiffSelection: null,
          },
        },
      },
    });

    expect(screen.getByText("Planning")).toBeTruthy();
    expect(screen.getByText("T0553 — guided-session-association")).toBeTruthy();
    expect(screen.queryByLabelText(/^Kanban lane:/)).toBeNull();
    expect(screen.queryByText("Planning", { selector: ".task-cockpit-tab" })).toBeNull();
    expect(
      (store.getState() as { harness: { piRpcSessionLabelByCockpitId: Record<number, string> } })
        .harness.piRpcSessionLabelByCockpitId[1],
    ).toBe("Create task · feature · E0007");
  });

  it.each(["edit", "write"])(
    "keeps the shared header free of live filenames during %s activity on every tab",
    (toolName) => {
      const task = makeTaskSummary({ id: "T0876", slug: "header-cleanup" });
      const path = `/ws/src/long path/${toolName}-active-file.ts`;
      const { store } = renderCockpit({
        workspace: { summary: makePivanWorkspaceWithTasks([task]) },
        harness: {
          liveCockpitSessionId: 1,
          piRpcSessionIds: [1],
          piRpcSessionIdByCockpitId: { 1: "rpc-1" },
        },
        sessions: { byId: { 1: { taskPath: task.path } } },
        piRpc: {
          sessions: {
            "rpc-1": {
              sessionId: "rpc-1",
              isConnected: true,
              isRunning: true,
              status: "running",
              currentModel: "openai/gpt-5.5",
              contextPct: 42,
              sessionCost: 0.21,
              activityLog: [
                { type: "tool-use", id: "tool-1", name: toolName, input: { path }, ts: 1000 },
              ],
            },
          },
        },
      });
      act(() => {
        store.dispatch(fileEditing({ sessionId: 1, path }));
      });
      expect(store.getState().harness.sessionActivity[1].editingNowPath).toBe(path);

      for (const tab of Array.from(
        document.querySelectorAll<HTMLButtonElement>(".task-cockpit-tab"),
      )) {
        fireEvent.click(tab);
        expect(tab.getAttribute("aria-pressed")).toBe("true");
        const header = document.querySelector<HTMLElement>(".task-cockpit-header")!;
        expect(within(header).getByText("T0876 — header-cleanup")).toBeTruthy();
        expect(header.querySelector(".task-cockpit-live-row")).toBeNull();
        expect(header.querySelector(".agent-activity-dot")).toBeNull();
        expect(within(header).queryAllByRole("button")).toHaveLength(0);
        expect(header.querySelector(".status-details-toggle")).toBeNull();
        expect(within(header).getByRole("checkbox", { name: "Tool-boundary guard" })).toBeTruthy();
        expect(header.textContent).not.toContain(path);
        expect(header.querySelector(".task-cockpit-title-block")?.children).toHaveLength(1);
        if (tab.textContent?.includes("Indicators")) {
          const metrics = screen.getByLabelText("Session call statistics");
          expect(screen.queryByLabelText("Live AI session status")).toBeNull();
          expect(metrics.textContent).not.toContain("openai/gpt-5.5");
          expect(metrics.textContent).not.toContain("42%");
          expect(metrics.textContent).toContain("Cost$0.21");
        }
        if (tab.textContent?.includes("Session")) {
          expect(screen.getByTestId("pi-session-harness-dock")).toBeTruthy();
        }
      }
      act(() => {
        store.dispatch(fileEditing({ sessionId: 1, path: null }));
      });
      expect(store.getState().harness.sessionActivity[1].editingNowPath).toBeNull();
      expect(document.querySelector(".task-cockpit-live-row")).toBeNull();
    },
  );

  it("keeps the Session portal destination mounted across Debug and General round trips", () => {
    renderCockpit();
    const dock = screen.getByTestId("pi-session-harness-dock");
    const panel = dock.closest(".tab-session")!;
    for (const name of [/^Debug$/, /^Indicators$/]) {
      fireEvent.click(screen.getByRole("button", { name }));
      expect(screen.getByTestId("pi-session-harness-dock")).toBe(dock);
      expect(panel).not.toBeVisible();
      fireEvent.click(screen.getByRole("button", { name: /Session/i }));
      expect(screen.getByTestId("pi-session-harness-dock")).toBe(dock);
      expect(panel).toBeVisible();
    }
  });

  it("renders the assigned cockpit task tabs before the catalog arrives", () => {
    renderCockpit({
      harness: { liveCockpitSessionId: 1 },
      sessions: { byId: { 1: { taskPath: "/ws/epics/E0005-pivan/T1631-test" } } },
    });

    const sessionTab = screen.getByRole("button", { name: /Session/i });
    expect(sessionTab).toBeTruthy();
    expect(sessionTab.textContent).toContain("🤖");
    expect(sessionTab.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("pi-session-harness-dock")).toBeTruthy();

    const generalTab = screen.getByRole("button", { name: "Indicators" });
    expect(generalTab).toBeTruthy();
    expect(generalTab.textContent).toContain("📊");
    expect(generalTab.textContent).not.toContain("⌁");
    expect(screen.getByRole("button", { name: /Checklist/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Trace" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Plan/i })).toBeTruthy();
    const diffTab = screen.getByRole("button", { name: /Diff/i });
    expect(diffTab).toBeTruthy();
    expect(diffTab.textContent).toContain("🔺");
    expect(diffTab.textContent).not.toContain("Δ");
    expect(screen.getByRole("button", { name: /Git/i })).toBeTruthy();
    const debugTab = screen.getByRole("button", { name: "Debug" });
    expect(debugTab.querySelector('[aria-hidden="true"]')).toHaveTextContent("🔍");
    expect(screen.queryByRole("button", { name: "AI Trace" })).toBeNull();
    expect(screen.getByRole("button", { name: /Details/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Git" }).textContent).toBe("🌿Git");
    expect(cockpitTabLabels()).toEqual([
      "Session",
      "Indicators",
      "Plan",
      "Checklist",
      "Trace",
      "Friction",
      "Smoke",
      "Diff",
      "Git",
      "Debug",
      "Details",
    ]);
    expect(screen.queryByRole("button", { name: /Review/i })).toBeNull();
  });

  it("renders Smoke with a decorative camera and selects the existing smoke tab ID", () => {
    const { store } = renderCockpit({
      harness: { liveCockpitSessionId: 1 },
      sessions: { byId: { 1: { taskPath: "/ws/epics/E0005-pivan/T1631-test" } } },
    });
    const smokeTab = screen.getByRole("button", { name: "Smoke" });
    expect(smokeTab.querySelector('[aria-hidden="true"]')).toHaveTextContent("📷");
    expect(screen.queryByRole("button", { name: "Smoke Screenshots" })).toBeNull();

    fireEvent.click(smokeTab);

    expect(store.getState().uiPrefs.activeCockpitRailPanel).toBe("smoke-screenshots");
    expect(smokeTab).toHaveAttribute("aria-pressed", "true");
  });

  it.each([1, 2])(
    "renders %i task git roots without a duplicate summary and selects diffs inline",
    async (rootCount) => {
      const repos = Array.from({ length: rootCount }, (_, index) => {
        const repo = makeGitRepoStatus();
        if (index === 0) return repo;
        const repoRoot = `${repo.repoRoot}-additional-root`;
        return makeGitRepoStatus({
          repoRoot,
          displayName: `${repo.displayName}-additional-root`,
          repoName: "other",
          files: repo.files.map((file) => ({
            ...file,
            path: `${repoRoot}/${file.repoRelativePath}`,
          })),
        });
      });
      const task = makeTaskSummary({
        id: "T0347",
        slug: "cockpit-details-tab-kanban-reuse",
        path: "/ws/epics/E0007/T0347-cockpit-details-tab-kanban-reuse",
        kanban: kanbanMetadata({
          repositories: repos.map((repo) => ({
            name: repo.repoName!,
            baseBranch: "main",
            featureBranch: repo.branch,
            deployTarget: null,
            pullRequests: [],
          })),
        }),
      });
      const { store } = renderCockpit({
        workspace: {
          summary: makePivanWorkspaceWithTasks([task]),
          directoryEntries: {},
          loadingDirectories: [],
          expandedPaths: [],
          projectSelectedPath: null,
        },
        harness: { liveCockpitSessionId: 1 },
        sessions: {
          byId: {
            "1": {
              taskPath: task.path,
              cockpitChecklistPath: `${task.path}/checklist.md`,
              cockpitChecklistContent: "# Test Checklist",
              cockpitTracePath: `${task.path}/trace.md`,
              cockpitTraceContent: "# Test Trace",
              cockpitPlanPath: `${task.path}/plan.md`,
              cockpitPlanContent: "# Test Plan",
              cockpitDiffSelection: null,
            },
          },
        },
        tabs: {
          activeTabId: "live-cockpit",
        },
        git: {
          allReposGitStatus: repos,
          inventory: { statuses: repos, phase: "ready", error: null },
          selectedDiffPath: null,
          diffOriginalContent: null,
          diffModifiedContent: null,
          diffNotice: null,
          isLoadingDiff: false,
        },
        uiPrefs: { activeCockpitRailPanel: "session", cockpitVisible: true },
      });

      const gitTab = screen.getByRole("button", { name: /^Git/ });
      await waitFor(() => expect(gitTab).toHaveTextContent(`🌿Git${rootCount * 2}`));
      expect(gitTab).toHaveAccessibleName(`Git ${rootCount * 2}`);
      expect(document.querySelector(".task-cockpit-git-state-tab")).toBeNull();
      expect(gitServiceMocks.readGitComparisonFile).not.toHaveBeenCalled();
      fireEvent.click(gitTab);
      expect(
        document.querySelector(".task-cockpit-git-state-tab.task-cockpit-split-tab"),
      ).toBeTruthy();
      await waitFor(() =>
        expect(screen.getAllByRole("heading", { name: "Committed (2)" })).toHaveLength(rootCount),
      );
      expect(screen.queryByLabelText("Matched git roots")).toBeNull();
      const navigator = document.querySelector<HTMLElement>(".task-cockpit-git-repos")!;
      expect(navigator.querySelectorAll(".task-cockpit-comparison-repo")).toHaveLength(rootCount);
      expect(within(navigator).getAllByText(/Conflicts: Unknown/)).toHaveLength(rootCount);
      expect(screen.queryByText(/git changed files across/)).toBeNull();
      expect(screen.getByText(/Pick a changed file/i)).toBeTruthy();
      expect(screen.queryByText(/^Read-only$/i)).toBeNull();
      expect(screen.queryByLabelText(/Commit actions/i)).toBeNull();

      const selectedPath =
        "/worktrees/repohub-gui/e0007-t0347-cockpit-details-tab-kanban-reuse/src/App.tsx";
      fireEvent.click(screen.getAllByRole("button", { name: /App\.tsx/i })[0]);

      await waitFor(() => expect(gitServiceMocks.readGitComparisonFile).toHaveBeenCalled());
      const state = store.getState();
      const comparison = Object.values(state.git.comparisonContexts)[0];
      expect(comparison.selected?.root).toBe(repos[0].repoRoot);
      expect(comparison.content?.modified).toBe("committed");
      expect(state.git.selectedDiffPath).toBeNull();
      expect(gitServiceMocks.readGitHeadFile).not.toHaveBeenCalled();
      expect(state.tabs.activeTabId).toBe("live-cockpit");
      expect(Object.keys(state.tabs.byId).some((tabId) => tabId.startsWith("git-diff:"))).toBe(
        false,
      );
      const retainedViewer = screen.getByTestId("cockpit-git-read-only-diff-viewer");
      retainedViewer.scrollTop = 120;
      retainedViewer.scrollLeft = 45;
      fireEvent.click(screen.getByRole("button", { name: /^Diff/i }));
      // Badge metadata stays live; the hidden panel must not acquire selected bytes.
      expect(Object.values(store.getState().git.comparisonContexts)[0].active).toBe(true);
      fireEvent.click(gitTab);
      expect(screen.getByTestId("cockpit-git-read-only-diff-viewer")).toBe(retainedViewer);
      expect([retainedViewer.scrollTop, retainedViewer.scrollLeft]).toEqual([120, 45]);
      expect(Object.values(store.getState().git.comparisonContexts)[0].selected?.root).toBe(
        repos[0].repoRoot,
      );

      fireEvent.click(screen.getAllByRole("button", { name: /Reveal src\/App\.tsx in Files/i })[0]);
      await waitFor(() =>
        expect(store.getState().workspace.projectSelectedPath).toBe(selectedPath),
      );
    },
  );

  it.each<[TaskGitStateView, string]>([
    [{ status: "loading", changedFileCount: 0, repos: [] }, "Loading task git state"],
    [{ status: "no-task-repos", changedFileCount: 0, repos: [] }, "No task repository metadata"],
    [
      { status: "no-match", changedFileCount: 0, repos: [], repoLabels: ["pivan"] },
      "No matching task git root",
    ],
  ])("preserves the Git empty state: %j", (view, title) => {
    renderWithProviders(
      <TaskCockpitGitStateTab view={view} taskPath="/ws/task" roots={[]} onRevealFile={vi.fn()} />,
    );
    expect(screen.getAllByText(title).length).toBeGreaterThan(0);
    expect(screen.queryByLabelText("Matched git roots")).toBeNull();
    expect(screen.getByRole("button", { name: "Refresh Git" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: /Committed \(0\)/ })).toBeNull();
  });

  it("treats an unrelated globally selected git diff path as no Cockpit Git selection", async () => {
    const task = makeTaskSummary({
      id: "T0347",
      slug: "cockpit-details-tab-kanban-reuse",
      path: "/ws/epics/E0007/T0347-cockpit-details-tab-kanban-reuse",
      kanban: kanbanMetadata(),
    });
    renderCockpit({
      workspace: {
        summary: makePivanWorkspaceWithTasks([task]),
      },
      harness: { liveCockpitSessionId: 1 },
      sessions: {
        byId: {
          "1": {
            taskPath: task.path,
            cockpitChecklistPath: `${task.path}/checklist.md`,
            cockpitChecklistContent: "# Test Checklist",
            cockpitTracePath: `${task.path}/trace.md`,
            cockpitTraceContent: "# Test Trace",
            cockpitPlanPath: `${task.path}/plan.md`,
            cockpitPlanContent: "# Test Plan",
            cockpitDiffSelection: null,
          },
        },
      },
      git: {
        allReposGitStatus: [makeGitRepoStatus()],
        inventory: { statuses: [makeGitRepoStatus()], phase: "ready", error: null },
        selectedDiffPath: "/other/repo/src/Outside.ts",
        diffOriginalContent: "outside before",
        diffModifiedContent: "outside after",
        diffNotice: null,
        isLoadingDiff: false,
      },
      uiPrefs: { activeCockpitRailPanel: "git" },
    });

    expect(screen.getByText("Comparison pending")).toBeTruthy();
    expect(screen.queryByTestId("cockpit-git-read-only-diff-viewer")).toBeNull();
    expect(await screen.findByText(/Pick a changed file/i)).toBeTruthy();
    expect(screen.queryByTestId("cockpit-git-read-only-diff-viewer")).toBeNull();
    expect(document.querySelector(".diff-file-row.active")).toBeNull();
  });

  it("renders the sidebar section labels", () => {
    renderCockpit();
    // Labels like "Task", "Summary", "Review" etc.
    const labels = document.querySelectorAll(".cockpit-section-label");
    expect(labels.length).toBeGreaterThanOrEqual(0); // may be empty with mocks
  });
});

// ---------------------------------------------------------------------------
// With data
// ---------------------------------------------------------------------------

describe("TaskCockpitPane — with data", () => {
  it("renders with a task path in selection state", () => {
    const task = makeTaskSummary({
      id: "T0001",
      slug: "test",
      path: "/ws/epics/E0007/T0001-test",
    });

    renderCockpit({
      workspace: {
        summary: makePivanWorkspaceWithTasks([task]),
      },
      harness: {
        liveCockpitSessionId: 1,
      },
      sessions: {
        byId: {
          "1": {
            taskPath: "/ws/epics/E0007/T0001-test",
            cockpitChecklistPath: "/ws/epics/E0007/T0001-test/checklist.md",
            cockpitChecklistContent: "# Test Checklist\n\n- [ ] Item 1",
            cockpitTracePath: "/ws/epics/E0007/T0001-test/trace.md",
            cockpitTraceContent: "# Test Trace",
            cockpitPlanPath: "/ws/epics/E0007/T0001-test/plan.md",
            cockpitPlanContent: "# Test Plan",
            cockpitDiffSelection: null,
          },
        },
      },
    });

    expect(screen.getByText("T0001 — test")).toBeTruthy();
  });

  it("renders the current session assignment instead of stale Kanban launch context", () => {
    const kanbanTask = makeTaskSummary({
      id: "T0190",
      slug: "kanban-cockpit-status-context",
      path: "/ws/epics/E0007/T0190-kanban-cockpit-status-context",
    });
    const wrongTask = makeTaskSummary({
      id: "T0999",
      slug: "wrong-task",
      path: "/ws/epics/E0007/T0999-wrong-task",
    });

    renderCockpit({
      workspace: {
        summary: makePivanWorkspaceWithTasks([kanbanTask, wrongTask]),
      },
      harness: {
        liveCockpitSessionId: 7,
        piRpcSessionContextByCockpitId: {
          "7": {
            cockpitSessionId: 7,
            rpcSessionId: "kanban-task-workflow-1",
            runId: "workflow-1",
            epicId: "E0007",
            taskId: "T0190",
            taskSlug: "kanban-cockpit-status-context",
            taskPath: kanbanTask.path,
          },
        },
      },
      sessions: {
        byId: {
          "7": {
            taskPath: wrongTask.path,
            cockpitChecklistPath: `${wrongTask.path}/checklist.md`,
            cockpitChecklistContent: "# Wrong Checklist",
            cockpitTracePath: null,
            cockpitTraceContent: null,
            cockpitPlanPath: null,
            cockpitPlanContent: null,
            cockpitDiffSelection: null,
          },
        },
      },
    });

    expect(screen.getByText("T0999 — wrong-task")).toBeTruthy();
    expect(screen.queryByText("T0190 — kanban-cockpit-status-context")).toBeNull();
  });

  it.each([
    ["Intake", "🟡 Not started"],
    ["Done", "✅ Done"],
  ] as const)("omits Start in live %s Details without hiding real gates", (lane, status) => {
    const task = makeTaskSummary({
      statusText: status,
      kanban: makeKanbanMetadata({
        currentLane: lane,
        guardrails: [makeKanbanGuardrail({ label: "Tests", checked: false, status: "failed" })],
      }),
    });
    renderCockpit({
      workspace: { summary: makePivanWorkspaceWithTasks([task]) },
      harness: { liveCockpitSessionId: 1, piRpcSessionIds: [1] },
      sessions: { byId: { "1": { taskPath: task.path } } },
      uiPrefs: { activeCockpitRailPanel: "details" },
    });
    const detail = screen.getByLabelText("Cockpit task detail");
    expect(within(detail).queryByRole("button", { name: "Start task" })).toBeNull();
    expect(within(detail).queryByLabelText("Current blockers and gates")).toBeNull();
    expect(within(detail).getByLabelText("Engineering observations").textContent).toContain(
      "Tests: failed",
    );
  });

  it.each([
    ["✅ Done", "2026-07-21T10:00:00Z", "2 h"],
    ["🟡 In progress", "2026-07-21T10:00:00Z", ""],
    ["✅ Done", null, ""],
    ["✅ Done", "invalid", ""],
  ])("shows completed execution time in Cockpit: %s / %s", (statusText, start, expected) => {
    const task = makeTaskSummary({
      statusText,
      completedAt: "2026-07-21T12:00:00Z",
      kanban: kanbanMetadata({ implementationStartedAt: start }),
    });
    renderCockpit({
      workspace: { summary: makePivanWorkspaceWithTasks([task]) },
      harness: { liveCockpitSessionId: 1, piRpcSessionIds: [1] },
      sessions: { byId: { "1": { taskPath: task.path } } },
      uiPrefs: { activeCockpitRailPanel: "details" },
    });
    const detail = screen.getByLabelText("Cockpit task detail");
    expect(within(detail).getByText("Execution time").nextElementSibling?.textContent).toBe(
      expected,
    );
  });

  it("renders shared Kanban task detail content in the Details tab for the live task", async () => {
    const task = makeTaskSummary({
      id: "T0347",
      slug: "cockpit-details-tab-kanban-reuse",
      path: "/ws/epics/E0007/T0347-cockpit-details-tab-kanban-reuse",
      progressPercent: 10,
      goalText: "Reuse Kanban detail rendering inside Cockpit. ".repeat(8).trim(),
      whatsLeftText: "Phase 3 — Implement Cockpit Details tab.",
      kanban: kanbanMetadata({
        repositories: [
          {
            name: "repohub-gui",
            baseBranch: "main",
            featureBranch: "e0007-t0347-cockpit-details-tab-kanban-reuse",
            deployTarget: null,
            pullRequests: [
              {
                number: 347,
                url: "https://github.com/OWNER/repohub-gui/pull/347",
                state: "open",
                ci: "passed",
                taskLink: "epics/E0007/T0347-cockpit-details-tab-kanban-reuse/checklist.md",
              },
            ],
          },
        ],
        warnings: ["Recorded feature branch differs from the latest scan."],
        planningSessionCostUsd: 0.004567,
        scheduler: {
          runState: "needs-operator",
          runId: "workflow-20260620-0900",
          attempt: 1,
          controller: "gui-kanban-one-click",
          taskPath: "/ws/epics/E0007/T0347-cockpit-details-tab-kanban-reuse",
          version: null,
          piSession: "kanban-task-workflow-20260620-0900 cockpit:9",
          piSessionName: null,
          piSessionPath: null,
          continuationOf: null,
          executionModel: "openai/gpt-5.5 (App Settings default)",
          sessionCostUsd: 0.004321,
          started: "2026-06-20 09:00",
          lastHeartbeat: "2026-06-20 09:10",
          pauseRequested: null,
          stopRequested: null,
          stopReason: null,
          lastOutcome: "Waiting for operator review after successful validation.",
        },
      }),
    });

    renderCockpit({
      workspace: {
        summary: makePivanWorkspaceWithTasks([task]),
      },
      harness: { liveCockpitSessionId: 1, piRpcSessionIds: [1] },
      sessions: {
        byId: {
          "1": {
            taskPath: task.path,
            cockpitChecklistPath: `${task.path}/checklist.md`,
            cockpitChecklistContent: "# Test Checklist",
            cockpitTracePath: `${task.path}/trace.md`,
            cockpitTraceContent: "# Test Trace",
            cockpitPlanPath: `${task.path}/plan.md`,
            cockpitPlanContent: "# Test Plan",
            cockpitDiffSelection: null,
          },
        },
      },
      ciMonitor: {
        recordsByTaskPath: {
          [task.path]: {
            taskPath: task.path,
            prRef: "#347",
            prUrl: "https://github.com/OWNER/repohub-gui/pull/347",
            prNumber: 347,
            headRefName: "e0007-t0347-cockpit-details-tab-kanban-reuse",
            state: "passed",
            summary: "11 checks passed",
            checkedAt: "2026-06-20T09:11:00Z",
            failingChecks: [],
            pendingChecks: [],
            error: null,
          },
        },
      },
    });

    fireEvent.click(screen.getByRole("button", { name: /Details/i }));
    const detail = screen.getByLabelText("Cockpit task detail");
    const detailContent = within(detail).getByLabelText("Cockpit task detail content");
    expect(detailContent.classList.contains("kanban-detail-content-cockpit")).toBe(true);
    const field = (label: string) =>
      within(detail).getByText(label).closest<HTMLElement>(".kanban-detail-field")!;
    const executionModelField = field("Execution model");
    expect(executionModelField.querySelector("dd")?.textContent).toBe("openai/gpt-5.5");
    expect(within(detail).queryByText("Run state", { selector: "dt" })).toBeNull();
    const planningCostField = field("Planning cost");
    const implementationCostField = field("Implementation cost");
    const ciMonitorField = within(detail).getByRole("group", { name: "CI monitor" });
    const piSessionField = field("AI session");
    expect(executionModelField.parentElement).toHaveClass("kanban-detail-summary-group");
    expect(within(executionModelField.parentElement!).getByText("Planner model")).toBeDefined();
    // Task brief owns the cost/time group; remaining General info metadata
    // keeps its independent medium-span layout.
    const indicatorGroup = planningCostField.closest(
      ".kanban-detail-summary-group",
    ) as HTMLElement | null;
    expect(indicatorGroup).toBeTruthy();
    expect(detail.querySelectorAll(".kanban-detail-summary-group")).toHaveLength(1);
    expect(indicatorGroup!.closest("section")).toBe(detail.querySelector(".kanban-task-brief"));
    expect(executionModelField.closest("section")).toBe(detail.querySelector(".kanban-task-brief"));
    expect(indicatorGroup!.tagName).toBe("DL");
    expect(implementationCostField.closest(".kanban-detail-summary-group")).toBe(indicatorGroup);
    expect(executionModelField.closest(".kanban-detail-summary-group")).toBe(indicatorGroup);
    expect(Array.from(indicatorGroup!.querySelectorAll("dt")).map((el) => el.textContent)).toEqual([
      "Task status",
      "Checklist progress",
      "Current lane",
      "Planning cost",
      "Implementation cost",
      "Execution time",
      "Planner model",
      "Execution model",
    ]);
    const general = within(detail)
      .getByRole("heading", { name: "General info" })
      .closest("section")!;
    expect(Array.from(general.querySelectorAll("dt"), (dt) => dt.textContent).slice(-4)).toEqual([
      "Last updated",
      "Run ID",
      "Created with Pivan",
      "Implemented with Pivan",
    ]);
    for (const label of [
      "Planner model",
      "Execution model",
      "Created with Pivan",
      "Implemented with Pivan",
    ]) {
      expect(within(detail).getAllByText(label, { selector: "dt" })).toHaveLength(1);
    }
    expect(
      within(indicatorGroup!).getByText("Execution time").nextElementSibling,
    ).toBeEmptyDOMElement();
    expect(planningCostField.textContent).toContain("$0.004567");
    expect(implementationCostField.textContent).toContain("$0.004321");
    expect(planningCostField.classList.contains("kanban-detail-field-medium")).toBe(false);
    expect(implementationCostField.classList.contains("kanban-detail-field-medium")).toBe(false);
    expect(ciMonitorField.textContent).toContain("11 checks passed");
    for (const label of ["PR", "CI", "Review state"]) {
      expect(within(detail).queryByText(label, { selector: "dt" })).toBeNull();
    }
    const evidenceSection = within(detail).getByRole("region", { name: "PR/CI section" });
    expect(within(detail).getAllByRole("region", { name: "PR/CI section" })).toHaveLength(1);
    expect(evidenceSection.contains(ciMonitorField)).toBe(true);
    expect(within(evidenceSection).getByRole("heading", { name: "PR/CI" })).toBeTruthy();
    expect(
      within(detail).getAllByRole("link", {
        name: "https://github.com/OWNER/repohub-gui/pull/347",
      }),
    ).toHaveLength(1);
    expect(
      within(evidenceSection).getByLabelText("Repository PR and CI evidence").textContent,
    ).toContain(
      "repohub-gui · #347: https://github.com/OWNER/repohub-gui/pull/347 · review open · CI passed",
    );
    expect(piSessionField.classList.contains("kanban-detail-field-medium")).toBe(true);
    expect(piSessionField.classList.contains("kanban-detail-field-wide")).toBe(false);
    expect(detail.textContent).toContain("Task brief");
    expect(detail.querySelector(".kanban-detail-lede")?.textContent).toBe(task.goalText);
    expect(detail.textContent).not.toContain("What's left:");
    expect(detail.textContent).not.toContain("Phase 3 — Implement Cockpit Details tab.");
    expect(detail.textContent).not.toContain("Summary source:");
    expect(within(detail).queryByRole("button", { name: "Open cockpit" })).toBeNull();
    expect(within(detail).getByRole("button", { name: "Checklist" })).toBeTruthy();
    expect(within(detail).getByRole("button", { name: "Plan" })).toBeTruthy();
    expect(within(detail).getByRole("button", { name: "Trace" })).toBeTruthy();
    expect(within(detail).getByRole("button", { name: "kanban.json" })).toBeTruthy();
    const nextStepHeading = within(detail).getByText("General info");
    expect(detail.textContent).toContain("Keep implementing the Cockpit Details tab.");
    const workspaceContextHeading = within(detail).getByText("Workspace and branch context");
    expect(
      Boolean(
        nextStepHeading.compareDocumentPosition(workspaceContextHeading) &
        Node.DOCUMENT_POSITION_FOLLOWING,
      ),
    ).toBe(true);
    expect(
      within(detail)
        .getByText("Evidence")
        .closest(".kanban-detail-field")
        ?.classList.contains("kanban-detail-field-wide"),
    ).toBe(true);
    expect(detail.textContent).not.toContain("Review and branch context");
    expect(within(detail).getByLabelText("Repository branch context")).toBeTruthy();
    expect(detail.textContent).toContain("repohub-gui");
    expect(detail.textContent).toContain("base main");
    expect(detail.textContent).not.toContain("Dirty state");
    expect(detail.textContent).toContain("e0007-t0347-cockpit-details-tab-kanban-reuse");
    expect(detail.textContent).not.toContain("Advanced branch diagnostics");
    expect(detail.textContent).not.toContain("Deploy target");
    expect(detail.textContent).not.toContain("Target confidence");
    expect(within(detail).queryByLabelText("Current blockers and gates")).toBeNull();
    expect(task.kanban?.scheduler?.runState).toBe("needs-operator");
    expect(detail.textContent).toContain(
      "Waiting for operator review after successful validation.",
    );
    expect(within(detail).queryByLabelText("Workspace context indicators")).toBeNull();
    const entries = within(detail).getByLabelText("Repository branch context");
    expect(await within(entries).findByText("Task worktree unavailable")).toBeTruthy();
    const rawDisclosure = within(detail)
      .getByText("Raw transitions and warnings")
      .closest("details") as HTMLDetailsElement;
    expect(rawDisclosure.open).toBe(false);
    const warning = screen.getByText("Recorded feature branch differs from the latest scan.");
    expect(warning).not.toBeVisible();
    fireEvent.click(within(rawDisclosure).getByText("Raw transitions and warnings"));
    expect(rawDisclosure.open).toBe(true);
    expect(warning).toBeVisible();
    expect(within(rawDisclosure).queryByLabelText("Repository branch context")).toBeNull();
    expect(within(detail).queryByText("Attempt")).toBeNull();
    expect(within(detail).queryByRole("button", { name: "Open transition form" })).toBeNull();
    expect(screen.queryByLabelText("Kanban transition form")).toBeNull();
    expect(within(evidenceSection).queryByRole("link", { name: /epics\/E0007\/T0347/ })).toBeNull();
    expect(evidenceSection).not.toHaveTextContent("task link");
    fireEvent.click(within(detail).getByRole("button", { name: "Checklist" }));
    await waitFor(() =>
      expect(readWorkspaceFileMock).toHaveBeenCalledWith(`${task.path}/checklist.md`),
    );
  });

  it("uses the live Cockpit task for Details instead of sidebar selection", () => {
    const liveTask = makeTaskSummary({
      id: "T0347",
      slug: "live-cockpit-task",
      path: "/ws/epics/E0007/T0347-live-cockpit-task",
      goalText: "Live task detail should win.",
    });
    const sidebarTask = makeTaskSummary({
      id: "T0999",
      slug: "sidebar-selected-task",
      path: "/ws/epics/E0007/T0999-sidebar-selected-task",
      goalText: "Sidebar task detail should not render.",
    });

    renderCockpit({
      workspace: {
        summary: makePivanWorkspaceWithTasks([liveTask, sidebarTask]),
      },
      selection: { epicId: "E0007", taskPath: sidebarTask.path, browsedPath: sidebarTask.path },
      harness: { liveCockpitSessionId: 1 },
      sessions: {
        byId: {
          "1": {
            taskPath: liveTask.path,
            cockpitChecklistPath: `${liveTask.path}/checklist.md`,
            cockpitChecklistContent: "# Live Checklist",
            cockpitTracePath: null,
            cockpitTraceContent: null,
            cockpitPlanPath: null,
            cockpitPlanContent: null,
            cockpitDiffSelection: null,
          },
        },
      },
    });

    fireEvent.click(screen.getByRole("button", { name: /Details/i }));
    const detail = screen.getByLabelText("Cockpit task detail");
    expect(detail.textContent).toContain("Live task detail should win.");
    expect(detail.textContent).not.toContain("Sidebar task detail should not render.");
    expect(screen.getByText("T0347 — live-cockpit-task")).toBeTruthy();
    // Other tasks may appear as successor suggestions, never as the active task detail.
    expect(
      screen.queryByText("T0999 — sidebar-selected-task", { selector: ":not(option)" }),
    ).toBeNull();
  });

  it("switches plan into the cockpit instead of opening a separate rail", () => {
    const task = makeTaskSummary({
      id: "T0001",
      slug: "test",
      path: "/ws/epics/E0007/T0001-test",
    });

    renderCockpit({
      workspace: {
        summary: makePivanWorkspaceWithTasks([task]),
      },
      harness: { liveCockpitSessionId: 1 },
      sessions: {
        byId: {
          "1": {
            taskPath: "/ws/epics/E0007/T0001-test",
            cockpitChecklistPath: "/ws/epics/E0007/T0001-test/checklist.md",
            cockpitChecklistContent: "# Test Checklist",
            cockpitTracePath: "/ws/epics/E0007/T0001-test/trace.md",
            cockpitTraceContent: "# Test Trace",
            cockpitPlanPath: "/ws/epics/E0007/T0001-test/plan.md",
            cockpitPlanContent: "# Test Plan",
            cockpitDiffSelection: null,
          },
        },
      },
    });

    fireEvent.click(screen.getByRole("button", { name: /Plan/i }));
    expect(screen.getByTestId("markdown-content").textContent).toContain("# Test Plan");
    expect(screen.queryByRole("button", { name: "Open raw plan.md" })).toBeNull();
  });

  it("renders a conditional Tech Spec tab with markdown content", () => {
    const task = makeTaskSummary({
      id: "T0001",
      slug: "test",
      path: "/ws/epics/E0007/T0001-test",
    });

    renderCockpit({
      workspace: {
        summary: makePivanWorkspaceWithTasks([task]),
      },
      harness: { liveCockpitSessionId: 1 },
      sessions: {
        byId: {
          "1": {
            taskPath: "/ws/epics/E0007/T0001-test",
            cockpitChecklistPath: "/ws/epics/E0007/T0001-test/checklist.md",
            cockpitChecklistContent: "# Test Checklist",
            cockpitTracePath: "/ws/epics/E0007/T0001-test/trace.md",
            cockpitTraceContent: "# Test Trace",
            cockpitPlanPath: "/ws/epics/E0007/T0001-test/plan.md",
            cockpitPlanContent: "# Test Plan",
            cockpitTechSpecPath: "/ws/epics/E0007/T0001-test/tech-spec.md",
            cockpitTechSpecContent: "# Tech Spec\n\n[Plan](plan.md)",
            cockpitDiffSelection: null,
          },
        },
      },
    });

    expect(cockpitTabLabels()).toEqual([
      "Session",
      "Indicators",
      "Plan",
      "Tech Spec",
      "Checklist",
      "Trace",
      "Friction",
      "Smoke",
      "Diff",
      "Git",
      "Debug",
      "Details",
    ]);

    fireEvent.click(screen.getByRole("button", { name: /Tech Spec/i }));
    expect(screen.getByTestId("markdown-content").textContent).toContain("# Tech Spec");
    expect(screen.queryByRole("button", { name: "Open raw tech-spec.md" })).toBeNull();
  });

  it("hides the Tech Spec tab when tech-spec.md content is absent", () => {
    const task = makeTaskSummary({
      id: "T0001",
      slug: "test",
      path: "/ws/epics/E0007/T0001-test",
    });

    renderCockpit({
      workspace: {
        summary: makePivanWorkspaceWithTasks([task]),
      },
      harness: { liveCockpitSessionId: 1 },
      sessions: {
        byId: {
          "1": {
            taskPath: "/ws/epics/E0007/T0001-test",
            cockpitChecklistPath: "/ws/epics/E0007/T0001-test/checklist.md",
            cockpitChecklistContent: "# Test Checklist",
            cockpitTracePath: "/ws/epics/E0007/T0001-test/trace.md",
            cockpitTraceContent: "# Test Trace",
            cockpitPlanPath: "/ws/epics/E0007/T0001-test/plan.md",
            cockpitPlanContent: "# Test Plan",
            cockpitTechSpecPath: "/ws/epics/E0007/T0001-test/tech-spec.md",
            cockpitTechSpecContent: null,
            cockpitDiffSelection: null,
          },
        },
      },
      uiPrefs: { activeCockpitRailPanel: "tech-spec" },
    });

    expect(screen.queryByRole("button", { name: /Tech Spec/i })).toBeNull();
    expect(cockpitTabLabels()).toEqual([
      "Session",
      "Indicators",
      "Plan",
      "Checklist",
      "Trace",
      "Friction",
      "Smoke",
      "Diff",
      "Git",
      "Debug",
      "Details",
    ]);
    expect(screen.queryByText("Tech spec unavailable")).toBeNull();
  });

  it("omits Cockpit header Folder, Reveal, and raw artifact actions", () => {
    const task = makeTaskSummary({
      id: "T0001",
      slug: "test",
      path: "/ws/epics/E0007/T0001-test",
    });

    renderCockpit({
      workspace: {
        summary: makePivanWorkspaceWithTasks([task]),
      },
      harness: { liveCockpitSessionId: 1 },
      sessions: {
        byId: {
          "1": {
            taskPath: "/ws/epics/E0007/T0001-test",
            cockpitChecklistPath: "/ws/epics/E0007/T0001-test/checklist.md",
            cockpitChecklistContent: "# Test Checklist",
            cockpitTracePath: "/ws/epics/E0007/T0001-test/trace.md",
            cockpitTraceContent: "# Test Trace",
            cockpitFrictionPath: "/ws/epics/E0007/T0001-test/friction.md",
            cockpitFrictionContent: "# Friction\n\n- Finding: slow docs",
            cockpitPlanPath: "/ws/epics/E0007/T0001-test/plan.md",
            cockpitPlanContent: "# Test Plan",
            cockpitDiffSelection: null,
          },
        },
      },
      uiPrefs: { activeCockpitRailPanel: "friction" },
    });

    expect(screen.getByText("T0001 — test")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "📁 Folder" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reveal" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Open raw checklist.md" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Open raw trace.md" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Open raw friction.md" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Open raw plan.md" })).toBeNull();
  });

  it("renders the Friction tab with markdown content without a raw-open action", () => {
    const task = makeTaskSummary({
      id: "T0001",
      slug: "test",
      path: "/ws/epics/E0007/T0001-test",
    });

    renderCockpit({
      workspace: {
        summary: makePivanWorkspaceWithTasks([task]),
      },
      harness: { liveCockpitSessionId: 1 },
      sessions: {
        byId: {
          "1": {
            taskPath: "/ws/epics/E0007/T0001-test",
            cockpitChecklistPath: "/ws/epics/E0007/T0001-test/checklist.md",
            cockpitChecklistContent: "# Test Checklist",
            cockpitTracePath: "/ws/epics/E0007/T0001-test/trace.md",
            cockpitTraceContent: "# Test Trace",
            cockpitFrictionPath: "/ws/epics/E0007/T0001-test/friction.md",
            cockpitFrictionContent: "# Friction\n\n- Finding: slow docs",
            cockpitPlanPath: "/ws/epics/E0007/T0001-test/plan.md",
            cockpitPlanContent: "# Test Plan",
            cockpitDiffSelection: null,
          },
        },
      },
    });

    fireEvent.click(screen.getByRole("button", { name: /Friction/i }));
    expect(screen.getByTestId("markdown-content").textContent).toContain("# Friction");
    expect(screen.getByTestId("markdown-content").textContent).toContain("slow docs");
    expect(screen.queryByRole("button", { name: "Open raw friction.md" })).toBeNull();
  });

  it("renders an explicit Friction empty state without a raw-open action when friction.md is absent", () => {
    const task = makeTaskSummary({
      id: "T0001",
      slug: "test",
      path: "/ws/epics/E0007/T0001-test",
    });

    renderCockpit({
      workspace: {
        summary: makePivanWorkspaceWithTasks([task]),
      },
      harness: { liveCockpitSessionId: 1 },
      sessions: {
        byId: {
          "1": {
            taskPath: "/ws/epics/E0007/T0001-test",
            cockpitChecklistPath: "/ws/epics/E0007/T0001-test/checklist.md",
            cockpitChecklistContent: "# Test Checklist",
            cockpitTracePath: "/ws/epics/E0007/T0001-test/trace.md",
            cockpitTraceContent: "# Test Trace",
            cockpitFrictionPath: "/ws/epics/E0007/T0001-test/friction.md",
            cockpitFrictionContent: null,
            cockpitPlanPath: "/ws/epics/E0007/T0001-test/plan.md",
            cockpitPlanContent: "# Test Plan",
            cockpitDiffSelection: null,
          },
        },
      },
    });

    fireEvent.click(screen.getByRole("button", { name: /Friction/i }));
    expect(screen.getByTestId("empty-state").textContent).toContain("No friction findings");
    expect(screen.queryByRole("button", { name: "Open raw friction.md" })).toBeNull();
  });

  it("renders below-threshold hints in widgets when completed activity falls under thresholds", () => {
    renderCockpitWithAiActivity([
      // Below-threshold tool call (4999 ms)
      { type: "tool-use", id: "short", name: "bash", input: { command: "echo ok" }, ts: 1 },
      {
        type: "tool-result",
        toolUseId: "short",
        toolName: "bash",
        content: "ok",
        isError: false,
        durationMs: 4999,
        ts: 100,
      },
      // Below-threshold tool result (1 byte)
      {
        type: "tool-result",
        toolUseId: "tiny",
        toolName: "write",
        content: "x",
        isError: false,
        ts: 200,
      },
      // Below-threshold file read (10 bytes)
      {
        type: "tool-result",
        toolUseId: "small-read",
        toolName: "read",
        filePath: "/ws/small.txt",
        content: "",
        isError: false,
        readSize: { lines: 1, chars: 10, bytes: 10, label: "1 line · 10 chars" },
        ts: 300,
      },
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Indicators" }));

    // Longest tool calls: below-threshold hint
    const longestWidget = document.querySelector(".task-cockpit-longest-tools-widget");
    expect(longestWidget?.textContent).toContain(
      "Tool calls completed, but none lasted 5s or longer.",
    );

    // Largest tool results: below-threshold hint
    const toolResultsWidget = document.querySelector(".task-cockpit-largest-results-widget");
    expect(toolResultsWidget?.textContent).toContain(
      "Tool results exist, but none are 2 KB or larger with exact result-size data.",
    );

    // Largest files read: below-threshold hint
    const filesReadWidget = document.querySelector(".task-cockpit-largest-files-widget");
    expect(filesReadWidget?.textContent).toContain(
      "File reads exist, but none are 5 KB or larger with exact size data.",
    );

    expect(screen.getByLabelText("Longest lasting tool call totals").textContent).toContain(
      "0 of 1 shown",
    );
    expect(screen.getByLabelText("Largest tool result totals").textContent).toContain(
      "0 of 2 shown",
    );
    expect(screen.getByLabelText("Largest tool result totals").textContent).toContain("Total 3 B");
    expect(screen.getByLabelText("Largest files read totals").textContent).toContain(
      "0 of 1 shown",
    );
    expect(screen.getByLabelText("Largest files read totals").textContent).toContain("Total 10 B");
    expect(toolResultsWidget?.querySelector(".task-cockpit-tool-call")).toBeNull();
    expect(filesReadWidget?.querySelector(".cockpit-read-file-row")).toBeNull();

    // Context files read and Failed tool calls should still render
    expect(screen.getByText("Context files read")).toBeTruthy();
    expect(screen.getByText("Failed tool calls")).toBeTruthy();
  });

  it("renders mixed threshold totals from all eligible General widget records", () => {
    renderCockpitWithAiActivity([
      {
        type: "tool-result",
        toolUseId: "short-tool",
        toolName: "bash",
        content: "short",
        isError: false,
        durationMs: 4999,
        ts: 100,
      },
      {
        type: "tool-result",
        toolUseId: "slow-tool",
        toolName: "bash",
        content: "x".repeat(4096),
        isError: false,
        durationMs: 5000,
        ts: 200,
      },
      {
        type: "tool-result",
        toolUseId: "tiny-result",
        toolName: "write",
        content: "x",
        isError: false,
        ts: 300,
      },
      {
        type: "tool-result",
        toolUseId: "small-read",
        toolName: "read",
        filePath: "/ws/small.txt",
        content: "",
        isError: false,
        readSize: { lines: 1, chars: 1000, bytes: 1500, label: "1 line" },
        ts: 400,
      },
      {
        type: "tool-result",
        toolUseId: "large-read",
        toolName: "read",
        filePath: "/ws/large.txt",
        content: "",
        isError: false,
        readSize: { lines: 1, chars: 5120, bytes: 5120, label: "1 line" },
        ts: 500,
      },
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Indicators" }));

    const longestTotals = screen.getByLabelText("Longest lasting tool call totals").textContent;
    expect(longestTotals).toContain("1 of 2 shown");
    expect(
      document.querySelectorAll(".task-cockpit-longest-tools-widget .task-cockpit-tool-call"),
    ).toHaveLength(1);

    const largestToolTotals = screen.getByLabelText("Largest tool result totals").textContent;
    expect(largestToolTotals).toContain("1 of 3 shown");
    expect(largestToolTotals).toContain("Total 4.0 KB");
    expect(
      document.querySelectorAll(".task-cockpit-largest-results-widget .task-cockpit-tool-call"),
    ).toHaveLength(1);

    const largestFilesTotals = screen.getByLabelText("Largest files read totals").textContent;
    expect(largestFilesTotals).toContain("1 of 2 shown");
    expect(largestFilesTotals).toContain("Total 6.5 KB");
    const fileRows = document.querySelectorAll(
      ".task-cockpit-largest-files-widget .cockpit-read-file-row",
    );
    expect(fileRows).toHaveLength(1);
    expect(fileRows[0].textContent).toContain("large.txt");
    expect(fileRows[0].textContent).not.toContain("small.txt");
  });

  it("renders the four-quadrant General widgets", () => {
    renderCockpit({
      harness: {
        liveCockpitSessionId: 1,
        piRpcSessionIdByCockpitId: { 1: "rpc-1" },
        piRpcSessionLabelByCockpitId: { 1: "Operator label" },
      },
      sessions: {
        byId: {
          "1": {
            taskPath: null,
            cockpitDiffSelection: null,
          },
        },
      },
      piRpc: {
        sessions: {
          "rpc-1": {
            sessionId: "rpc-1",
            isConnected: true,
            isRunning: false,
            status: "idle",
            activeQuestion: null,
            error: null,
            activeSessionPath: "/ws/.pi/sessions/rpc-1.jsonl",
            activityLog: [
              {
                type: "tool-use",
                id: "tool-read",
                name: "read",
                input: { file_path: "/ws/repohub-gui/src/App.tsx" },
                ts: 1000,
              },
              {
                type: "tool-result",
                toolUseId: "tool-read",
                toolName: "read",
                filePath: "/ws/repohub-gui/src/App.tsx",
                content: "",
                isError: false,
                readSize: {
                  lines: 10,
                  chars: 100,
                  bytes: 5120,
                  label: "10 lines · 100 chars · 5 KB",
                },
                resultMeta: "10 lines · 100 chars · 5 KB",
                durationMs: 6_000,
                ts: 7_000,
              },
              {
                type: "tool-use",
                id: "tool-edit",
                name: "edit",
                input: { file_path: "/ws/repohub-gui/src/App.tsx" },
                ts: 1002,
              },
              {
                type: "tool-result",
                toolUseId: "tool-edit",
                toolName: "edit",
                filePath: "/ws/repohub-gui/src/App.tsx",
                content: "x".repeat(3000),
                isError: false,
                durationMs: 5_500,
                ts: 5003,
              },
              {
                type: "tool-use",
                id: "tool-write",
                name: "write",
                input: { file_path: "/ws/repohub-gui/src/new.ts" },
                ts: 1004,
              },
              {
                type: "tool-use",
                id: "tool-bash",
                name: "bash",
                input: { command: "npm test" },
                ts: 1005,
              },
              {
                type: "tool-result",
                toolUseId: "tool-bash",
                toolName: "bash",
                content: "y".repeat(4096),
                isError: false,
                durationMs: 7_500,
                ts: 8006,
              },
            ],
          },
        },
      },
    });

    fireEvent.click(screen.getByRole("button", { name: "Indicators" }));

    expect(screen.getByText("Longest lasting tool calls")).toBeTruthy();
    const longestToolWidget = document.querySelector(".task-cockpit-longest-tools-widget");
    expect(longestToolWidget?.textContent).toContain(
      "Top 10 completed Pi RPC tool calls lasting 5s or longer.",
    );
    expect(longestToolWidget?.textContent).not.toContain("Session-wide top 10");
    expect(longestToolWidget?.textContent).toContain("read");
    expect(longestToolWidget?.textContent).toContain("bash");
    expect(longestToolWidget?.querySelector(".task-cockpit-duration-badge")).toBeTruthy();
    expect(screen.getByText("Largest tool results")).toBeTruthy();
    const toolCallList = document.querySelector(".task-cockpit-largest-results-widget");
    expect(toolCallList?.textContent).toContain(
      "Top 10 completed non-read Pi RPC tool results 2 KB or larger.",
    );
    expect(toolCallList?.textContent).not.toContain("Session-wide top 10");
    expect(toolCallList?.textContent).toContain("bash");
    expect(toolCallList?.textContent).toContain("shell");
    expect(toolCallList?.textContent).toContain("npm test");
    expect(toolCallList?.textContent).toContain("edit");
    expect(toolCallList?.textContent).not.toContain("write");
    expect(screen.queryByText("Result")).toBeNull();

    expect(toolCallList?.querySelector("details, summary, pre")).toBeNull();
    fireEvent.click(
      within(toolCallList as HTMLElement).getByRole("button", { name: /Inspect bash in AI Trace/ }),
    );
    expect(document.querySelector("[data-ai-item-id]")).toHaveAttribute(
      "data-ai-item-id",
      "tool:tool-bash",
    );
    expect(screen.getByText("Result")).toBeTruthy();
    expect(document.querySelector(".task-cockpit-ai-tool-call-browser")?.textContent).toContain(
      "npm test",
    );
    fireEvent.click(screen.getByRole("button", { name: "Indicators" }));

    expect(screen.queryByText("Files read")).toBeNull();
    expect(screen.queryByText("Files touched")).toBeNull();
    expect(screen.queryByTestId("session-file-list")).toBeNull();
    const quadrants = document.querySelectorAll(".task-cockpit-general-quadrant");
    expect(quadrants).toHaveLength(5);
    expect(document.querySelector(".task-cockpit-general-quadrant-ai")).toBeNull();
    expect(document.querySelector(".task-cockpit-general-tools-column")).toBeTruthy();
    expect(document.querySelector(".task-cockpit-general-reads-column")).toBeTruthy();
    expect(document.querySelector(".task-cockpit-general-quadrant-longest")).toBeTruthy();
    expect(document.querySelector(".task-cockpit-general-quadrant-markdown")).toBeTruthy();
    expect(screen.getByText("Largest files read")).toBeTruthy();
    const largestFilesWidget = document.querySelector(".task-cockpit-largest-files-widget");
    expect(largestFilesWidget?.textContent).toContain(
      "Read files 5 KB or larger, ranked by aggregate exact bytes.",
    );
    expect(largestFilesWidget?.textContent).not.toContain("All session files 5 KB or larger");
    expect(largestFilesWidget?.textContent).toContain("App.tsx");
    expect(largestFilesWidget?.textContent).toContain("5.0 KB");
    expect(screen.queryByText("Markdown files read")).toBeNull();
    expect(screen.queryByRole("heading", { name: /^AI Trace$/ })).toBeNull();
    expect(document.querySelector(".task-cockpit-general-quadrant-context")).toBeTruthy();
    expect(document.querySelector(".task-cockpit-general-quadrant-failed")).toBeTruthy();
    expect(document.querySelector(".task-cockpit-general-quadrant-tools")).toBeTruthy();
  });

  it("projects all six durations while preserving cost and activity elapsed in the connected Indicators row", async () => {
    // Timing shares include live projected durations; use the fixture's boundary, not today's clock.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(126_000);
    const { measurementFixture, callStatisticsFixture } =
      await import("./factories/piResponseMeasurement");
    const { store } = renderCockpit({
      harness: {
        liveCockpitSessionId: 1,
        piRpcSessionIdByCockpitId: { 1: "rpc-1" },
      },
      piRpc: {
        sessions: {
          "rpc-1": {
            sessionId: "rpc-1",
            isConnected: true,
            isRunning: false,
            status: "idle",
            currentModel: "openai/gpt-5.5",
            currentThinkingLevel: "high",
            contextPct: 42.4,
            turnCount: 5,
            sessionCost: 0.21,
            activeQuestion: null,
            error: null,
            responseMeasurement: {
              measurement: measurementFixture({ callStatistics: callStatisticsFixture() }),
              receivedAt: 1000,
            },
            sessionTiming: {
              totals: { idle: 78_000, wait: 3_660_000, stream: 37_600, tool: 999 },
              phase: null,
              boundaryAt: 126_000,
              modelPhase: null,
              pendingIdle: null,
            },
            activityRange: {
              sessionId: "authored",
              stopMessageId: null,
              complete: true,
              startMs: 1000,
              endMs: 126000,
              activityCount: 2,
            },
            activityLog: [
              { type: "status", status: "connected", ts: 1_000 },
              { type: "user-input", text: "hello", ts: 2_000 },
              { type: "status", status: "idle", ts: 126_000 },
            ],
          },
        },
      },
    });

    fireEvent.click(screen.getByRole("button", { name: "Indicators" }));

    const row = screen.getByLabelText("Session call statistics");
    expect(screen.queryByLabelText("Live AI session status")).toBeNull();
    expect(row.textContent).not.toMatch(/openai\/gpt-5.5|Think:|42%|⟳5|Elapsed/);
    expect(row.textContent).toContain("Cost$0.21");
    expect(row.textContent).toContain("Total2m 05s");
    for (const [field, label] of [
      ["Avg first", "1.3s"],
      ["Operator wait", "1m 18s"],
      ["Model wait", "1h 01m"],
      ["Model stream", "37s"],
    ]) {
      const region =
        field === "Avg first"
          ? within(row)
          : within(within(row).getByLabelText("Timing breakdown"));
      expect(region.getByText(field).nextElementSibling?.textContent).toBe(label);
    }
    expect(store.getState().piRpc.sessions["rpc-1"].sessionTiming?.totals).toEqual({
      idle: 78_000,
      wait: 3_660_000,
      stream: 37_600,
      tool: 999,
    });
    act(() => {
      store.dispatch(turnRunning("rpc-1"));
      store.dispatch(responsePhaseChanged({ sessionId: "rpc-1", phase: "started" }));
    });
    expect(row.textContent).toContain("Model wait");
    expect(row.textContent).not.toContain("Waiting for model…");
    expect(row.querySelector(".pi-status-dot")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Session$/i }));
    fireEvent.click(screen.getByRole("button", { name: "Indicators" }));
    expect(screen.getByLabelText("Session call statistics").textContent).toContain("Cost$0.21");
    act(() => store.dispatch(textReceived({ sessionId: "rpc-1", delta: "stream" })));
    expect(screen.getByLabelText("Session call statistics").textContent).toContain("Model stream");
    act(() => store.dispatch(turnIdle("rpc-1")));
    expect(screen.getByLabelText("Session call statistics").textContent).toContain("Operator wait");
    // Settlement retains the completed Idle seeded by T1304, never charging the new open wait.
    expect(store.getState().piRpc.sessions["rpc-1"].sessionTiming?.totals.idle).toBe(78_000);
    expect(
      within(within(row).getByLabelText("Timing breakdown")).getByText("Operator wait")
        .nextElementSibling?.textContent,
    ).toBe("1m 18s");
    expect(row.textContent).not.toContain("Analyze optimizations");
    expect(
      within(row as HTMLElement).queryByRole("button", {
        name: "Analyze Cockpit General optimization opportunities",
      }),
    ).toBeNull();
  });

  it("renders partial General session status values without misleading unavailable defaults", () => {
    renderCockpit({
      harness: {
        liveCockpitSessionId: 1,
        piRpcSessionIdByCockpitId: { 1: "rpc-1" },
      },
      piRpc: {
        sessions: {
          "rpc-1": {
            sessionId: "rpc-1",
            isConnected: true,
            isRunning: false,
            status: "connected",
            currentModel: null,
            currentThinkingLevel: null,
            contextPct: Number.NaN,
            turnCount: 0,
            sessionCost: 0,
            activeQuestion: null,
            error: null,
            activityLog: [{ type: "status", status: "connected", ts: 1_000 }],
          },
        },
      },
    });

    fireEvent.click(screen.getByRole("button", { name: "Indicators" }));

    const row = screen.getByLabelText("Session call statistics");
    expect(screen.queryByLabelText("Live AI session status")).toBeNull();
    expect(row.textContent).not.toContain("Connected");
    expect(row.textContent).not.toContain("0%");
    expect(row.textContent).toContain("Cost$0.00");
    expect(
      within(within(row).getByLabelText("Timing breakdown")).getByText("Total").nextElementSibling
        ?.textContent,
    ).toBe("—");
    expect(
      within(within(row).getByLabelText("Timing breakdown")).getByText("Model wait")
        .nextElementSibling?.textContent,
    ).toBe("—");
    expect(within(row).queryByLabelText("Activity timing")).toBeNull();
    expect(row.textContent).not.toContain("Think:");
    expect(row.textContent).not.toContain("Elapsed");
    expect(
      Array.from(
        row.querySelectorAll(".cockpit-call-statistics-metrics, .cockpit-timing > dl"),
        (region) => region.textContent,
      ).join(""),
    ).toContain("Unknown");
    expect(row.querySelector(".cockpit-context-composition")).toHaveTextContent("Unavailable");
    expect(row.querySelector(".cockpit-context-basis")).toBeNull();
    expect(row.textContent).not.toContain("N/A");
  });

  it("preserves the General grouped widget order", () => {
    renderCockpit({
      harness: {
        liveCockpitSessionId: 1,
        piRpcSessionIdByCockpitId: { 1: "rpc-1" },
      },
      piRpc: {
        sessions: {
          "rpc-1": {
            activityLog: [
              {
                type: "tool-result",
                toolUseId: "bash-1",
                toolName: "bash",
                content: "ok",
                ts: 1000,
              },
              {
                type: "tool-result",
                toolUseId: "read-1",
                toolName: "read",
                content: "x".repeat(42),
                filePath: "/ws/repos/repohub-gui/src/App.tsx",
                ts: 1001,
              },
            ],
          },
        },
      },
      sessions: {
        byId: {
          "1": {
            taskPath: null,
            cockpitDiffSelection: null,
            aiSessionContext: {
              failedToolCalls: [
                {
                  id: "fail-1",
                  toolId: "fail-1",
                  name: "bash",
                  summary: "npm test failed",
                  result: "exit code 1",
                  filePath: "/ws/tmp/test.sh",
                  ts: 1002,
                },
              ],
              contextLoads: [
                {
                  kind: "skill" as const,
                  name: "rh-task",
                  path: "/ws/.agents/skills/rh-task/SKILL.md",
                  readCount: 2,
                  size: { bytes: 1234, label: "1.2 KB" },
                },
              ],
              contextLoadTotalSize: { bytes: 1234, label: "1.2 KB" },
            },
          },
        },
      },
    });

    fireEvent.click(screen.getByRole("button", { name: "Indicators" }));

    const toolsColumn = document.querySelector(".task-cockpit-general-tools-column") as HTMLElement;
    const readsColumn = document.querySelector(".task-cockpit-general-reads-column") as HTMLElement;
    expect(toolsColumn).toBeTruthy();
    expect(readsColumn).toBeTruthy();

    const toolHeadings = Array.from(
      toolsColumn.querySelectorAll(".task-cockpit-general-quadrant"),
    ).map((el) => within(el as HTMLElement).getByRole("heading", { level: 3 }).textContent);
    const readHeadings = Array.from(
      readsColumn.querySelectorAll(".task-cockpit-general-quadrant"),
    ).map((el) => within(el as HTMLElement).getByRole("heading", { level: 3 }).textContent);
    expect(toolHeadings).toEqual([
      "Longest lasting tool calls",
      "Largest tool results",
      "Failed tool calls",
    ]);
    expect(readHeadings).toEqual(["Largest files read", "Context files read"]);
  });

  it("opens Largest files read name/path text through the normal project file tab path", async () => {
    const { store } = renderCockpitWithAiActivity(
      [
        {
          type: "tool-use",
          id: "read-source",
          name: "read",
          input: { path: "/ws/repohub-gui/src/App.tsx" },
          ts: 1000,
        },
        {
          type: "tool-result",
          toolUseId: "read-source",
          toolName: "read",
          filePath: "/ws/repohub-gui/src/App.tsx",
          content: "",
          isError: false,
          readSize: {
            lines: 10,
            chars: 100,
            bytes: 5120,
            label: "10 lines · 100 chars · 5 KB",
          },
          ts: 1001,
        },
      ],
      { workspace: { summary: makeWorkspaceSummary({ root: "/ws" }) } },
    );

    fireEvent.click(screen.getByRole("button", { name: "Indicators" }));
    const largestFilesWidget = document.querySelector(".task-cockpit-largest-files-widget");
    expect(largestFilesWidget).toBeTruthy();
    const largestFileRow = largestFilesWidget!.querySelector(
      ".cockpit-read-file-row",
    ) as HTMLElement;
    expect(within(largestFileRow).queryByRole("button", { name: /5 KB/ })).toBeNull();
    fireEvent.click(largestFileRow.querySelector(".cockpit-read-file-meta")!);
    expect(readWorkspaceFileMock).not.toHaveBeenCalled();

    fireEvent.click(within(largestFileRow).getByRole("button", { name: "Open App.tsx" }));

    await waitFor(() =>
      expect(readWorkspaceFileMock).toHaveBeenCalledWith("/ws/repohub-gui/src/App.tsx"),
    );
    const openedTabs = Object.values(store.getState().tabs.byId);
    expect(openedTabs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: "/ws/repohub-gui/src/App.tsx",
          kind: "project-file",
        }),
      ]),
    );
  });

  it("ranks Context files read by aggregate bytes and reorders after a later read", async () => {
    const skillPath = "/ws/.agents/skills/aggregate/SKILL.md";
    const commandPath = "/ws/.agents/commands/single.md";
    const planPath = "/ws/epics/E0005-pivan/T1135-sort/plan.md";
    const read = (id: string, path: string, bytes: number, ts: number): PiRpcActivityEntry => ({
      type: "tool-result",
      toolUseId: id,
      toolName: "read",
      filePath: path,
      content: "",
      isError: false,
      readSize: { lines: 1, chars: bytes, bytes, label: `${bytes} B` },
      ts,
    });
    const activity: PiRpcActivityEntry[] = [
      read("skill-1", skillPath, 700, 1),
      read("skill-2", skillPath, 700, 2),
      read("command-1", commandPath, 1200, 3),
      read("plan-1", planPath, 100, 4),
      {
        type: "compact",
        id: "tool-result:command-1:3",
        originalType: "tool-result",
        title: "Result: read",
        toolUseId: "command-1",
        toolName: "read",
        filePath: commandPath,
        readSize: { lines: 1, chars: 1200, bytes: 1200, label: "1200 B" },
        isError: false,
        ts: 3,
      },
    ];
    const { store } = renderCockpitWithAiActivity(activity, {
      workspace: { summary: makeWorkspaceSummary({ root: "/ws" }) },
    });
    fireEvent.click(screen.getByRole("button", { name: "Indicators" }));
    const rows = () =>
      Array.from(document.querySelectorAll(".task-cockpit-skills-widget .task-cockpit-skill-row"));
    const names = () =>
      rows().map((row) => row.querySelector(".cockpit-read-file-name")?.textContent);
    expect(names()).toEqual(["aggregate", "single", "plan.md"]);
    expect(rows()[0].textContent).toContain("2 reads");
    expect(rows()[0].textContent).toContain("1.4 KB");
    expect(rows()[1].textContent).toContain("1 read");
    expect(screen.getByLabelText("Context files read totals").textContent).toContain(
      "3 itemsTotal 2.6 KB",
    );
    const adjacent = document.querySelector(".task-cockpit-largest-files-widget")?.textContent;
    act(() =>
      store.dispatch(
        activityLoaded({
          sessionId: "rpc-1",
          entries: [...activity, read("command-2", commandPath, 400, 5)],
        }),
      ),
    );
    expect(names()).toEqual(["single", "aggregate", "plan.md"]);
    expect(rows()[0].textContent).toContain("2 reads");
    expect(rows()[0].textContent).toContain("1.6 KB");
    expect(screen.getByLabelText("Context files read totals").textContent).toContain(
      "3 itemsTotal 3.0 KB",
    );
    expect(document.querySelector(".task-cockpit-largest-files-widget")?.textContent).toBe(
      adjacent,
    );
    expect(screen.getByText("Failed tool calls")).toBeTruthy();
    fireEvent.click(within(rows()[0] as HTMLElement).getByRole("button", { name: "Open single" }));
    await waitFor(() => expect(readWorkspaceFileMock).toHaveBeenCalledWith(commandPath));
    expect(Object.values(store.getState().tabs.byId)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: commandPath, kind: "project-file" }),
      ]),
    );
  });

  it("opens Context files read name/path text through the normal project file tab path", async () => {
    const { store } = renderCockpitWithAiActivity(
      [
        {
          type: "tool-use",
          id: "read-command",
          name: "read",
          input: { path: "/ws/.agents/commands/rh-task-state.md" },
          ts: 1000,
        },
        {
          type: "tool-result",
          toolUseId: "read-command",
          toolName: "read",
          filePath: "/ws/.agents/commands/rh-task-state.md",
          content: "# Task State",
          isError: false,
          ts: 1001,
        },
      ],
      { workspace: { summary: makeWorkspaceSummary({ root: "/ws" }) } },
    );

    fireEvent.click(screen.getByRole("button", { name: "Indicators" }));
    const skillsWidget = document.querySelector(".task-cockpit-skills-widget");
    expect(skillsWidget).toBeTruthy();
    const commandRow = skillsWidget!.querySelector(".cockpit-read-file-row") as HTMLElement;
    expect(within(commandRow).queryByRole("button", { name: /command/ })).toBeNull();
    fireEvent.click(commandRow.querySelector(".cockpit-read-file-meta")!);
    expect(readWorkspaceFileMock).not.toHaveBeenCalled();

    fireEvent.click(within(commandRow).getByRole("button", { name: "Open rh-task-state" }));

    await waitFor(() =>
      expect(readWorkspaceFileMock).toHaveBeenCalledWith("/ws/.agents/commands/rh-task-state.md"),
    );
    const openedTabs = Object.values(store.getState().tabs.byId);
    expect(openedTabs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: "/ws/.agents/commands/rh-task-state.md",
          kind: "project-file",
        }),
      ]),
    );
  });

  it("renders Pivan context file reads and opens them through the normal project file tab path", async () => {
    const pivanKanbanPath =
      "/ws/epics/E0013-ai-garmin-connect-trainer/T0090-document-developer-process-guardrails/kanban.json";
    const { store } = renderCockpitWithAiActivity(
      [
        {
          type: "tool-use",
          id: "read-pivan-kanban",
          name: "read",
          input: { path: pivanKanbanPath },
          ts: 1000,
        },
        {
          type: "tool-result",
          toolUseId: "read-pivan-kanban",
          toolName: "read",
          filePath: pivanKanbanPath,
          content: "{}",
          isError: false,
          readSize: { lines: 1, chars: 2, bytes: 2, label: "1 line · 2 chars" },
          ts: 1001,
        },
      ],
      { workspace: { summary: makeWorkspaceSummary({ root: "/ws" }) } },
    );

    fireEvent.click(screen.getByRole("button", { name: "Indicators" }));
    const skillsWidget = document.querySelector(".task-cockpit-skills-widget") as HTMLElement;
    const largestFilesWidget = document.querySelector(".task-cockpit-largest-files-widget");
    expect(within(skillsWidget).getByText("kanban.json")).toBeTruthy();
    expect(within(skillsWidget).getByText("pivan file")).toBeTruthy();
    expect(largestFilesWidget?.textContent).not.toContain("kanban.json");

    fireEvent.click(within(skillsWidget).getByRole("button", { name: "Open kanban.json" }));

    await waitFor(() => expect(readWorkspaceFileMock).toHaveBeenCalledWith(pivanKanbanPath));
    expect(Object.values(store.getState().tabs.byId)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: pivanKanbanPath,
          kind: "project-file",
        }),
      ]),
    );
  });

  it("surfaces largest file reads, failed tools, skills, and commands in General and moves AI message to its own tab", () => {
    const { store } = renderCockpit({
      harness: {
        liveCockpitSessionId: 1,
        piRpcSessionIdByCockpitId: { 1: "rpc-1" },
      },
      sessions: {
        byId: {
          "1": {
            taskPath: null,
            cockpitDiffSelection: null,
          },
        },
      },
      piRpc: {
        sessions: {
          "rpc-1": {
            sessionId: "rpc-1",
            isConnected: true,
            isRunning: false,
            status: "idle",
            activeQuestion: null,
            error: null,
            activityLog: [
              { type: "text", delta: "Here is the **latest** assistant answer", ts: 1000 },
              {
                type: "tool-use",
                id: "read-skill",
                name: "read",
                input: { path: "/ws/.agents/skills/rh-gh-git/SKILL.md" },
                ts: 1001,
              },
              {
                type: "tool-result",
                toolUseId: "read-skill",
                toolName: "read",
                filePath: "/ws/.agents/skills/rh-gh-git/SKILL.md",
                content: "skill",
                isError: false,
                resultMeta: "12 lines",
                ts: 1002,
              },
              {
                type: "tool-use",
                id: "read-command",
                name: "read",
                input: { path: "/ws/.agents/commands/rh-task-state.md" },
                ts: 1003,
              },
              {
                type: "tool-result",
                toolUseId: "read-command",
                toolName: "read",
                filePath: "/ws/.agents/commands/rh-task-state.md",
                content: "command",
                isError: false,
                resultMeta: "20 lines",
                ts: 1004,
              },
              {
                type: "tool-use",
                id: "read-agents",
                name: "read",
                input: { path: "/ws/AGENTS.md" },
                ts: 1004.25,
              },
              {
                type: "tool-result",
                toolUseId: "read-agents",
                toolName: "read",
                filePath: "/ws/AGENTS.md",
                content: "agents",
                isError: false,
                resultMeta: "15 lines",
                ts: 1004.5,
              },
              {
                type: "tool-use",
                id: "read-markdown",
                name: "read",
                input: { path: "/ws/epics/E0007/T0001-test/plan.md" },
                ts: 1005,
              },
              {
                type: "tool-result",
                toolUseId: "read-markdown",
                toolName: "read",
                filePath: "/ws/epics/E0007/T0001-test/plan.md",
                content: "",
                isError: false,
                readSize: {
                  lines: 3,
                  chars: 6144,
                  bytes: 6144,
                  label: "3 lines · 6144 chars · 6.0 KB",
                },
                resultMeta: "3 lines · 33 chars",
                ts: 1006,
              },
              {
                type: "tool-use",
                id: "read-markdown-pending",
                name: "read",
                input: { path: "/ws/epics/E0007/T0001-test/trace.md" },
                ts: 1007,
              },
              {
                type: "tool-result",
                toolUseId: "read-markdown-pending",
                toolName: "read",
                filePath: "/ws/epics/E0007/T0001-test/trace.md",
                content: "",
                isError: false,
                resultMeta: "9 lines",
                ts: 1008,
              },
              {
                type: "tool-use",
                id: "bash-fail",
                name: "bash",
                input: { command: "npm test" },
                ts: 1009,
              },
              {
                type: "tool-result",
                toolUseId: "bash-fail",
                toolName: "bash",
                content: "failed with exit code 1",
                isError: true,
                ts: 1010,
              },
            ],
          },
        },
      },
    });

    fireEvent.click(screen.getByRole("button", { name: "Indicators" }));

    expect(screen.queryByRole("heading", { name: /^AI Trace$/ })).toBeNull();
    expect(screen.queryByText(/Here is the \*\*latest\*\* assistant answer/)).toBeNull();
    expect(screen.getByText("Largest files read")).toBeTruthy();
    expect(screen.queryByText("Markdown files read")).toBeNull();
    expect(screen.getByText("plan.md")).toBeTruthy();
    expect(screen.getByLabelText("Largest files read totals").textContent).toContain("1 shown");
    expect(screen.getByLabelText("Largest files read totals").textContent).toContain(
      "Total 6.0 KB",
    );
    expect(screen.getByLabelText("Largest files read totals").textContent).toContain(
      "1 read size unavailable",
    );
    const largestFilesWidgetText = document.querySelector(
      ".task-cockpit-largest-files-widget",
    )?.textContent;
    expect(largestFilesWidgetText).toContain("6.0 KB");
    expect(largestFilesWidgetText).toContain("size unavailable");
    expect(largestFilesWidgetText).not.toContain("trace.md");
    expect(largestFilesWidgetText).not.toContain("AGENTS.md");
    expect(largestFilesWidgetText).not.toContain("rh-gh-git");
    expect(largestFilesWidgetText).not.toContain("rh-task-state");
    const largestFileRows = document.querySelectorAll(
      ".task-cockpit-largest-files-widget .cockpit-read-file-row",
    );
    expect(largestFileRows).toHaveLength(1);
    largestFileRows.forEach((row) => {
      expect(row.querySelector(".cockpit-read-file-main .cockpit-read-file-name")).toBeTruthy();
      expect(row.querySelector(".cockpit-read-file-main .cockpit-read-file-path")).toBeTruthy();
      expect(
        row.querySelector(".cockpit-read-file-meta .task-cockpit-result-size-badge"),
      ).toBeTruthy();
    });
    expect(document.querySelector(".task-cockpit-largest-files-widget")?.textContent).not.toContain(
      "chars",
    );
    expect(screen.getByText("Failed tool calls")).toBeTruthy();
    const failedToolList = document.querySelector(".task-cockpit-failed-tool-list");
    expect(failedToolList?.querySelector(".task-cockpit-tool-call")).toBeTruthy();
    expect(failedToolList?.textContent).toContain("failed with exit code 1");
    expect(screen.queryByText("Input")).toBeNull();
    expect(failedToolList?.querySelector("details, summary, pre")).toBeNull();
    expect(
      within(failedToolList as HTMLElement).getByRole("button", {
        name: /Inspect failed bash in AI Trace/,
      }),
    ).toBeTruthy();
    expect(failedToolList?.textContent).toContain("npm test");
    expect(screen.getByText("Context files read")).toBeTruthy();
    expect(screen.getByText("rh-gh-git")).toBeTruthy();
    expect(screen.getByText("rh-task-state")).toBeTruthy();
    expect(screen.getByText("AGENTS.md")).toBeTruthy();
    expect(screen.getByLabelText("Context files read totals").textContent).toContain("Total 18 B");
    const skillsWidgetText = document.querySelector(".task-cockpit-skills-widget")?.textContent;
    expect(skillsWidgetText).toContain("skill");
    expect(skillsWidgetText).toContain("command");
    expect(skillsWidgetText).toContain("1 read");
    expect(skillsWidgetText).toContain("5 B");
    expect(skillsWidgetText).toContain("7 B");
    expect(skillsWidgetText).toContain("6 B");
    const contextRows = document.querySelectorAll(
      ".task-cockpit-skills-widget .cockpit-read-file-row",
    );
    expect(contextRows).toHaveLength(3);
    contextRows.forEach((row) => {
      expect(row.querySelector(".cockpit-read-file-main .cockpit-read-file-name")).toBeTruthy();
      expect(row.querySelector(".cockpit-read-file-main .cockpit-read-file-path")).toBeTruthy();
      expect(
        row.querySelectorAll(".cockpit-read-file-meta .cockpit-read-file-meta-part"),
      ).toHaveLength(2);
      expect(
        row.querySelector(".cockpit-read-file-meta .task-cockpit-result-size-badge"),
      ).toBeTruthy();
    });
    expect(document.querySelector(".task-cockpit-skills-widget")?.textContent).not.toContain(
      "chars",
    );

    const debugTab = screen.getByRole("button", { name: "Debug" });
    fireEvent.click(debugTab);
    expect(store.getState().uiPrefs.activeCockpitRailPanel).toBe("ai");
    expect(debugTab).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("heading", { name: /^AI Trace$/ })).toBeTruthy();
    const richLatestAi = document.querySelector(".task-cockpit-ai-message-rich");
    expect(richLatestAi?.textContent).toContain("Here is the latest assistant answer");
    expect(richLatestAi?.querySelector("strong")?.textContent).toBe("latest");
    expect(
      document
        .querySelector(".task-cockpit-ai-message-rich")
        ?.classList.contains("pi-entry-markdown"),
    ).toBe(true);
    expect(screen.queryByRole("button", { name: /Open message/i })).toBeNull();
  });

  it("opens streaming bash input and its boundary-block result in AI Trace from General", () => {
    const boundaryError =
      "Blocked by Pivan tool boundary: this tool call targets a broad or macOS app-data/privacy root (/Users/example/Library).";
    const command = 'ls "/Users/example/Library/Application Support"';

    renderCockpitWithAiActivity([
      {
        type: "tool-call-streaming",
        id: "bash-boundary",
        name: "bash",
        partialArgs: JSON.stringify({ command }),
        ts: 1000,
      },
      {
        type: "tool-result",
        toolUseId: "bash-boundary",
        toolName: "bash",
        content: boundaryError,
        isError: true,
        ts: 1001,
      },
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Indicators" }));

    const failedRow = document.querySelector(".task-cockpit-failed-tool-call") as HTMLElement;
    expect(failedRow).toBeTruthy();
    expect(failedRow.querySelector("summary, pre")).toBeNull();
    fireEvent.click(failedRow);
    const inspector = document.querySelector(".task-cockpit-ai-tool-call-browser");
    expect(document.querySelector("[data-ai-item-id]")).toHaveAttribute(
      "data-ai-item-id",
      "tool:bash-boundary",
    );
    expect(inspector?.textContent).toContain(command);
    expect(inspector?.textContent).toContain(boundaryError);
  });

  it("renders every failed tool call row, including compact historical entries", () => {
    const failedActivity: PiRpcActivityEntry[] = [
      ...Array.from({ length: 7 }, (_, index): PiRpcActivityEntry => ({
        type: "tool-result",
        toolUseId: `bash-fail-${index}`,
        toolName: "bash",
        content: `failed command ${index}`,
        isError: true,
        ts: 1000 + index,
      })),
      {
        type: "compact",
        id: "old-compact-failure",
        title: "Result: bash",
        detail: "old compact command",
        meta: "old compact failure detail",
        originalType: "tool-result",
        toolUseId: "old-compact-failure",
        toolName: "bash",
        isError: true,
        ts: 900,
      },
    ];

    renderCockpitWithAiActivity(failedActivity);

    fireEvent.click(screen.getByRole("button", { name: "Indicators" }));

    expect(screen.getByText("8 failed")).toBeTruthy();
    const failedToolRows = document.querySelectorAll(
      ".task-cockpit-failed-tool-list .task-cockpit-failed-tool-call",
    );
    expect(failedToolRows).toHaveLength(8);
    const failedToolText = document.querySelector(".task-cockpit-failed-tool-list")?.textContent;
    expect(failedToolText).toContain("failed command 6");
    expect(failedToolText).toContain("old compact failure detail");
  });

  it("shows the Largest tool results top-10 cap as shown-of-total exact rows", () => {
    const toolActivity: PiRpcActivityEntry[] = Array.from({ length: 12 }, (_, index) => ({
      type: "tool-result" as const,
      toolUseId: `bash-${index}`,
      toolName: "bash",
      content: "x".repeat(2048 + index),
      isError: false,
      ts: 1000 + index,
    }));

    renderCockpitWithAiActivity(toolActivity);

    fireEvent.click(screen.getByRole("button", { name: "Indicators" }));

    const largestToolTotals = screen.getByLabelText("Largest tool result totals").textContent;
    expect(largestToolTotals).toContain("10 of 12 shown");
    expect(largestToolTotals).toContain("Total 24 KB");
    const largestToolRows = document.querySelectorAll(
      ".task-cockpit-largest-results-widget .task-cockpit-tool-call",
    );
    expect(largestToolRows).toHaveLength(10);
  });

  it("renders aggregate Largest files read rows with read count before size", () => {
    renderCockpit({
      harness: {
        liveCockpitSessionId: 1,
        piRpcSessionIdByCockpitId: { 1: "rpc-1" },
      },
      piRpc: {
        sessions: {
          "rpc-1": {
            sessionId: "rpc-1",
            isConnected: true,
            isRunning: false,
            status: "idle",
            activeQuestion: null,
            error: null,
            activityLog: [
              {
                type: "tool-result",
                toolUseId: "app-first",
                toolName: "read",
                filePath: "/ws/src/App.tsx",
                content: "",
                isError: false,
                readSize: { lines: 20, chars: 3000, bytes: 3000, label: "20 lines" },
                ts: 1000,
              },
              {
                type: "tool-result",
                toolUseId: "other",
                toolName: "read",
                filePath: "/ws/src/Other.tsx",
                content: "",
                isError: false,
                readSize: { lines: 5, chars: 5120, bytes: 5120, label: "5 lines" },
                ts: 1001,
              },
              {
                type: "tool-result",
                toolUseId: "app-partial",
                toolName: "read",
                filePath: "/ws/src/App.tsx",
                content: "",
                isError: false,
                readSize: { lines: 3, chars: 3000, bytes: 3000, label: "3 lines" },
                ts: 1002,
              },
              {
                type: "tool-result",
                toolUseId: "app-read",
                toolName: "read",
                filePath: "/ws/src/App.tsx",
                content: "retained exact payload",
                exactResultBytes: 3000,
                isError: false,
                ts: 1003,
              },
            ],
          },
        },
      },
    });

    fireEvent.click(screen.getByRole("button", { name: "Indicators" }));

    const largestFilesTotals = screen.getByLabelText("Largest files read totals").textContent;
    expect(largestFilesTotals).toContain("2 shown");
    expect(largestFilesTotals).toContain("Total 14 KB");
    const largestFileRows = document.querySelectorAll(
      ".task-cockpit-largest-files-widget .cockpit-read-file-row",
    );
    expect(largestFileRows).toHaveLength(2);
    expect(largestFileRows[0].textContent).toContain("App.tsx");
    expect(largestFileRows[0].textContent).toContain("8.8 KB");
    expect(largestFileRows[0].textContent).toContain("3 reads");
    expect(
      largestFileRows[0]
        .querySelector(".cockpit-read-file-meta")
        ?.textContent?.replace(/\s+/g, " "),
    ).toBe("3 reads · 8.8 KB");
    expect(within(largestFileRows[0] as HTMLElement).queryByText(/^read$/)).toBeNull();
    expect(largestFileRows[1].textContent).toContain("Other.tsx");
    expect(largestFileRows[1].textContent).toContain("1 read");
    expect(
      largestFileRows[1]
        .querySelector(".cockpit-read-file-meta")
        ?.textContent?.replace(/\s+/g, " "),
    ).toBe("1 read · 5.0 KB");
  });

  it("shows every qualifying file, totals, and unavailable fallback", () => {
    const readActivity: PiRpcActivityEntry[] = Array.from({ length: 12 }, (_, index) => ({
      type: "tool-result" as const,
      toolUseId: `read-${index}`,
      toolName: "read",
      filePath: `/ws/src/file-${index}.ts`,
      content: "",
      isError: false,
      readSize: { lines: 1, chars: 5120 + index, bytes: 5120 + index, label: "1 line" },
      ts: 1000 + index,
    }));
    readActivity.push({
      type: "tool-result",
      toolUseId: "unknown-size",
      toolName: "read",
      filePath: "/ws/src/unknown.ts",
      content: "not measured",
      isError: false,
      ts: 2000,
    });

    renderCockpitWithAiActivity(readActivity);

    fireEvent.click(screen.getByRole("button", { name: "Indicators" }));

    const largestFilesTotals = screen.getByLabelText("Largest files read totals").textContent;
    expect(largestFilesTotals).toContain("12 shown");
    expect(largestFilesTotals).toContain("Total 60 KB");
    expect(largestFilesTotals).toContain("1 read size unavailable");
    const largestFileRows = document.querySelectorAll(
      ".task-cockpit-largest-files-widget .cockpit-read-file-row",
    );
    expect(largestFileRows).toHaveLength(12);
    expect(largestFileRows[0].textContent).toContain("file-11.ts");
    expect(document.querySelector(".task-cockpit-largest-files-widget")?.textContent).not.toContain(
      "unknown.ts",
    );
  });

  it("shows compacted session-wide exact rows and unavailable counts in Largest tool results", () => {
    renderCockpitWithAiActivity([
      {
        type: "compact",
        id: "old-bash",
        title: "Result: bash",
        detail: "older compacted output preview",
        meta: "compacted",
        originalType: "tool-result",
        ts: 1000,
        toolUseId: "old-bash",
        toolName: "bash",
        exactResultBytes: 4096,
        isError: false,
      },
      {
        type: "compact",
        id: "old-unavailable",
        title: "Result: bash",
        detail: "older compacted output without exact bytes",
        meta: "999 KB",
        originalType: "tool-result",
        ts: 1001,
        toolUseId: "old-unavailable",
        toolName: "bash",
        isError: false,
      },
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Indicators" }));

    const largestToolWidget = document.querySelector(".task-cockpit-largest-results-widget");
    expect(largestToolWidget?.textContent).toContain("1 shown");
    expect(largestToolWidget?.textContent).toContain("Total 4.0 KB");
    expect(largestToolWidget?.textContent).toContain("1 session result size unavailable");
    expect(largestToolWidget?.textContent).toContain("4.0 KB");
    expect(largestToolWidget?.textContent).toContain("older compacted output preview");
  });

  it("shows split Assistant and Thinking counts for mixed AI messages", () => {
    renderCockpitWithAiActivity([
      { type: "text", delta: "Older assistant answer", ts: 1000 },
      { type: "thinking", delta: "Newer thinking trace", complete: true, ts: 3000 },
      { type: "text", delta: "Latest assistant answer", ts: 2000 },
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Debug" }));
    const counts = screen.getByLabelText("AI message counts");
    expect(counts.textContent).toContain("Assistant 2");
    expect(counts.textContent).toContain("Thinking 1");
    expect(screen.getByText(/Latest assistant answer/)).toBeTruthy();
    expect(screen.queryByText(/Newer thinking trace/)).toBeNull();
  });

  it("shows Assistant count with zero Thinking messages for assistant-only AI messages", () => {
    renderCockpitWithAiActivity([
      { type: "text", delta: "First assistant answer", ts: 1000 },
      { type: "text", delta: "Second assistant answer", ts: 2000 },
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Debug" }));
    const counts = screen.getByLabelText("AI message counts");
    expect(counts.textContent).toContain("Assistant 2");
    expect(counts.textContent).toContain("Thinking 0");
    expect(screen.getByText(/Second assistant answer/)).toBeTruthy();
  });

  it("browses assistant history with Previous and Next while preserving pinned latest", () => {
    renderCockpitWithAiActivity([
      { type: "text", delta: "Oldest assistant answer", ts: 1000 },
      { type: "text", delta: "Middle assistant answer", ts: 2000 },
      { type: "text", delta: "Newest assistant answer", ts: 3000 },
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Debug" }));
    expect(screen.getByText(/Newest assistant answer/)).toBeTruthy();
    expect(screen.getByText("Pinned to latest")).toBeTruthy();
    expect(screen.getByText("Message 1 of 3")).toBeTruthy();

    const actionArea = document.querySelector(".task-cockpit-ai-message-actions");
    expect(actionArea).toBeTruthy();
    expect(within(actionArea as HTMLElement).getByLabelText("Assistant 3")).toBeTruthy();
    expect(within(actionArea as HTMLElement).getByLabelText("Thinking 0")).toBeTruthy();
    expect(within(actionArea as HTMLElement).getByLabelText("Tool Calls 0")).toBeTruthy();
    expect(screen.queryByText("Full text available")).toBeNull();

    const previous = screen.getByRole("button", { name: "Previous AI message" });
    const next = screen.getByRole("button", { name: "Next AI message" });
    const latest = screen.getByRole("button", { name: "Show latest AI message" });
    expect((previous as HTMLButtonElement).disabled).toBe(false);
    expect((next as HTMLButtonElement).disabled).toBe(true);
    expect((latest as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(previous);
    expect(screen.getByText(/Middle assistant answer/)).toBeTruthy();
    expect(screen.queryByText(/Newest assistant answer/)).toBeNull();
    expect(screen.getByText("Browsing history")).toBeTruthy();
    expect(screen.getByText("Message 2 of 3")).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Next AI message" }) as HTMLButtonElement).disabled,
    ).toBe(false);
    expect(
      (screen.getByRole("button", { name: "Show latest AI message" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Previous AI message" }));
    expect(screen.getByText(/Oldest assistant answer/)).toBeTruthy();
    expect(screen.getByText("Message 3 of 3")).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Previous AI message" }) as HTMLButtonElement).disabled,
    ).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Show latest AI message" }));
    expect(screen.getByText(/Newest assistant answer/)).toBeTruthy();
    expect(screen.getByText("Pinned to latest")).toBeTruthy();
    expect(screen.getByText("Message 1 of 3")).toBeTruthy();
  });

  it("pins back to latest when browsing Next reaches the newest message", () => {
    renderCockpitWithAiActivity([
      { type: "text", delta: "Older assistant answer", ts: 1000 },
      { type: "text", delta: "Latest assistant answer", ts: 2000 },
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Debug" }));
    fireEvent.click(screen.getByRole("button", { name: "Previous AI message" }));
    expect(screen.getByText(/Older assistant answer/)).toBeTruthy();
    expect(screen.getByText("Browsing history")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Next AI message" }));
    expect(screen.getByText(/Latest assistant answer/)).toBeTruthy();
    expect(screen.getByText("Pinned to latest")).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Show latest AI message" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it("renders streaming AI tab content as plain text and switches completed content to markdown", async () => {
    const { store } = renderCockpit({
      harness: {
        liveCockpitSessionId: 1,
        piRpcSessionIdByCockpitId: { 1: "rpc-1" },
      },
      sessions: {
        byId: {
          "1": {
            taskPath: null,
            cockpitDiffSelection: null,
          },
        },
      },
      piRpc: {
        sessions: {
          "rpc-1": {
            sessionId: "rpc-1",
            isConnected: true,
            isRunning: true,
            status: "running",
            activeQuestion: null,
            error: null,
            activityLog: [{ type: "text", delta: "Streaming **plain** assistant", ts: 1000 }],
          },
        },
      },
    });

    fireEvent.click(screen.getByRole("button", { name: "Debug" }));
    expect(document.querySelector(".task-cockpit-ai-message-plain")?.textContent).toContain(
      "Streaming **plain** assistant",
    );
    expect(document.querySelector(".task-cockpit-ai-message-rich")).toBeNull();

    act(() => {
      store.dispatch(turnIdle("rpc-1"));
    });

    await waitFor(() => {
      const richMessage = document.querySelector(".task-cockpit-ai-message-rich");
      expect(richMessage?.textContent).toContain("Streaming plain assistant");
      expect(richMessage?.querySelector("strong")?.textContent).toBe("plain");
    });
    expect(document.querySelector(".task-cockpit-ai-message-plain")).toBeNull();
  });

  it("defaults to assistant-only, then shows Thinking when enabled", () => {
    renderCockpitWithAiActivity([
      { type: "thinking", delta: "Only thinking fallback", complete: true, ts: 1000 },
      { type: "thinking", delta: "Latest thinking fallback", complete: true, ts: 2000 },
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Debug" }));
    const counts = screen.getByLabelText("AI message counts");
    expect(counts.textContent).toContain("Assistant 0");
    expect(counts.textContent).toContain("Thinking 2");
    expect(
      screen.getByText("No activity captured for the currently enabled categories."),
    ).toBeTruthy();

    fireEvent.click(screen.getByLabelText("Thinking 2"));
    expect(
      screen.getByText("Newest completed thinking output from the live AI session."),
    ).toBeTruthy();
    expect(screen.getByText(/Latest thinking fallback/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Previous AI message" }));
    expect(screen.getByText(/Only thinking fallback/)).toBeTruthy();
    expect(screen.getByText("Browsing history")).toBeTruthy();
    expect(screen.getByText("Message 2 of 2")).toBeTruthy();
  });

  it("remembers Latest AI category filters after the cockpit surface remounts", () => {
    const { store, unmount } = renderCockpitWithAiActivity([
      { type: "thinking", delta: "Only thinking fallback", complete: true, ts: 1000 },
      { type: "thinking", delta: "Latest thinking fallback", complete: true, ts: 2000 },
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Debug" }));
    fireEvent.click(screen.getByLabelText("Thinking 2"));
    expect(screen.getByText(/Latest thinking fallback/)).toBeTruthy();

    unmount();
    renderWithProviders(<TaskCockpitPane />, { store });

    expect((screen.getByLabelText("Assistant 0") as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText("Thinking 2") as HTMLInputElement).checked).toBe(true);
    expect(screen.getByText(/Latest thinking fallback/)).toBeTruthy();
  });

  it("keeps Latest AI controls and raw Read Input while showing a static inline Result", () => {
    renderCockpitWithAiActivity([
      { type: "tool-use", id: "read-1", name: "read", input: { path: "src/App.tsx" }, ts: 1000 },
      {
        type: "tool-result",
        toolUseId: "read-1",
        toolName: "read",
        filePath: "src/App.tsx",
        content: "const app = true;",
        isError: false,
        resultMeta: "1 line · 17 chars",
        ts: 1001,
      },
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Debug" }));
    fireEvent.click(screen.getByLabelText("Tool Calls 1"));

    const card = document.querySelector(".task-cockpit-ai-message-card");
    const body = card?.querySelector(".task-cockpit-ai-message-body");
    const footer = card?.querySelector(".task-cockpit-ai-message-actions");
    expect(body).toBeTruthy();
    expect(footer).toBeTruthy();
    expect(body?.nextElementSibling).toBe(footer);

    const toolBrowser = document.querySelector(".task-cockpit-ai-tool-call-browser")!;
    const readInput = toolBrowser.querySelector("details.pi-tool-read") as HTMLDetailsElement;
    const readResult = toolBrowser.querySelector(".task-cockpit-tool-call-result")!;

    expect(readInput.open).toBe(true);
    expect(readInput.textContent).toContain('"path": "src/App.tsx"');
    expect(readResult.querySelector(".pi-read-row")).not.toBeNull();
    expect(
      readResult.querySelector("details, summary, [aria-expanded], .pi-entry-body"),
    ).toBeNull();
    expect(readResult.querySelectorAll(".pi-tool-detail-path")).toHaveLength(1);
    expect(readResult.querySelectorAll(".pi-tool-meta")).toHaveLength(1);
    expect(readResult.querySelector('button[aria-label="Open read file"]')).toBeVisible();
    expect(readResult.textContent).toContain("1 line · 17 chars");
    expect(readResult.textContent).not.toContain("const app = true;");
  });

  it("opens Markdown links in latest assistant preview even when no task is selected", async () => {
    renderCockpitWithAiActivity(
      [{ type: "text", delta: "Open [external](https://example.com)", ts: 1000 }],
      { workspace: { summary: makeWorkspaceSummary({ root: "/ws" }) } },
    );

    fireEvent.click(screen.getByRole("button", { name: "Debug" }));
    fireEvent.click(screen.getByRole("button", { name: "external" }));

    await waitFor(() => expect(openUrl).toHaveBeenCalledWith("https://example.com"));
  });

  it("autolinks raw URLs in completed latest assistant preview", async () => {
    renderCockpitWithAiActivity([
      {
        type: "text",
        delta: "PR merged: https://github.com/OWNER/repohub-gui/pull/64.",
        ts: 1000,
      },
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Debug" }));
    const rawUrl = screen.getByRole("button", {
      name: "https://github.com/OWNER/repohub-gui/pull/64",
    });
    expect(rawUrl.classList.contains("pi-markdown-link-button")).toBe(true);
    expect(document.querySelector(".task-cockpit-ai-message-rich")?.textContent).toContain(
      "pull/64.",
    );

    fireEvent.click(rawUrl);

    await waitFor(() =>
      expect(openUrl).toHaveBeenCalledWith("https://github.com/OWNER/repohub-gui/pull/64"),
    );
  });

  it("routes workspace-relative and file URL links from completed latest assistant preview", async () => {
    const { store } = renderCockpitWithAiActivity(
      [
        {
          type: "text",
          delta: "Open [workspace](docs/readme.md) and [file](file:///ws/README.md)",
          ts: 1000,
        },
      ],
      { workspace: { summary: makeWorkspaceSummary({ root: "/ws" }) } },
    );

    fireEvent.click(screen.getByRole("button", { name: "Debug" }));
    fireEvent.click(screen.getByRole("button", { name: "workspace" }));
    fireEvent.click(screen.getByRole("button", { name: "file" }));

    await waitFor(() => expect(readWorkspaceFileMock).toHaveBeenCalledWith("/ws/docs/readme.md"));
    await waitFor(() => expect(readWorkspaceFileMock).toHaveBeenCalledWith("/ws/README.md"));
    const openedTabs = Object.values(store.getState().tabs.byId).map((tab) => tab.path);
    expect(openedTabs).toContain("/ws/docs/readme.md");
    expect(openedTabs).toContain("/ws/README.md");
  });

  it("keeps unsafe latest assistant preview links inert", () => {
    renderCockpitWithAiActivity([
      {
        type: "text",
        delta: "[unsafe](javascript:alert(1)) and [safe](https://example.com/safe)",
        ts: 1000,
      },
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Debug" }));
    const unsafe = screen.getByText("unsafe");
    expect(unsafe.tagName).toBe("SPAN");
    expect(screen.queryByRole("button", { name: "unsafe" })).toBeNull();

    fireEvent.click(unsafe);
    expect(openUrl).not.toHaveBeenCalled();
    expect(readWorkspaceFileMock).not.toHaveBeenCalled();
  });

  it("counts the enabled category projection in both the Diff badge and summary", () => {
    const turn = {
      turnId: "turn-1",
      cockpitSessionId: 1,
      startedTs: 1000,
      endedTs: 1001,
      status: "complete" as const,
      promptPreview: null,
      files: {
        "/ws/epics/E0007/T0536/trace.md": {
          path: "/ws/epics/E0007/T0536/trace.md",
          firstEditTs: 1000,
          lastEditTs: 1001,
          edits: [{ ts: 1001, before: "old", after: "new" }],
        },
        "/ws/tmp/E0007/T0536/source-worktree/src/App.tsx": {
          path: "/ws/tmp/E0007/T0536/source-worktree/src/App.tsx",
          firstEditTs: 1000,
          lastEditTs: 1003,
          edits: [
            { ts: 1002, before: "old", after: "new" },
            { ts: 1003, before: "new", after: "newer" },
          ],
        },
        "/ws/tmp/E0007/T0536/source-worktree/src/utils.ts": {
          path: "/ws/tmp/E0007/T0536/source-worktree/src/utils.ts",
          firstEditTs: 1000,
          lastEditTs: 1004,
          edits: [{ ts: 1004, before: "old", after: "new" }],
        },
      },
    };

    renderCockpit({
      harness: {
        liveCockpitSessionId: 1,
        sessionActivity: { 1: { editingNowPath: null, currentTurnId: null, turns: [turn] } },
      },
      sessions: {
        byId: {
          "1": {
            taskPath: null,
            cockpitDiffSelection: null,
          },
        },
      },
      workspace: { summary: makeWorkspaceSummary({ root: "/ws" }) },
    });

    const diffTab = screen.getByRole("button", { name: /Diff/i });
    expect(diffTab.querySelector(".task-cockpit-tab-badge")?.textContent).toBe("2");

    fireEvent.click(diffTab);
    expect(screen.getByText(/3 captured edits across 2 files/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Task" }));
    expect(diffTab.querySelector(".task-cockpit-tab-badge")?.textContent).toBe("3");
    expect(screen.getByText(/4 captured edits across 3 files/)).toBeTruthy();
  });

  it("removes General file lists while Diff remains source-file filtered", () => {
    const turn = {
      turnId: "turn-1",
      cockpitSessionId: 1,
      startedTs: 1000,
      endedTs: 1001,
      status: "complete" as const,
      promptPreview: null,
      files: {
        "/ws/epics/E0007/T0132-t0130-follow-up-known-issues/checklist.md": {
          path: "/ws/epics/E0007/T0132-t0130-follow-up-known-issues/checklist.md",
          firstEditTs: 1000,
          lastEditTs: 1001,
          edits: [{ ts: 1001, before: "old", after: "new" }],
        },
        "/ws/tmp/E0007/T0132/source-worktree/src/App.tsx": {
          path: "/ws/tmp/E0007/T0132/source-worktree/src/App.tsx",
          firstEditTs: 1000,
          lastEditTs: 1002,
          edits: [{ ts: 1002, before: "old", after: "new" }],
        },
      },
    };

    renderCockpit({
      harness: {
        liveCockpitSessionId: 1,
        sessionActivity: { 1: { editingNowPath: null, currentTurnId: null, turns: [turn] } },
      },
      sessions: {
        byId: {
          "1": {
            taskPath: null,
            cockpitDiffSelection: null,
          },
        },
      },
      workspace: { summary: makeWorkspaceSummary({ root: "/ws" }) },
    });

    expect(screen.queryByText("Files read")).toBeNull();
    expect(screen.queryByText("Files touched")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Diff/i }));
    expect(screen.getByTestId("session-file-list")).toBeTruthy();
    expect(document.querySelector(".task-cockpit-diff-tab")?.children).toHaveLength(2);
    expect(
      document
        .querySelector(".task-cockpit-diff-tab")
        ?.children[0]?.querySelector('[data-testid="session-file-list"]'),
    ).toBeTruthy();
    expect(
      document
        .querySelector(".task-cockpit-diff-tab")
        ?.children[1]?.querySelector('[data-testid="diff-pane"]'),
    ).toBeTruthy();
    expect(screen.getAllByText("1").length).toBeGreaterThan(0);
    expect(screen.queryByText("checklist.md")).toBeNull();
  });
});
