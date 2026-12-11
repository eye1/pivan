import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { listTaskScreenshots, readTaskScreenshot } from "../services/workspace";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { TaskCockpitPane } from "../features/cockpit/ui/TaskCockpitPane";
import { piRpcSessionRegistered, userLiveSessionChanged } from "../store/slices/harnessSlice";
import { taskRemembered } from "../store/slices/sessionsSlice";
import { TaskCockpitGitStateTab } from "../features/cockpit/ui/TaskCockpitGitStateTab";
import type { TaskGitStateView } from "../features/git/domain/taskGitState";
import { renderWithProviders } from "./test-utils";
import { cockpitTabLabels } from "./factories/cockpitTabLabels";
import {
  createTestStore,
  makeCiMonitorRecord,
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
  sessionActivityIdentityChanged,
  responsePhaseChanged,
  textReceived,
  activityLoaded,
  type PiRpcActivityEntry,
  type PiRpcSessionState,
} from "../features/session-interaction/state/piRpcSlice";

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
  observeChangeSize: () => new Promise(() => {}),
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

vi.mock("../features/session-launch/hooks/usePiSessionShell", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../features/session-launch/hooks/usePiSessionShell")>()),
  usePiSessionShell: () => shell.value,
}));

vi.mock("../surfaces/PiSessionPanel", () => ({
  PiSessionHarnessDock: vi.fn(() => <div data-testid="pi-session-harness-dock" />),
}));

function renderCockpit(overrides: Record<string, unknown> = {}) {
  const defaults = createTestStore().getState();
  const preloadedState: Parameters<typeof createTestStore>[0] = {
    harness: {
      ...defaults.harness,
      sessionStatuses: {},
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

describe("Cockpit Create request", () => {
  const request = { name: "Create request" };

  it("shows only the live creator's literal intake and replaces it with the task brief on assignment", () => {
    const task = makeTaskSummary({ goalText: "The assigned task goal." });
    const { store } = renderCockpit({
      workspace: { summary: makePivanWorkspaceWithTasks([task]) },
    });
    const idea = "Improve the **summary**.\nKeep <strong>this</strong> literal.";
    act(() => {
      store.dispatch(sessionConnecting("creator-first"));
      store.dispatch(sessionConnecting("creator-second"));
      store.dispatch(
        piRpcSessionRegistered({
          cockpitSessionId: 1,
          rpcSessionId: "creator-first",
          launchIdentity: {
            role: "creator",
            createIntake: { taskTypeLabel: "Custom template", idea, activityIdentityGeneration: 1 },
          },
        }),
      );
      store.dispatch(
        piRpcSessionRegistered({
          cockpitSessionId: 2,
          rpcSessionId: "creator-second",
          launchIdentity: {
            role: "creator",
            createIntake: {
              taskTypeLabel: "Friction scan",
              idea: "",
              activityIdentityGeneration: 1,
            },
          },
        }),
      );
    });
    expect(screen.queryByRole("button", request)).toBeNull();
    act(() => {
      store.dispatch(userLiveSessionChanged(1));
    });
    expect(screen.getByText("No live task")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", request));
    const first = screen.getByRole("dialog", request);
    expect(first.textContent).toBe(`Type: Custom template\n\n${idea}`);
    expect(first.querySelector("strong")).toBeNull();

    act(() => {
      store.dispatch(userLiveSessionChanged(2));
    });
    expect(screen.queryByRole("dialog", request)).toBeNull();
    const trigger = screen.getByRole("button", request);
    fireEvent.click(trigger);
    expect(screen.getByRole("dialog", request).textContent).toBe(
      "Type: Friction scan\n\nNo rough idea was given.",
    );
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog", request)).toBeNull();
    expect(document.activeElement).toBe(trigger);
    fireEvent.click(trigger);
    fireEvent.pointerDown(screen.getByText("No live task"));
    expect(screen.queryByRole("dialog", request)).toBeNull();
    act(() => {
      store.dispatch(sessionActivityIdentityChanged("creator-second"));
    });
    expect(screen.queryByRole("button", request)).toBeNull();

    act(() => {
      store.dispatch(userLiveSessionChanged(1));
    });
    fireEvent.click(screen.getByRole("button", request));
    expect(screen.getByRole("dialog", request).textContent).toContain(idea);
    act(() => {
      store.dispatch(taskRemembered({ sessionId: 1, taskPath: task.path }));
    });
    expect(screen.queryByRole("button", request)).toBeNull();
    expect(screen.queryByRole("dialog", request)).toBeNull();
    expect(screen.getByRole("button", { name: "Task brief" })).toBeTruthy();
  });

  it.each(["other", "epic", "task", "creator"] as const)(
    "does not infer intake for a %s session from a Create-like label",
    (role) => {
      const { store } = renderCockpit();
      act(() => {
        store.dispatch(
          piRpcSessionRegistered({
            cockpitSessionId: 1,
            rpcSessionId: "resumed-or-other",
            label: "Create task · general task",
            launchIdentity: { role },
          }),
        );
        store.dispatch(userLiveSessionChanged(1));
      });
      expect(screen.getByText("No live task")).toBeTruthy();
      expect(screen.queryByRole("button", request)).toBeNull();
    },
  );
});

it("projects confirmed tool-union timing without the removed live-status row", async () => {
  const { toolUseStarted, toolUseEnded, turnRunning, sessionConnected, userInputSent } =
    await import("../features/session-interaction/state/piRpcSlice");
  vi.useFakeTimers();
  vi.setSystemTime(1000);
  const focus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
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
    ).toHaveLength(7);
    expect(within(statistics).queryByLabelText("Activity timing")).toBeNull();
    expect(statistics.textContent).not.toContain("Tool execute");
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
    focus.mockRestore();
    vi.useRealTimers();
  }
});

function renderCockpitWithAiActivity(
  activityLog: PiRpcActivityEntry[],
  overrides: Record<string, unknown> = {},
  session: Partial<PiRpcSessionState> = {},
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
          ...session,
        },
      },
    },
    ...overrides,
  });
}

it("keeps connected Cockpit inline diff activity stable after mount and unrelated traffic", async () => {
  const { toolUseEnded } = await import("../features/session-interaction/state/piRpcSlice");
  const { store } = renderCockpitWithAiActivity([]);
  fireEvent.click(screen.getByRole("button", { name: "Debug" }));
  expect(screen.getByLabelText("Write/Edit 0")).toBeDefined();
  act(() =>
    store.dispatch(
      toolUseEnded({
        sessionId: "rpc-1",
        toolUseId: "guard-edit",
        content: "edit complete",
        isError: false,
        toolName: "edit",
        filePath: "/ws/src/guard-inline.ts",
        diffPayload: { before: "const beforeGuard = true;", after: "const afterGuard = true;" },
      }),
    ),
  );
  fireEvent.click(screen.getByLabelText("Write/Edit 1"));
  const resultText = () => screen.getByTestId("task-cockpit-tool-call-result-scroll").textContent;
  expect(document.querySelector('[data-tool-name="edit"]')).not.toBeNull();
  expect(resultText()).toContain("/ws/src/guard-inline.ts");
  expect(resultText()).toContain("beforeGuard");
  expect(resultText()).toContain("afterGuard");
  const rawLog = store.getState().piRpc.sessions["rpc-1"].activityLog;

  const before = store.getState();
  act(() => store.dispatch(sessionConnecting("unrelated")));
  expect(store.getState()).not.toBe(before);
  expect(store.getState().piRpc.sessions["rpc-1"].activityLog).toBe(rawLog);
  expect(resultText()).toContain("/ws/src/guard-inline.ts");
  expect(resultText()).toContain("beforeGuard");
  expect(resultText()).toContain("afterGuard");
});

function renderCockpitArtifacts({ techSpec, panel }: { techSpec: string | null; panel?: string }) {
  const task = makeTaskSummary();
  renderCockpit({
    workspace: { summary: makePivanWorkspaceWithTasks([task]) },
    harness: { liveCockpitSessionId: 1 },
    sessions: {
      byId: {
        1: {
          taskPath: task.path,
          cockpitChecklistPath: `${task.path}/checklist.md`,
          cockpitChecklistContent: "# Test Checklist",
          cockpitTracePath: `${task.path}/trace.md`,
          cockpitTraceContent: "# Test Trace",
          cockpitPlanPath: `${task.path}/plan.md`,
          cockpitPlanContent: "# Test Plan",
          cockpitTechSpecPath: `${task.path}/tech-spec.md`,
          cockpitTechSpecContent: techSpec,
          cockpitFrictionPath: `${task.path}/friction.md`,
          cockpitFrictionContent:
            "# Friction\n\n### 2026-09-06 08:10 — Slow docs\n- Finding: slow docs",
        },
      },
    },
    uiPrefs: panel ? { activeCockpitRailPanel: panel } : undefined,
  });
  return task;
}

type ToolResult = Extract<PiRpcActivityEntry, { type: "tool-result" }>;

function readResult(
  toolUseId: string,
  filePath: string,
  ts: number,
  overrides: Partial<ToolResult> = {},
): ToolResult {
  return {
    type: "tool-result",
    toolUseId,
    filePath,
    ts,
    toolName: "read",
    content: "",
    isError: false,
    ...overrides,
  };
}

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
    const cockpit = document.querySelector(".task-cockpit-pane");
    expect(cockpit).toBeDefined();
    expect(cockpitTabLabels()).toEqual(["Session", "Indicators", "Debug"]);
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
      renderCockpit({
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

  it("renders assigned task tabs before the catalog arrives", () => {
    renderCockpit({
      harness: { liveCockpitSessionId: 1 },
      sessions: { byId: { 1: { taskPath: "/ws/epics/E0005-pivan/T1631-test" } } },
    });
    expect(cockpitTabLabels()).toEqual([
      "Session",
      "Indicators",
      "Plan",
      "Checklist",
      "Debug",
      "Details",
      "Trace",
    ]);
    expect(screen.getByTestId("pi-session-harness-dock")).toBeVisible();
    for (const [name, icon] of [
      ["Session", "🤖"],
      ["Indicators", "📊"],
      ["Debug", "🔍"],
    ]) {
      const button = screen.getByRole("button", { name });
      expect(button).toHaveTextContent(icon);
      expect(button).toHaveAttribute("aria-pressed", String(name === "Session"));
    }
  });

  it("renders Smoke with a decorative camera and selects the existing smoke tab ID", async () => {
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
    vi.mocked(listTaskScreenshots).mockResolvedValue([
      { name: "a.png", version: "1", size: 10, modifiedMs: 1 },
    ]);
    const { store } = renderCockpit({
      workspace: { summary: makePivanWorkspaceWithTasks([makeTaskSummary()]) },
      harness: { liveCockpitSessionId: 1 },
      sessions: { byId: { 1: { taskPath: "/ws/epics/E0005-pivan/T1631-test" } } },
    });
    const smokeTab = await screen.findByRole("button", { name: /^Smoke/ });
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
      await waitFor(() =>
        expect(Object.values(store.getState().git.comparisonContexts)[0].selected?.root).toBe(
          repos[0].repoRoot,
        ),
      );
      expect(screen.queryByText(/Pick a changed file/i)).toBeNull();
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
      fireEvent.click(screen.getByRole("button", { name: /^Plan/i }));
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
    const active = await waitFor(() => {
      const row = document.querySelector(".diff-file-row.active");
      expect(row).not.toBeNull();
      return row!;
    });
    expect(active.getAttribute("aria-label")).toMatch(/^src\/App\.tsx · /);
    expect(screen.queryByText(/Outside\.ts/)).toBeNull();
  });
});

describe("TaskCockpitPane — with data", () => {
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

  it("opens Details for the live task and routes its Checklist through Cockpit", async () => {
    const task = makeTaskSummary({ goalText: "The live task's brief.", kanban: kanbanMetadata() });
    const sidebar = makeTaskSummary({
      id: "T0999",
      slug: "different",
      path: "/ws/T0999",
      goalText: "Wrong brief",
    });
    renderCockpit({
      workspace: { summary: makePivanWorkspaceWithTasks([task, sidebar]) },
      harness: { liveCockpitSessionId: 1, piRpcSessionIds: [1] },
      sessions: {
        byId: { 1: { taskPath: task.path, cockpitChecklistPath: `${task.path}/checklist.md` } },
      },
      selection: { taskPath: sidebar.path, browsedPath: sidebar.path },
      ciMonitor: {
        recordsByTaskPath: {
          [task.path]: makeCiMonitorRecord({
            taskPath: task.path,
            state: "passed",
            summary: "11 checks passed",
          }),
        },
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "Details" }));
    const detail = within(screen.getByLabelText("Cockpit task detail"));
    expect(detail.getByLabelText("Cockpit task detail content")).toHaveClass(
      "kanban-detail-content-cockpit",
    );
    expect(detail.getByText(task.goalText!)).toBeVisible();
    expect(detail.getByRole("group", { name: "CI monitor" })).toHaveTextContent("11 checks passed");
    expect(detail.queryByText(sidebar.goalText!)).toBeNull();
    expect(screen.getByText(`${task.id} — ${task.slug}`)).toBeVisible();
    expect(
      screen.queryByText(`${sidebar.id} — ${sidebar.slug}`, { selector: ":not(option)" }),
    ).toBeNull();
    expect(detail.queryByRole("button", { name: "Open cockpit" })).toBeNull();
    const branches = within(detail.getByLabelText("Repository branch context"));
    expect(await branches.findByText("Task worktree unavailable")).toBeVisible();
    fireEvent.click(detail.getByRole("button", { name: "Checklist" }));
    await waitFor(() =>
      expect(readWorkspaceFileMock).toHaveBeenCalledWith(`${task.path}/checklist.md`),
    );
  });

  it.each([
    ["Plan", "plan", "# Test Plan"],
    ["Tech Spec", "tech-spec", "# Tech Spec\n\n[Plan](plan.md)"],
    [
      "Friction",
      "friction",
      "# Friction\n\n### 2026-09-06 08:10 — Slow docs\n- Finding: slow docs",
    ],
  ] as const)("opens %s inline from the assigned task", (label, artifact, content) => {
    const task = renderCockpitArtifacts({ techSpec: artifact === "tech-spec" ? content : null });
    const button = screen.getByRole("button", { name: new RegExp(label, "i") });
    fireEvent.click(button);
    expect(screen.getByText(`${task.id} — ${task.slug}`)).toBeVisible();
    if (artifact === "friction") {
      expect(button).toHaveTextContent("1");
      expect(document.querySelector(".tab-friction")).not.toBeNull();
    } else {
      expect(screen.getByTestId("markdown-content")).toHaveTextContent(content.split("\n")[0]);
    }
    expect(
      screen.queryByRole("button", { name: /^(📁 Folder|Reveal|Open raw .*\.md)$/ }),
    ).toBeNull();
  });

  it("keeps Tech Spec unavailable without content even when it was selected", () => {
    renderCockpitArtifacts({ techSpec: null, panel: "tech-spec" });
    expect(screen.queryByRole("button", { name: /Tech Spec/i })).toBeNull();
    expect(screen.queryByText("Tech spec unavailable")).toBeNull();
  });

  it.each([false, true])(
    "keeps widget totals independent of display thresholds (with qualifying rows: %s)",
    (qualifying) => {
      const result = (toolUseId: string, durationMs: number, content: string): ToolResult => ({
        type: "tool-result",
        toolUseId,
        toolName: "bash",
        durationMs,
        content,
        isError: false,
        ts: durationMs,
      });
      renderCockpitWithAiActivity([
        result("short", 4999, "ok"),
        readResult("small", "/ws/small.txt", 1, { exactResultBytes: 10 }),
        ...(qualifying
          ? [
              result("slow", 5000, "x".repeat(4096)),
              readResult("large", "/ws/large.txt", 2, { exactResultBytes: 5120 }),
            ]
          : []),
      ]);
      fireEvent.click(screen.getByRole("button", { name: "Indicators" }));
      for (const [totals, widget, hint] of [
        [
          "Longest lasting tool call totals",
          ".task-cockpit-longest-tools-widget",
          "Tool calls completed, but none lasted 5s or longer.",
        ],
        [
          "Largest tool result totals",
          ".task-cockpit-largest-results-widget",
          "Tool results exist, but none are 2 KB or larger with exact result-size data.",
        ],
        [
          "Largest files read totals",
          ".task-cockpit-largest-files-widget",
          "File reads exist, but none are 5 KB or larger with exact size data.",
        ],
      ]) {
        expect(screen.getByLabelText(totals)).toHaveTextContent(
          qualifying ? "1 of 2 shown" : "0 of 1 shown",
        );
        const section = document.querySelector<HTMLElement>(widget)!;
        expect(
          section.querySelectorAll(".task-cockpit-tool-call, .cockpit-read-file-row"),
        ).toHaveLength(Number(qualifying));
        if (!qualifying) expect(section).toHaveTextContent(hint);
      }
      expect(screen.getByLabelText("Largest tool result totals")).toHaveTextContent(
        qualifying ? "Total 4.0 KB" : "Total 2 B",
      );
      expect(screen.getByLabelText("Largest files read totals")).toHaveTextContent(
        qualifying ? "Total 5.0 KB" : "Total 10 B",
      );
    },
  );

  it("pins a largest tool result in Debug from its Indicators row", () => {
    renderCockpitWithAiActivity([
      { type: "tool-use", id: "tool-bash", name: "bash", input: { command: "npm test" }, ts: 1 },
      {
        type: "tool-result",
        toolUseId: "tool-bash",
        toolName: "bash",
        content: "y".repeat(4096),
        isError: false,
        durationMs: 7500,
        ts: 8006,
      },
      {
        type: "tool-result",
        toolUseId: "tool-edit",
        toolName: "edit",
        filePath: "/ws/src/App.tsx",
        content: "x".repeat(3000),
        isError: false,
        durationMs: 5500,
        ts: 8007,
      },
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Indicators" }));
    const tools = document.querySelector<HTMLElement>(".task-cockpit-largest-results-widget")!;
    expect(tools).toHaveTextContent("npm test");
    expect(tools).toHaveTextContent("/ws/src/App.tsx");
    expect(document.querySelector(".task-cockpit-longest-tools-widget")).toHaveTextContent(
      "/ws/src/App.tsx",
    );
    expect(tools.querySelector("details, summary, pre")).toBeNull();
    expect(screen.queryByText("Result")).toBeNull();
    fireEvent.click(within(tools).getByRole("button", { name: /Inspect bash in AI Trace/ }));
    expect(document.querySelector("[data-ai-item-id]")).toHaveAttribute(
      "data-ai-item-id",
      "tool:tool-bash",
    );
    expect(screen.getByText("Result")).toBeVisible();
    expect(document.querySelector(".task-cockpit-ai-tool-call-browser")).toHaveTextContent(
      "npm test",
    );
  });

  it("projects connected Indicators from independent measurement, timing and cost facts", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(126_000);
    const { measurementFixture, callStatisticsFixture } =
      await import("./factories/piResponseMeasurement");
    const totals = { idle: 78_000, wait: 3_660_000, stream: 37_600, tool: 999 };
    const { store } = renderCockpitWithAiActivity(
      [
        { type: "status", status: "connected", ts: 1_000 },
        { type: "user-input", text: "hello", ts: 2_000 },
        { type: "status", status: "idle", ts: 126_000 },
      ],
      {},
      {
        currentModel: "openai/gpt-5.5",
        currentThinkingLevel: "high",
        contextPct: 42.4,
        turnCount: 5,
        sessionCost: 0.21,
        responseMeasurement: {
          measurement: measurementFixture({ callStatistics: callStatisticsFixture() }),
          receivedAt: 1000,
        },
        sessionTiming: {
          totals,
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
          endMs: 126_000,
          activityCount: 2,
        },
      },
    );
    const indicators = screen.getByRole("button", { name: "Indicators" });
    fireEvent.click(indicators);
    const row = () => screen.getByLabelText("Session call statistics");
    expect(screen.queryByLabelText("Live AI session status")).toBeNull();
    expect(row()).not.toHaveTextContent(/openai\/gpt-5.5|Think:|42%|⟳5|Elapsed/);
    for (const [field, value] of [
      ["Cost", "$0.21"],
      ["Total", "2m 05s"],
      ["Avg first", "1.3s"],
      ["Operator wait", "1m 18s"],
      ["Model wait", "1h 01m"],
      ["Model stream", "37s"],
    ]) {
      expect(within(row()).getByText(field).nextElementSibling).toHaveTextContent(value);
    }
    act(() => {
      store.dispatch(turnRunning("rpc-1"));
      store.dispatch(responsePhaseChanged({ sessionId: "rpc-1", phase: "started" }));
    });
    expect(row()).not.toHaveTextContent("Waiting for model…");
    expect(row().querySelector(".pi-status-dot")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Session$/i }));
    fireEvent.click(indicators);
    expect(row()).toHaveTextContent("Cost$0.21");
    act(() => store.dispatch(textReceived({ sessionId: "rpc-1", delta: "stream" })));
    expect(row()).toHaveTextContent("Model stream");
    act(() => store.dispatch(turnIdle("rpc-1")));
    expect(within(row()).getByText("Operator wait").nextElementSibling).toHaveTextContent("1m 18s");
    expect(store.getState().piRpc.sessions["rpc-1"].sessionTiming?.totals).toMatchObject(totals);
  });

  it("keeps zero cost distinct from unknown timing and context in Indicators", () => {
    renderCockpitWithAiActivity(
      [{ type: "status", status: "connected", ts: 1000 }],
      {},
      {
        status: "connected",
        contextPct: Number.NaN,
        turnCount: 0,
        sessionCost: 0,
      },
    );
    fireEvent.click(screen.getByRole("button", { name: "Indicators" }));
    const row = screen.getByLabelText("Session call statistics");
    expect(row).toHaveTextContent("Cost$0.00");
    expect(row).not.toHaveTextContent(/Connected|0%|Think:|Elapsed|N\/A/);
    const timing = within(within(row).getByLabelText("Timing breakdown"));
    for (const name of ["Total", "Model wait"])
      expect(timing.getByText(name).nextElementSibling).toHaveTextContent("—");
    expect(row.querySelector(".cockpit-context-composition")).toHaveTextContent("Unavailable");
    expect(row.querySelector(".cockpit-context-basis")).toBeNull();
    expect(row).toHaveTextContent("Unknown");
    expect(within(row).queryByLabelText("Activity timing")).toBeNull();
  });

  it("groups Indicators widgets in the recorded order", () => {
    renderCockpitWithAiActivity([
      readResult("unknown", "/ws/src/unknown.ts", 1, { content: "not measured" }),
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Indicators" }));
    expect(screen.getByLabelText("Largest files read totals")).toHaveTextContent(
      "1 read size unavailable",
    );
    expect(
      screen.getByText("File reads exist, but none have exact size data available."),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: "Open unknown.ts" })).toBeNull();
    for (const [column, labels] of [
      ["tools", ["Longest lasting tool calls", "Largest tool results", "Failed tool calls"]],
      ["reads", ["Largest files read", "Context files read"]],
    ] as const) {
      const region = within(
        document.querySelector<HTMLElement>(`.task-cockpit-general-${column}-column`)!,
      );
      expect(region.getAllByRole("heading", { level: 3 }).map((node) => node.textContent)).toEqual(
        labels,
      );
    }
  });

  it.each([
    { file: "/ws/src/App.tsx", label: "App.tsx", kind: "source", bytes: 5120 },
    {
      file: "/ws/.agents/commands/rh-task-state.md",
      label: "rh-task-state",
      kind: "command",
      bytes: 20,
    },
    {
      file: "/ws/epics/E0013-work/T0090-task/kanban.json",
      label: "kanban.json",
      kind: "pivan file",
      bytes: 2,
    },
  ])(
    "opens an Indicators $kind read through the project file path",
    async ({ file, label, kind, bytes }) => {
      const { store } = renderCockpitWithAiActivity(
        [readResult("open-read", file, 1, { exactResultBytes: bytes })],
        { workspace: { summary: makeWorkspaceSummary() } },
      );
      fireEvent.click(screen.getByRole("button", { name: "Indicators" }));
      const source = document.querySelector<HTMLElement>(".task-cockpit-largest-files-widget")!;
      const widget =
        kind === "source"
          ? source
          : document.querySelector<HTMLElement>(".task-cockpit-skills-widget")!;
      const open = within(widget).getByRole("button", { name: `Open ${label}` });
      if (kind !== "source") {
        expect(within(widget).getByText(kind)).toBeVisible();
        expect(source).not.toHaveTextContent(label);
      }
      const metadata = open
        .closest(".cockpit-read-file-row")!
        .querySelector<HTMLElement>(".cockpit-read-file-meta")!;
      expect(within(metadata).queryByRole("button")).toBeNull();
      fireEvent.click(metadata);
      expect(readWorkspaceFileMock).not.toHaveBeenCalled();
      fireEvent.click(open);
      await waitFor(() => expect(readWorkspaceFileMock).toHaveBeenCalledWith(file));
      expect(Object.values(store.getState().tabs.byId)).toContainEqual(
        expect.objectContaining({ path: file, kind: "project-file" }),
      );
    },
  );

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

  it("routes activity to separate file, context, failure and Debug projections", () => {
    const contextFiles = [
      ["/ws/.agents/skills/rh-gh-git/SKILL.md", "skill"],
      ["/ws/.agents/commands/rh-task-state.md", "command"],
      ["/ws/AGENTS.md", "agents"],
    ];
    const { store } = renderCockpitWithAiActivity([
      { type: "text", delta: "Here is the **latest** assistant answer", ts: 1 },
      ...contextFiles.map(([filePath, body], i) =>
        readResult(`context-${i}`, filePath, 2 + i, { content: body }),
      ),
      readResult("plan", "/ws/epics/E0007/T0001-test/plan.md", 6, { exactResultBytes: 6144 }),
      readResult("trace", "/ws/epics/E0007/T0001-test/trace.md", 7, { resultMeta: "9 lines" }),
      { type: "tool-use", id: "bash-fail", name: "bash", input: { command: "npm test" }, ts: 8 },
      {
        type: "tool-result",
        toolUseId: "bash-fail",
        toolName: "bash",
        content: "failed with exit code 1",
        isError: true,
        ts: 9,
      },
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Indicators" }));
    const files = document.querySelector<HTMLElement>(".task-cockpit-largest-files-widget")!;
    const context = document.querySelector<HTMLElement>(".task-cockpit-skills-widget")!;
    const failures = document.querySelector<HTMLElement>(".task-cockpit-failed-tool-list")!;
    expect(within(files).getByText("plan.md")).toBeVisible();
    expect(screen.getByLabelText("Largest files read totals")).toHaveTextContent(
      /1 shown.*Total 6.0 KB.*1 read size unavailable/,
    );
    for (const label of ["rh-gh-git", "rh-task-state", "AGENTS.md"]) {
      expect(within(context).getByText(label)).toBeVisible();
      expect(within(files).queryByText(label)).toBeNull();
    }
    expect(screen.getByLabelText("Context files read totals")).toHaveTextContent("Total 18 B");
    expect(failures).toHaveTextContent("failed with exit code 1");
    expect(
      within(failures).getByRole("button", { name: /Inspect failed bash in AI Trace/ }),
    ).toHaveTextContent("npm test");
    expect(failures.querySelector("details, summary, pre")).toBeNull();
    expect(screen.queryByRole("heading", { name: "AI Trace" })).toBeNull();
    expect(screen.queryByText(/Here is the/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Debug" }));
    expect(store.getState().uiPrefs.activeCockpitRailPanel).toBe("ai");
    expect(screen.getByRole("heading", { name: "AI Trace" })).toBeVisible();
    expect(document.querySelector(".task-cockpit-ai-message-rich strong")).toHaveTextContent(
      "latest",
    );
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

  it("wires aggregate reads to ranked rows with count before exact size", () => {
    const app = "/ws/src/App.tsx";
    const readSize = { lines: 20, chars: 3000, bytes: 3000, label: "20 lines" };
    renderCockpitWithAiActivity([
      readResult("app-first", app, 1, { readSize }),
      readResult("other", "/ws/src/Other.tsx", 2, { exactResultBytes: 5120 }),
      readResult("app-partial", app, 3, { readSize }),
      readResult("app-retained", app, 4, {
        content: "retained exact payload",
        exactResultBytes: 3000,
      }),
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Indicators" }));
    expect(screen.getByLabelText("Largest files read totals")).toHaveTextContent(
      /2 shown.*Total 14 KB/,
    );
    const rows = [
      ...document.querySelectorAll(".task-cockpit-largest-files-widget .cockpit-read-file-row"),
    ];
    expect(rows.map((row) => row.querySelector(".cockpit-read-file-name")?.textContent)).toEqual([
      "App.tsx",
      "Other.tsx",
    ]);
    expect(
      rows.map((row) =>
        row.querySelector(".cockpit-read-file-meta")?.textContent?.replace(/\s+/g, " "),
      ),
    ).toEqual(["3 reads · 8.8 KB", "1 read · 5.0 KB"]);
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
    expect(screen.queryByLabelText("AI message counts")).toBeNull();
    expect(screen.getByLabelText("Assistant 2")).toBeTruthy();
    expect(screen.getByLabelText("Thinking 1")).toBeTruthy();
    expect(screen.getByText(/Latest assistant answer/)).toBeTruthy();
    expect(screen.queryByText(/Newer thinking trace/)).toBeNull();
  });

  it("shows Assistant count with zero Thinking messages for assistant-only AI messages", () => {
    renderCockpitWithAiActivity([
      { type: "text", delta: "First assistant answer", ts: 1000 },
      { type: "text", delta: "Second assistant answer", ts: 2000 },
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Debug" }));
    expect(screen.getByLabelText("Assistant 2")).toBeTruthy();
    expect(screen.getByLabelText("Thinking 0")).toBeTruthy();
    expect(screen.getByText(/Second assistant answer/)).toBeTruthy();
  });

  it.each(["Next AI message", "Show latest AI message"])(
    "returns from unpinned Assistant history via %s",
    (returnBy) => {
      const labels = ["First answer", "Middle answer", "Latest answer"];
      renderCockpitWithAiActivity(labels.map((delta, ts) => ({ type: "text", delta, ts: ts + 1 })));
      fireEvent.click(screen.getByRole("button", { name: "Debug" }));
      const control = (name: string) => screen.getByRole("button", { name });
      const previous = control("Previous AI message");
      const next = control("Next AI message");
      const latest = control("Show latest AI message");
      expect(next).toBeDisabled();
      expect(latest).toBeDisabled();
      expect(previous).toBeEnabled();
      for (const [step, text] of [labels[1], labels[0]].entries()) {
        fireEvent.click(previous);
        expect(screen.getByText(text)).toBeVisible();
        expect(screen.queryByText(labels[2])).toBeNull();
        expect(screen.getByText(`Message ${step + 2} of 3`)).toBeVisible();
        expect(screen.getByText("Browsing history")).toBeVisible();
        expect(next).toBeEnabled();
        expect(latest).toBeEnabled();
      }
      expect(previous).toBeDisabled();
      if (returnBy === "Next AI message") fireEvent.click(next);
      fireEvent.click(control(returnBy));
      expect(screen.getByText(labels[2])).toBeVisible();
      expect(screen.getByText("Pinned to latest")).toBeVisible();
      expect(screen.getByText("Message 1 of 3")).toBeVisible();
      expect(latest).toBeDisabled();
    },
  );

  it("upgrades streaming text to Markdown only on completion", async () => {
    const { store } = renderCockpitWithAiActivity(
      [{ type: "text", delta: "Streaming **plain** assistant", ts: 1 }],
      {},
      { isRunning: true, status: "running" },
    );
    fireEvent.click(screen.getByRole("button", { name: "Debug" }));
    const plain = ".task-cockpit-ai-message-plain";
    const rich = ".task-cockpit-ai-message-rich";
    expect(document.querySelector(plain)).toHaveTextContent("Streaming **plain** assistant");
    expect(document.querySelector(rich)).toBeNull();
    act(() => store.dispatch(turnIdle("rpc-1")));
    await waitFor(() =>
      expect(document.querySelector(`${rich} strong`)).toHaveTextContent("plain"),
    );
    expect(document.querySelector(rich)).toHaveTextContent("Streaming plain assistant");
    expect(document.querySelector(plain)).toBeNull();
  });

  it("defaults to assistant-only, then shows Thinking when enabled", () => {
    renderCockpitWithAiActivity([
      { type: "thinking", delta: "Only thinking fallback", complete: true, ts: 1000 },
      { type: "thinking", delta: "Latest thinking fallback", complete: true, ts: 2000 },
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Debug" }));
    expect(screen.getByLabelText("Assistant 0")).toBeTruthy();
    expect(screen.getByLabelText("Thinking 2")).toBeTruthy();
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

  it("wires Debug Read Input and a static file result in Cockpit", () => {
    const file = "src/App.tsx";
    renderCockpitWithAiActivity([
      { type: "tool-use", id: "read-1", name: "read", input: { path: file }, ts: 1 },
      readResult("read-1", file, 2, {
        content: "const app = true;",
        resultMeta: "1 line · 17 chars",
      }),
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Debug" }));
    fireEvent.click(screen.getByLabelText("Read 1"));
    const input = document.querySelector<HTMLElement>("details.pi-tool-read")!;
    expect(input).toHaveAttribute("open");
    expect(input).toHaveTextContent(file);
    const result = within(document.querySelector<HTMLElement>(".task-cockpit-tool-call-result")!);
    expect(result.getByRole("button", { name: "Open read file" })).toBeVisible();
    expect(result.queryByText("const app = true;")).toBeNull();
  });

  it.each([
    ["[external](https://example.test)", "external", "https://example.test"],
    [
      "PR merged: https://example.test/pull/64.",
      "https://example.test/pull/64",
      "https://example.test/pull/64",
    ],
    ["[workspace](docs/readme.md)", "workspace", "/ws/docs/readme.md"],
    ["[file](file:///ws/README.md)", "file", "/ws/README.md"],
  ])("opens %s from a taskless Debug session", async (delta, label, target) => {
    const { store } = renderCockpitWithAiActivity(
      [{ type: "text", delta, ts: 1 }],
      target.startsWith("https:") ? {} : { workspace: { summary: makeWorkspaceSummary() } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Debug" }));
    const link = screen.getByRole("button", { name: label });
    expect(link).toHaveClass("pi-markdown-link-button");
    fireEvent.click(link);
    if (target.startsWith("https:"))
      await waitFor(() => expect(openUrl).toHaveBeenCalledWith(target));
    else {
      await waitFor(() => expect(readWorkspaceFileMock).toHaveBeenCalledWith(target));
      expect(Object.values(store.getState().tabs.byId)).toContainEqual(
        expect.objectContaining({ path: target, kind: "project-file" }),
      );
    }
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
});
