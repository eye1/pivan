import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { useState } from "react";
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { expectEmptyPicker, resetChoiceMocks, seedModelContext } from "./factories/modelChoices";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { KanbanBoardPane } from "../features/kanban/ui/KanbanBoardPane";
import { renderWithProviders } from "./test-utils";
import { capturedBindings } from "./callbackCapture";
import { loadKanbanFilterPrefs } from "../features/kanban/ui/kanbanBoardUi";
import { workspaceLoaded, summaryRefreshed } from "../features/workspace/state/workspaceSlice";
import { useAppSelector } from "../store/hooks";
import { piRpcSessionRegistered } from "../store/slices/harnessSlice";
import { listAllGitChanges } from "../services/git";
import {
  createTestStore,
  makeEpicSummary,
  makeKanbanGuardrail,
  makeKanbanMetadata,
  makePivanWorkspaceWithTasks,
  makeTaskSummary,
} from "./factories/index";
import type { GitRepoStatus } from "../shared/git";
import type { KanbanMetadata } from "../shared/kanban";
import {
  piRpcGetAvailableModelsSnapshot,
  piRpcGetSettingsSnapshot,
  piRpcResolveSessionPath,
} from "../services/piRpc";

vi.mock("../services/git", () => ({ listAllGitChanges: vi.fn(async () => []) }));

vi.mock("../services/workspace", () => ({
  readWorkspaceFile: vi.fn(async (path: string) => `disk:${path}`),
  readWorkspaceAssetDataUrl: vi.fn(() => Promise.resolve("data:image/png;base64,abc")),
}));

vi.mock("../services/piRpc", () => ({
  piRpcGetAvailableThinkingLevels: vi.fn(async () => ({
    levels: ["off", "low", "medium", "high", "xhigh"],
  })),
  piRpcGetAvailableModelsSnapshot: vi.fn(async () => ({
    models: [{ provider: "openai", id: "gpt-5", thinkingLevels: ["off", "low", "high"] }],
  })),
  piRpcGetSettingsSnapshot: vi.fn(async () => ({
    settings: { thinkingLevels: ["low", "high"] },
  })),
  piRpcResolveSessionPath: vi.fn(async () => "/Users/test/.pi/agent/sessions/workflow-1.jsonl"),
}));

const onOpenTask = vi.fn();
const onOpenArtifact = vi.fn();
const onStartWorkflow = vi.fn(() => Promise.resolve());
const onStartDispatcher = vi.fn(() => Promise.resolve());
const onResumeDispatcher = vi.fn(() => Promise.resolve());

type TestFilterToolbarState = {
  filtersCollapsed: boolean;
  toggleFilters: () => void;
} | null;

function renderBoardWithEditorToolbar(
  props: Parameters<typeof KanbanBoardPane>[0],
  store?: ReturnType<typeof createTestStore>,
) {
  function BoardWithEditorToolbar() {
    const [filterToolbarState, setFilterToolbarState] = useState<TestFilterToolbarState>(null);
    return (
      <>
        <button
          type="button"
          aria-label="Filters"
          aria-expanded={filterToolbarState ? !filterToolbarState.filtersCollapsed : false}
          aria-controls="kanban-filter-panel"
          onClick={() => filterToolbarState?.toggleFilters()}
        >
          Filters
        </button>
        <KanbanBoardPane {...props} onFilterToolbarStateChange={setFilterToolbarState} />
      </>
    );
  }

  return renderWithProviders(<BoardWithEditorToolbar />, { store });
}

function kanbanMetadata(overrides: Partial<KanbanMetadata> = {}): KanbanMetadata {
  return makeKanbanMetadata({
    modeType: "Hybrid",
    autonomyLevel: "A2",
    ownerSession: "agent",
    lastUpdated: "2026-06-03T19:50:00Z",
    currentLane: "Review/PR",
    substate: "Needs operator",
    repositories: [
      {
        name: "repohub-gui",
        baseBranch: "origin/main",
        featureBranch: "e0007-test",
        deployTarget: null,
        pullRequests: [{ number: 1, url: null, state: "open", ci: null, taskLink: null }],
      },
    ],
    guardrails: [
      makeKanbanGuardrail({ label: "Tests passed" }),
      makeKanbanGuardrail({ label: "Smoke passed", checked: false }),
    ],
    handoffNextAction: "Review explicit metadata.",
    handoffResumePrompt: "Resume with the PR detail rail.",
    handoffEvidence: "Trace entry 19:50.",
    transitions: [
      {
        at: "2026-06-03T19:50:00Z",
        fromLane: "QA",
        toLane: "Review/PR",
        reason: "Ready for review.",
      },
    ],
    ...overrides,
  });
}

// Keep historical board fixtures as legacy input; production metadata has no task clock.
type LegacySchedulerFixture = NonNullable<KanbanMetadata["scheduler"]> & { deadline?: unknown };

function schedulerMetadata(
  overrides: Partial<LegacySchedulerFixture> = {},
): LegacySchedulerFixture {
  return {
    runState: "running",
    runId: "workflow-1",
    attempt: 1,
    controller: "gui-kanban-one-click",
    taskPath: "/ws/task",
    version: null,
    piSession: null,
    piSessionName: null,
    piSessionPath: null,
    continuationOf: null,
    executionModel: null,
    sessionCostUsd: null,
    started: null,
    deadline: null,
    lastHeartbeat: null,
    pauseRequested: null,
    stopRequested: null,
    stopReason: null,
    lastOutcome: null,
    ...overrides,
  };
}

function renderWorkspace(workspace: Parameters<typeof KanbanBoardPane>[0]["workspace"]) {
  return renderWithProviders(
    <KanbanBoardPane
      workspace={workspace}
      selectedTaskPath={null}
      onOpenTask={onOpenTask}
      onOpenArtifact={onOpenArtifact}
    />,
  );
}

function renderBoard(selectedTaskPath = "/ws/epics/E0007/T0140-projection-board") {
  const workspace = makePivanWorkspaceWithTasks(
    [
      makeTaskSummary({
        id: "T0140",
        slug: "projection-board",
        path: "/ws/epics/E0007/T0140-projection-board",
        statusText: "🟡 In progress",
        progressPercent: 50,
        progressText: "50%",
        goalText: "Make the projection board easy to understand at a glance.",
      }),
      makeTaskSummary({
        id: "T0141",
        slug: "metadata-parser",
        path: "/ws/epics/E0007/T0141-metadata-parser",
        statusText: "🟡 Not started",
        progressPercent: 0,
        progressText: "0%",
      }),
    ],
    {
      extraEpics: [
        makeEpicSummary({
          id: "E0008",
          slug: "other-epic",
          path: "/ws/epics/E0008-other-epic",
          tasks: [
            makeTaskSummary({
              id: "T0200",
              slug: "qa-task",
              path: "/ws/epics/E0008/T0200-qa-task",
              statusText: "🟡 In progress",
              progressPercent: 75,
              progressText: "75%",
            }),
          ],
        }),
      ],
    },
  );
  return renderBoardWithEditorToolbar({
    workspace,
    selectedTaskPath,
    onOpenTask,
    onOpenArtifact,
  });
}

describe("KanbanBoardPane", () => {
  it("shows proposal Review consistently on card/detail, never Start, without selecting from review click", () => {
    const task = makeTaskSummary({
      statusText: "🔵 Proposed",
      taskCreationState: "creating",
      progressPercent: 100,
    });
    const workspace = makePivanWorkspaceWithTasks([task]);
    const review = vi.fn();
    const start = vi.fn();
    const before = structuredClone(workspace);
    renderWithProviders(
      <KanbanBoardPane
        workspace={workspace}
        selectedTaskPath={null}
        onOpenTask={onOpenTask}
        onOpenArtifact={onOpenArtifact}
        onStartDispatcher={start}
        onReviewProposal={review}
      />,
    );
    expect(screen.queryByRole("button", { name: "Start task" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Review proposal" }));
    expect(review).toHaveBeenCalledWith(task);
    expect(screen.queryByLabelText("Kanban task detail")).toBeNull();
    expect(start).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Details" }));
    const detail = screen.getByLabelText("Kanban task detail");
    expect(within(detail).getByText(/does not approve/)).toBeInTheDocument();
    fireEvent.click(within(detail).getByRole("button", { name: "Review proposal" }));
    expect(review).toHaveBeenCalledTimes(2);
    expect(workspace).toEqual(before);
  });

  it("matches proposal Review to the neutral compact Start card action", () => {
    const proposal = makeTaskSummary({ id: "T0140", statusText: "🔵 Proposed" });
    const ready = makeTaskSummary({
      id: "T0141",
      path: "/ws/epics/E0007/T0141-ready",
      statusText: "🟡 Not started",
      progressPercent: 0,
    });
    renderWithProviders(
      <KanbanBoardPane
        workspace={makePivanWorkspaceWithTasks([proposal, ready])}
        selectedTaskPath={null}
        onOpenTask={onOpenTask}
        onOpenArtifact={onOpenArtifact}
        onStartDispatcher={onStartDispatcher}
        onReviewProposal={vi.fn()}
      />,
    );
    const review = screen.getByRole("button", { name: "Review proposal" });
    const start = screen.getByRole("button", { name: "Start task" });
    expect(review).toHaveClass("secondary-button", "compact-button");
    expect(review).not.toHaveClass("primary-button");
    expect(review.className).toBe(start.className);
    expect(review).toHaveAttribute("type", "button");
    expect(start).toBeEnabled();
    const proposalCard = review.closest<HTMLElement>(".kanban-card")!;
    const readyCard = start.closest<HTMLElement>(".kanban-card")!;
    expect(within(proposalCard).queryByRole("button", { name: "Start task" })).toBeNull();
    expect(within(readyCard).queryByRole("button", { name: "Review proposal" })).toBeNull();
    expect(within(readyCard).getByRole("button", { name: "Details" })).toHaveClass(
      "secondary-button",
      "compact-button",
    );
  });

  it("shows failed Review as an error without Start or proposal mutation", async () => {
    const task = makeTaskSummary({ statusText: "🔵 Proposed" });
    renderWithProviders(
      <KanbanBoardPane
        workspace={makePivanWorkspaceWithTasks([task])}
        selectedTaskPath={null}
        onOpenTask={onOpenTask}
        onOpenArtifact={onOpenArtifact}
        onReviewProposal={async () => {
          throw new Error("Proposal changed");
        }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Review proposal" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Proposal changed");
    expect(task.statusText).toBe("🔵 Proposed");
  });
  beforeEach(() => {
    resetChoiceMocks();
    vi.mocked(piRpcGetAvailableModelsSnapshot).mockResolvedValue({
      models: [{ provider: "openai", id: "gpt-5", thinkingLevels: ["off", "low", "high"] }],
    });
    vi.mocked(piRpcGetSettingsSnapshot).mockResolvedValue({
      settings: { thinkingLevels: ["low", "high"] },
    });
    vi.mocked(piRpcResolveSessionPath).mockResolvedValue(
      "/Users/test/.pi/agent/sessions/workflow-1.jsonl",
    );
    localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("keeps the stable filter toggle free of workspace captures across refresh and unmount", async () => {
    const onFilterToolbarStateChange = vi.fn<(state: TestFilterToolbarState) => void>();
    const props = {
      workspace: makePivanWorkspaceWithTasks([]),
      selectedTaskPath: null,
      onOpenTask,
      onOpenArtifact,
      onFilterToolbarStateChange,
    };
    const { rerender, unmount } = renderWithProviders(<KanbanBoardPane {...props} />);
    const readToolbar = () => {
      const toolbar = onFilterToolbarStateChange.mock.lastCall?.[0];
      if (!toolbar) throw new Error("filter-toolbar-not-mounted");
      return toolbar;
    };
    const toggleFilters = readToolbar().toggleFilters;
    expect(readToolbar().filtersCollapsed).toBe(true);
    for (let revision = 0; revision < 3; revision += 1) {
      rerender(<KanbanBoardPane {...props} workspace={makePivanWorkspaceWithTasks([])} />);
      expect(readToolbar().toggleFilters).toBe(toggleFilters);
      act(() => toggleFilters());
      expect(readToolbar().filtersCollapsed).toBe(revision % 2 === 1);
      expect(loadKanbanFilterPrefs().filtersCollapsed).toBe(revision % 2 === 1);
      expect(readToolbar().toggleFilters).toBe(toggleFilters);
    }
    // A batch still uses functional updates, rather than captured display state.
    act(() => {
      toggleFilters();
      toggleFilters();
    });
    expect(readToolbar().filtersCollapsed).toBe(false);
    expect(screen.getByRole("group", { name: "Assignee" })).toBeVisible();
    unmount();
    expect(onFilterToolbarStateChange).toHaveBeenLastCalledWith(null);
    const bindings = await capturedBindings(toggleFilters);
    expect(bindings).toContain("setFiltersCollapsed");
    expect(bindings).not.toContain("workspace");
    expect(bindings).not.toContain("onOpenTask");
    expect(bindings).not.toContain("reviewProposal");
  });

  it("labels the current-user filter group as Assignee and gives Epics more desktop width than Lanes", () => {
    renderBoardWithEditorToolbar({
      workspace: makePivanWorkspaceWithTasks([], {
        workspaceOverrides: { currentUser: { name: "Kanban Agent", error: null } },
      }),
      selectedTaskPath: null,
      onOpenTask,
      onOpenArtifact,
    });

    fireEvent.click(screen.getByRole("button", { name: "Filters" }));

    const assigneeGroup = screen.getByRole("group", { name: "Assignee" });
    expect(assigneeGroup).toBeDefined();
    expect(screen.queryByText("Current user")).toBeNull();
    expect(within(assigneeGroup).getByLabelText("My tasks")).toBeDefined();
    expect(within(assigneeGroup).getByLabelText("Task age")).toBeDefined();

    const css = readFileSync(resolve(__dirname, "../styles/100-kanban.css"), "utf-8");
    const filterPanelRule = css.match(/\.kanban-filter-panel\s*\{[^}]*\}/)?.[0] ?? "";
    expect(filterPanelRule).toContain(
      "grid-template-columns: minmax(340px, 1.5fr) minmax(220px, 0.65fr) minmax(150px, 200px);",
    );
    expect(css).toContain(".kanban-filter-group--lanes,");
    expect(css).toContain(".kanban-filter-group--assignee");
  });

  it("keeps compact balanced outer gutters without changing vertical or internal spacing", () => {
    const css = readFileSync(resolve(__dirname, "../styles/100-kanban.css"), "utf-8");
    const paneRule = css.match(/\.kanban-board-pane\s*\{[^}]*\}/)?.[0] ?? "";
    const lanesRule = css.match(/\.kanban-lanes\s*\{[^}]*\}/)?.[0] ?? "";
    const laneCardsRule = css.match(/\.kanban-lane-cards\s*\{[^}]*\}/)?.[0] ?? "";

    expect(paneRule).toContain("padding: 8px 4px 12px;");
    expect(lanesRule).toContain("gap: 10px;");
    expect(laneCardsRule).toContain("padding: 8px;");
  });

  it("renders the board with all epics and states included by default", () => {
    renderBoard();
    expect(screen.getByTestId("kanban-board-pane")).toBeDefined();
    expect(screen.getByRole("button", { name: "Filters" }).getAttribute("aria-expanded")).toBe(
      "false",
    );
    expect(screen.queryByLabelText("Kanban controls")).toBeNull();
    expect(screen.queryByLabelText("Search Kanban cards")).toBeNull();
    expect(
      screen.queryByPlaceholderText("Search tasks, epics, status, branch, next action"),
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Filters" }));
    expect(screen.queryByText("Status and overlays")).toBeNull();
    expect(screen.queryByText("All states")).toBeNull();
    expect(screen.queryByText("Hide done")).toBeNull();
    expect(screen.queryByLabelText("Status: Todo")).toBeNull();
    expect(screen.queryByLabelText("Status: Active")).toBeNull();
    expect(screen.queryByLabelText("Status: Done")).toBeNull();
    expect(screen.queryByLabelText("Status: Blocked")).toBeNull();
    expect(screen.queryByLabelText("Status: Running")).toBeNull();
    expect(screen.queryByLabelText("Status: Needs operator")).toBeNull();
    expect(screen.queryByLabelText("Status: High risk")).toBeNull();
    expect(screen.queryByLabelText("Status: QA failed")).toBeNull();
    expect(screen.queryByLabelText("Status: PR ready")).toBeNull();
    expect(screen.getByLabelText("Epic: E0007 — repohub-gui")).toBeDefined();
    expect(screen.getByLabelText("Lane: Implementation")).toBeDefined();
    expect(screen.getByText("projection-board")).toBeDefined();
    expect(screen.getByText("metadata-parser")).toBeDefined();
    const projectionCard = screen.getByText("projection-board").closest("article")!;
    expect(within(projectionCard).queryByText("Lane")).toBeNull();
    expect(within(projectionCard).queryByText("Task status")).toBeNull();
    expect(within(projectionCard).queryByText("Active")).toBeNull();
    expect(within(projectionCard).queryByText("Not started")).toBeNull();
    expect(screen.getByLabelText("Implementation lane")).toBeDefined();
    const qaCard = screen.getByText("qa-task").closest("article")!;
    expect(within(qaCard).getByText("E0008")).toBeDefined();
  });

  it("renders approved card-state badges without state-colored card classes", () => {
    const normalTask = makeTaskSummary({
      id: "T0010",
      slug: "normal-card",
      path: "/ws/epics/E0007/T0010-normal-card",
      progressPercent: null,
      progressText: null,
      kanban: makeKanbanMetadata({ substate: "Ready" }),
    });
    const blockedTask = makeTaskSummary({
      id: "T0011",
      slug: "blocked-card",
      path: "/ws/epics/E0007/T0011-blocked-card",
      statusText: "🔴 Blocked",
      kanban: makeKanbanMetadata({ substate: "Blocked" }),
    });
    const qaFailedTask = makeTaskSummary({
      id: "T0012",
      slug: "qa-failed-card",
      path: "/ws/epics/E0007/T0012-qa-failed-card",
      kanban: makeKanbanMetadata({ substate: "QA failed" }),
    });
    const highRiskTask = makeTaskSummary({
      id: "T0013",
      slug: "high-risk-card",
      path: "/ws/epics/E0007/T0013-high-risk-card",
      kanban: makeKanbanMetadata({
        substate: "Ready",
        repositories: [
          {
            name: "repohub-gui",
            baseBranch: "main",
            featureBranch: "e0007-test",
            deployTarget: "prod",
            pullRequests: [],
          },
        ],
      }),
    });
    const runningTask = makeTaskSummary({
      id: "T0014",
      slug: "running-card",
      path: "/ws/epics/E0007/T0014-running-card",
      kanban: makeKanbanMetadata({ substate: "Ready", scheduler: schedulerMetadata() }),
    });
    const overlappingTask = makeTaskSummary({
      id: "T0015",
      slug: "overlapping-card",
      path: "/ws/epics/E0007/T0015-overlapping-card",
      statusText: "🔴 Blocked",
      kanban: makeKanbanMetadata({ substate: "QA failed", scheduler: schedulerMetadata() }),
    });

    renderBoardWithEditorToolbar({
      workspace: makePivanWorkspaceWithTasks([
        normalTask,
        blockedTask,
        qaFailedTask,
        highRiskTask,
        runningTask,
        overlappingTask,
      ]),
      selectedTaskPath: normalTask.path,
      onOpenTask,
      onOpenArtifact,
    });

    const normalCard = screen.getByText("normal-card").closest("article")!;
    expect(normalCard.classList.contains("selected")).toBe(true);
    expect(within(normalCard).queryByText("blocked")).toBeNull();
    expect(within(normalCard).queryByText("QA failed")).toBeNull();
    expect(within(normalCard).queryByText("running")).toBeNull();

    const blockedCard = screen.getByText("blocked-card").closest("article")!;
    expect(within(blockedCard).getByText("blocked")).toBeDefined();
    expect(within(blockedCard).queryByText("running")).toBeNull();

    const qaFailedCard = screen.getByText("qa-failed-card").closest("article")!;
    expect(within(qaFailedCard).getByText("QA failed")).toBeDefined();
    expect(within(qaFailedCard).queryByText("running")).toBeNull();

    const highRiskCard = screen.getByText("high-risk-card").closest("article")!;
    expect(within(highRiskCard).queryByText("blocked")).toBeNull();
    expect(within(highRiskCard).queryByText("QA failed")).toBeNull();
    expect(within(highRiskCard).queryByText("running")).toBeNull();

    const runningCard = screen.getByText("running-card").closest("article")!;
    expect(within(runningCard).queryByText("running")).toBeNull();
    expect(within(runningCard).queryByRole("img", { name: /Dispatcher session/ })).toBeNull();
    expect(within(runningCard).queryByText("blocked")).toBeNull();
    expect(within(runningCard).queryByText("QA failed")).toBeNull();

    const overlappingCard = screen.getByText("overlapping-card").closest("article")!;
    expect(within(overlappingCard).getByText("blocked")).toBeDefined();
    expect(within(overlappingCard).getByText("QA failed")).toBeDefined();
    expect(within(overlappingCard).queryByText("running")).toBeNull();
    expect(within(overlappingCard).queryByRole("img", { name: /Dispatcher session/ })).toBeNull();

    for (const card of [
      normalCard,
      blockedCard,
      qaFailedCard,
      highRiskCard,
      runningCard,
      overlappingCard,
    ]) {
      expect([...card.classList].filter((className) => className.startsWith("is-"))).toEqual([]);
    }

    const css = readFileSync(resolve(__dirname, "../styles/100-kanban.css"), "utf-8");
    const cardRule = css.match(/\.kanban-card\s*\{[^}]*\}/)?.[0] ?? "";
    const selectedRule = css.match(/\.kanban-card\.selected\s*\{[^}]*\}/)?.[0] ?? "";
    expect(cardRule).toContain("border-left-width: 3px;");
    expect(selectedRule).toContain("outline:");
    expect(selectedRule).not.toContain("border-color");
    expect(css).not.toContain(".kanban-card.is-blocked");
    expect(css).not.toContain(".kanban-card.is-qa-failed");
    expect(css).not.toContain(".kanban-card.is-high-risk");
    expect(css).not.toContain(".kanban-card.is-running");
  });

  it("shows canonical completion once in the metadata row, above the slug, and omits unknown progress", () => {
    const tasks = [
      makeTaskSummary({
        id: "T0010",
        slug: "zero-progress",
        path: "/ws/epics/E0007/T0010-zero-progress",
        progressPercent: 0,
        progressText: "0%",
      }),
      makeTaskSummary({
        id: "T0011",
        slug: "partial-progress",
        path: "/ws/epics/E0007/T0011-partial-progress",
        progressPercent: 50,
        progressText: "50%",
      }),
      makeTaskSummary({
        id: "T0012",
        slug: "complete-progress",
        path: "/ws/epics/E0007/T0012-complete-progress",
        progressPercent: 100,
        progressText: "100%",
      }),
      makeTaskSummary({
        id: "T0013",
        slug: "unknown-progress",
        path: "/ws/epics/E0007/T0013-unknown-progress",
        progressPercent: null,
        progressText: null,
      }),
    ];

    renderBoardWithEditorToolbar({
      workspace: makePivanWorkspaceWithTasks(tasks),
      selectedTaskPath: null,
      onOpenTask,
      onOpenArtifact,
    });

    for (const [slug, progress] of [
      ["zero-progress", "0%"],
      ["partial-progress", "50%"],
      ["complete-progress", "100%"],
    ] as const) {
      const card = screen.getByText(slug).closest("article")!;
      const signals = within(card).getByLabelText("Card overlays");
      const header = card.querySelector<HTMLElement>(".kanban-card-title-row")!;
      expect(within(header).getByText(progress).classList.contains("kanban-progress-badge")).toBe(
        true,
      );
      expect(within(card).getAllByText(progress)).toHaveLength(1);
      expect(within(signals).queryByText(progress)).toBeNull();
      expect(signals.children).toHaveLength(0);
      expect([...header.children].map((child) => child.textContent)).toEqual([
        tasks.find((task) => task.slug === slug)!.id,
        "E0007",
        progress,
      ]);
      expect(header.nextElementSibling).toBe(within(card).getByText(slug));
      expect(within(card).getByText(slug)).not.toHaveAttribute("title");
      expect(within(card).getByRole("button", { name: "Details" })).toBeDefined();
    }

    const unknownCard = screen.getByText("unknown-progress").closest("article")!;
    expect(within(unknownCard).queryByText(/%$/)).toBeNull();
  });

  it.each([
    ["✅ Done", "Done", "Done"],
    ["🟡 In progress", "Done", "Done"],
    ["✅ Done", "Coding", "Done"],
    ["🟡 In progress", "Coding", "Implementation"],
    ["🟡 In progress", "QA", "Validation"],
    ["🟡 In progress", "Review/PR", "Delivery"],
    ["🟡 Not started", "Intake", "Intake"],
  ] as const)(
    "omits the Next row but preserves data and lane for %s in %s",
    (statusText, currentLane, expectedLane) => {
      localStorage.setItem("pivan.kanban-filters", JSON.stringify({ taskAgeFilter: "all" }));
      const nextAction = "Inspect the compact layout evidence before lifecycle close.";
      const task = makeTaskSummary({
        slug: "enforce-feature-oriented-backend-layering",
        statusText,
        goalText: "Keep the existing description.",
        kanban: makeKanbanMetadata({
          currentLane,
          substate: "Done evidence pending",
          handoffNextAction: nextAction,
        }),
      });
      renderBoardWithEditorToolbar({
        workspace: makePivanWorkspaceWithTasks([task]),
        selectedTaskPath: null,
        onOpenTask,
        onOpenArtifact,
      });
      const card = screen.getByText(task.slug).closest("article")!;
      const main = card.querySelector<HTMLButtonElement>(".kanban-card-main")!;
      expect(card.querySelector(".kanban-card-next-action")).toBeNull();
      expect(within(card).queryByText(`Next: ${nextAction}`)).toBeNull();
      expect(main.title).toBe("Open task details.");
      expect(main).toHaveAttribute("data-task-id", task.id);
      expect(within(card).getByText(task.goalText!)).toBeDefined();
      expect(main.lastElementChild).toHaveClass("kanban-card-summary");
      expect(within(card).getByText(task.id)).toBeDefined();
      expect(task.kanban!.handoffNextAction).toBe(nextAction);
      expect(screen.getByLabelText(`${expectedLane} lane`)).toContainElement(card);
      fireEvent.click(within(card).getByRole("button", { name: "Details" }));
      expect(
        screen.getByRole("heading", { name: "General info" }).closest("section"),
      ).toHaveTextContent(nextAction);
    },
  );

  it.each([null, "", "Inspect the long next step. ".repeat(30)])(
    "omits the Next row with missing, empty or long metadata: %j",
    (nextAction) => {
      const task = makeTaskSummary({
        slug: "compact-card-edge-case",
        goalText: "Next: keep this task-authored summary unchanged.",
        kanban: nextAction === null ? null : makeKanbanMetadata({ handoffNextAction: nextAction }),
      });
      renderBoardWithEditorToolbar({
        workspace: makePivanWorkspaceWithTasks([task]),
        selectedTaskPath: null,
        onOpenTask,
        onOpenArtifact,
      });
      const card = screen.getByText(task.slug).closest("article")!;
      const main = card.querySelector<HTMLButtonElement>(".kanban-card-main")!;
      expect(card.querySelector(".kanban-card-next-action")).toBeNull();
      expect(main.lastElementChild).toHaveClass("kanban-card-summary");
      expect(within(card).getByText(task.goalText!)).toBeInTheDocument();
      expect(within(card).getByRole("button", { name: "Details" })).toBeEnabled();
      if (nextAction) {
        expect(main.title).toBe("Open task details.");
        expect(main.textContent).not.toContain(nextAction);
      }
    },
  );

  it.each([undefined, { kind: "accepted-unmerged" as const, reason: "Keep for review" }])(
    "keeps one accessible Done/open PR signal even when acknowledged %j",
    (deliveryDisposition) => {
      localStorage.setItem("pivan.kanban-filters", JSON.stringify({ taskAgeFilter: "all" }));
      const pr = {
        number: 42,
        url: "https://github.com/eye1/pivan/pull/42",
        state: "OPEN",
        ci: "pending",
        taskLink: null,
        deliveryDisposition,
      };
      const repo = {
        name: "pivan",
        baseBranch: "main",
        featureBranch: "feature",
        deployTarget: null,
        pullRequests: [pr, pr],
      };
      const task = makeTaskSummary({
        statusText: "✅ Done",
        kanban: makeKanbanMetadata({
          currentLane: "QA",
          repositories: [repo, { ...repo, name: "other" }],
        }),
      });
      renderBoardWithEditorToolbar({
        workspace: makePivanWorkspaceWithTasks([task]),
        selectedTaskPath: null,
        onOpenTask,
        onOpenArtifact,
      });
      const card = screen.getByText(task.slug).closest("article")!;
      expect(within(card).getAllByText("Done · PR open")).toHaveLength(1);
      const badge = within(card).getByRole("note", { name: /locally recorded open/ });
      expect(badge.getAttribute("aria-label")).toContain("locally recorded open");
      expect(badge.title).toBe("Completion is recorded; a PR is still open. See Details.");
      expect(badge.getAttribute("aria-label")).toContain("pivan/#42");
      expect(badge.getAttribute("aria-label")).toContain("other/#42");
      expect(screen.getByLabelText("Done lane").contains(card)).toBe(true);
    },
  );
  it.each(["merged", "closed", "unknown", null])(
    "does not infer open from URL/CI for %s",
    (state) => {
      const task = makeTaskSummary({
        statusText: "✅ Done",
        kanban: makeKanbanMetadata({
          repositories: [
            {
              name: "pivan",
              baseBranch: "main",
              featureBranch: "feature",
              deployTarget: null,
              pullRequests: [
                {
                  number: 42,
                  url: "https://github.com/eye1/pivan/pull/42",
                  state,
                  ci: "pending",
                  taskLink: null,
                },
              ],
            },
          ],
        }),
      });
      renderBoardWithEditorToolbar({
        workspace: makePivanWorkspaceWithTasks([task]),
        selectedTaskPath: null,
        onOpenTask,
        onOpenArtifact,
      });
      expect(screen.queryByText("Done · PR open")).toBeNull();
    },
  );

  it("scopes compact footer and empty signal styles to board cards", () => {
    const css = readFileSync(resolve(__dirname, "../styles/100-kanban.css"), "utf-8");
    expect(css).toMatch(/\.kanban-card \.kanban-card-title-row\s*\{[^}]*flex-wrap: nowrap;/);
    expect(css).toMatch(/\.kanban-card > \.kanban-card-overlays:empty\s*\{[^}]*display: none;/);
    expect(css).toMatch(
      /\.kanban-card > \.kanban-card-actions\s*\{[^}]*gap: 4px;[^}]*padding-top: 4px;[^}]*flex-wrap: nowrap;/,
    );
    expect(css).toMatch(
      /\.kanban-card > \.kanban-card-actions > \.kanban-card-action-buttons\s*\{[^}]*display: flex;[^}]*justify-content: flex-end;[^}]*flex-wrap: wrap;[^}]*min-width: 0;[^}]*margin-left: auto;/,
    );
    expect(css).toMatch(
      /\.kanban-card > \.kanban-card-actions \.compact-button\s*\{[^}]*padding: 3px 7px;/,
    );
    expect(css).toMatch(
      /\.kanban-card-title\s*\{[^}]*width: 100%;[^}]*text-overflow: ellipsis;[^}]*white-space: nowrap;/,
    );
  });

  it("does not render a board-level harness/control CI banner while preserving task PR CI badges", () => {
    const task = makeTaskSummary({
      id: "T0140",
      slug: "projection-board",
      path: "/ws/epics/E0007/T0140-projection-board",
      statusText: "🟡 In progress",
      progressPercent: 50,
      progressText: "50%",
    });
    renderBoardWithEditorToolbar({
      workspace: makePivanWorkspaceWithTasks([task]),
      selectedTaskPath: null,
      onOpenTask,
      onOpenArtifact,
      ciMonitorRecordsByTaskPath: {
        [task.path]: {
          taskPath: task.path,
          prRef: "#10",
          prUrl: "https://github.com/acme/repohub-gui/pull/10",
          prNumber: 10,
          headRefName: "e0007-test",
          state: "failed",
          summary: "PR CI failed: lint",
          checkedAt: "2026-06-19T00:01:00Z",
          failingChecks: [
            {
              name: "Lint / Format / TS Build",
              status: "completed",
              conclusion: "failure",
              detailsUrl: null,
            },
          ],
          pendingChecks: [],
          error: null,
        },
      },
    });

    expect(screen.queryByLabelText("Harness/control CI health")).toBeNull();
    const card = screen.getByText("projection-board").closest("article")!;
    expect(within(card).getByText("CI failed")).toBeDefined();
  });

  it("shows a task-specific summary with a concise intentional-details hint", () => {
    renderBoard();
    expect(
      screen.getByText("Make the projection board easy to understand at a glance."),
    ).toBeDefined();
    const cardButton = screen
      .getByText("Make the projection board easy to understand at a glance.")
      .closest("button")!;
    expect(cardButton.title).toBe("Open task details.");
    fireEvent.click(cardButton);
    expect(cardButton).toHaveTextContent("E0007");
    expect(screen.getByLabelText("Kanban task detail")).toHaveTextContent(
      "Make the projection board easy to understand at a glance.",
    );
  });

  it("keeps pill-only colours through filtering, refresh, lane moves and board remount", () => {
    const workspace = makePivanWorkspaceWithTasks(
      [
        makeTaskSummary({ id: "T0010", slug: "first", path: "/ws/first" }),
        makeTaskSummary({ id: "T0011", slug: "second", path: "/ws/second" }),
      ],
      {
        extraEpics: [
          makeEpicSummary({
            id: "E0008",
            slug: "other",
            path: "/ws/epics/E0008",
            tasks: [makeTaskSummary({ id: "T0020", slug: "third", path: "/ws/third" })],
          }),
        ],
      },
    );
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));
    const props = { workspace, selectedTaskPath: null, onOpenTask, onOpenArtifact };
    const firstMount = renderBoardWithEditorToolbar(props, store);
    const presentation = (label: string) =>
      screen.getAllByLabelText(label).map((pill) => pill.getAttribute("style"));
    const first = presentation("Epic E0007");
    expect(first[0]).toBeTruthy();
    expect(first[0]).toBe(first[1]);
    expect(presentation("Epic E0008")[0]).not.toBe(first[0]);
    for (const card of screen.getAllByTestId("kanban-card")) {
      expect(card.getAttribute("style")).toBeNull();
      expect(card.querySelector(".kanban-card-main")?.getAttribute("style")).toBeNull();
      expect(card.querySelector(".kanban-card-overlays")?.getAttribute("style")).toBeNull();
      expect(within(card).getByRole("button", { name: "Details" })).toBeEnabled();
    }
    fireEvent.click(screen.getByRole("button", { name: "Filters" }));
    fireEvent.click(screen.getByLabelText("Epic: E0007 — repohub-gui"));
    expect(screen.queryByLabelText("Epic E0007")).toBeNull();
    fireEvent.click(screen.getByLabelText("Epic: E0007 — repohub-gui"));
    expect(presentation("Epic E0007")).toEqual(first);
    firstMount.unmount();

    function LiveBoard() {
      const summary = useAppSelector((state) => state.workspace.summary);
      return <KanbanBoardPane {...props} workspace={summary} />;
    }
    const secondMount = renderWithProviders(<LiveBoard />, { store });
    expect(presentation("Epic E0007")).toEqual(first);
    const refreshed = {
      ...workspace,
      epics: [...workspace.epics].reverse().map((epic) => ({
        ...epic,
        tasks: [...epic.tasks]
          .reverse()
          .map((task) => ({ ...task, kanban: makeKanbanMetadata({ currentLane: "QA" }) })),
      })),
    };
    act(() => {
      store.dispatch(summaryRefreshed(refreshed));
    });
    expect(presentation("Epic E0007")).toEqual(first);
    expect(
      within(screen.getByRole("region", { name: "Validation lane" })).getAllByTestId("kanban-card"),
    ).toHaveLength(3);
    act(() => {
      store.dispatch(summaryRefreshed({ ...workspace, epics: [] }));
    });
    expect(screen.queryByLabelText("Epic E0007")).toBeNull();
    act(() => {
      store.dispatch(summaryRefreshed(workspace));
    });
    expect(presentation("Epic E0007")).toEqual(first);
    fireEvent.click(
      within(screen.getAllByTestId("kanban-card")[0]).getByRole("button", { name: "Details" }),
    );
    expect(screen.getByRole("button", { name: "Close Kanban detail" })).toBeEnabled();
    secondMount.unmount();
  });

  it("shows a board-level empty state when epic filters hide every card", () => {
    renderBoard();
    fireEvent.click(screen.getByRole("button", { name: "Filters" }));
    fireEvent.click(screen.getByLabelText("Epic: E0007 — repohub-gui"));
    fireEvent.click(screen.getByLabelText("Epic: E0008 — other-epic"));
    expect(screen.getByRole("status")).toHaveTextContent(
      "No Kanban cards match the current filters. Clear filters to bring cards back.",
    );
  });

  it("supports scoped Select all and Select none controls for epics and lanes", async () => {
    renderBoard();
    fireEvent.click(screen.getByRole("button", { name: "Filters" }));

    expect(screen.queryByRole("button", { name: "All epics" })).toBeNull();
    expect(screen.queryByRole("button", { name: "All lanes" })).toBeNull();

    const epicGroup = screen.getByRole("group", { name: "Epics" });
    const laneGroup = screen.getByRole("group", { name: "Lanes" });
    expect(within(epicGroup).getByRole("button", { name: "Select all" })).toBeDefined();
    expect(within(epicGroup).getByRole("button", { name: "Select none" })).toBeDefined();
    expect(within(laneGroup).getByRole("button", { name: "Select all" })).toBeDefined();
    expect(within(laneGroup).getByRole("button", { name: "Select none" })).toBeDefined();

    fireEvent.click(within(epicGroup).getByRole("button", { name: "Select none" }));

    expect(screen.getByRole("status")).toHaveTextContent(
      "No Kanban cards match the current filters. Clear filters to bring cards back.",
    );
    expect(screen.getByLabelText("Epic: E0007 — repohub-gui")).not.toBeChecked();
    expect(screen.getByLabelText("Epic: E0008 — other-epic")).not.toBeChecked();
    await waitFor(() => {
      expect(localStorage.getItem("pivan.kanban-filters")).toContain('"epicFilterTouched":true');
    });

    fireEvent.click(within(epicGroup).getByRole("button", { name: "Select all" }));
    expect(screen.getByText("projection-board")).toBeDefined();
    expect(screen.getByText("qa-task")).toBeDefined();
    expect(screen.queryByRole("status")).toBeNull();

    fireEvent.click(within(laneGroup).getByRole("button", { name: "Select none" }));

    expect(screen.getByRole("status")).toHaveTextContent(
      "No Kanban cards match the current filters. Clear filters to bring cards back.",
    );
    expect(screen.queryByLabelText("Implementation lane")).toBeNull();
    expect(screen.queryByLabelText("Validation lane")).toBeNull();
    expect(screen.getByLabelText("Lane: Implementation")).not.toBeChecked();
    expect(screen.getByLabelText("Lane: Validation")).not.toBeChecked();

    fireEvent.click(within(laneGroup).getByRole("button", { name: "Select all" }));
    expect(screen.getByLabelText("Implementation lane")).toBeDefined();
    expect(screen.getByLabelText("Validation lane")).toBeDefined();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("supports persistent elimination filters and hides filtered lanes", () => {
    const { unmount } = renderBoard();
    fireEvent.click(screen.getByRole("button", { name: "Filters" }));
    expect(screen.getByText("qa-task")).toBeDefined();

    fireEvent.click(screen.getByLabelText("Epic: E0008 — other-epic"));
    expect(screen.getByText("projection-board")).toBeDefined();
    expect(screen.queryByText("qa-task")).toBeNull();

    fireEvent.click(screen.getByLabelText("Lane: Implementation"));
    expect(screen.queryByLabelText("Implementation lane")).toBeNull();
    expect(screen.queryByLabelText("Plan lane")).toBeNull();
    expect(screen.queryByLabelText("Analysis lane")).toBeNull();
    expect(screen.getByLabelText("Kanban lanes").style.gridTemplateColumns).toContain("repeat(4");

    unmount();
    renderBoard();
    expect(screen.getByRole("button", { name: "Filters" }).getAttribute("aria-expanded")).toBe(
      "true",
    );
    expect(screen.getByLabelText("Lane: Validation")).toBeChecked();
    expect(screen.getByLabelText("Lane: Implementation")).not.toBeChecked();
    expect(screen.queryByLabelText("Lane: Plan")).toBeNull();
  });

  it("ignores stale persisted status filters so done cards stay visible", async () => {
    localStorage.setItem(
      "pivan.kanban-filters",
      JSON.stringify({
        selectedEpicIds: [],
        selectedLaneIds: ["done"],
        selectedStatuses: ["todo", "active"],
        taskAgeFilter: "all",
        filtersCollapsed: false,
        epicFilterTouched: false,
      }),
    );
    const workspace = makePivanWorkspaceWithTasks([
      makeTaskSummary({ id: "T0001", slug: "closed-task", statusText: "✅ Done" }),
      makeTaskSummary({ id: "T0002", slug: "active-task", statusText: "🟡 In progress" }),
    ]);

    renderBoardWithEditorToolbar({
      workspace,
      selectedTaskPath: null,
      onOpenTask,
      onOpenArtifact,
    });

    expect(screen.queryByText("active-task")).toBeNull();
    expect(screen.getByText("closed-task")).toBeDefined();
    expect(screen.queryByText("Status and overlays")).toBeNull();
    expect(screen.queryByLabelText("Status: Done")).toBeNull();
    await waitFor(() => {
      expect(localStorage.getItem("pivan.kanban-filters")).not.toContain("selectedStatuses");
    });
  });

  it("renders each lane newest-first by Created at with stable undated fallback", () => {
    const workspace = makePivanWorkspaceWithTasks([
      makeTaskSummary({ id: "T0001", slug: "older-task", createdDate: "2099-01-01" }),
      makeTaskSummary({ id: "T0002", slug: "undated-task", createdDate: null }),
      makeTaskSummary({ id: "T0003", slug: "newest-task", createdDate: "2099-03-01" }),
      makeTaskSummary({ id: "T0004", slug: "same-date-a", createdDate: "2099-02-01" }),
      makeTaskSummary({ id: "T0005", slug: "same-date-b", createdDate: "2099-02-01" }),
      makeTaskSummary({ id: "T0006", slug: "invalid-date-task", createdDate: "not-a-date" }),
    ]);

    renderBoardWithEditorToolbar({
      workspace,
      selectedTaskPath: null,
      onOpenTask,
      onOpenArtifact,
    });

    fireEvent.click(screen.getByRole("button", { name: "Filters" }));
    fireEvent.change(screen.getByLabelText("Task age"), { target: { value: "all" } });

    const implementationLane = screen.getByLabelText("Implementation lane");
    const cardSlugs = within(implementationLane)
      .getAllByTestId("kanban-card")
      .map((card) => card.querySelector(".kanban-card-title")?.textContent);
    expect(cardSlugs).toEqual([
      "newest-task",
      "same-date-a",
      "same-date-b",
      "older-task",
      "undated-task",
      "invalid-date-task",
    ]);
  });

  it("defaults to seven days for terminal tasks only and Show all restores old or undated terminals", async () => {
    const workspace = makePivanWorkspaceWithTasks([
      makeTaskSummary({
        id: "T0001",
        slug: "recent-task",
        statusText: "✅ Done",
        terminalAt: "2099-01-01T00:00:00Z",
      }),
      makeTaskSummary({
        id: "T0002",
        slug: "old-task",
        statusText: "✅ Done",
        terminalAt: "2000-01-01T00:00:00Z",
      }),
      makeTaskSummary({
        id: "T0003",
        slug: "undated-task",
        statusText: "❌ Cancelled",
        createdDate: null,
      }),
      makeTaskSummary({ id: "T0004", slug: "old-active", createdDate: "2000-01-01" }),
      makeTaskSummary({ id: "T0005", slug: "undated-active", createdDate: null }),
      makeTaskSummary({
        id: "T0006",
        slug: "trace-cancelled",
        statusText: "❌ Cancelled",
        terminalAt: "2099-01-01T10:20:00",
      }),
    ]);

    renderBoardWithEditorToolbar({
      workspace,
      selectedTaskPath: null,
      onOpenTask,
      onOpenArtifact,
    });

    expect(screen.getByText("recent-task")).toBeDefined();
    expect(screen.getByText("old-active")).toBeDefined();
    expect(screen.getByText("undated-active")).toBeDefined();
    expect(screen.getByText("trace-cancelled")).toBeDefined();
    expect(screen.queryByText("old-task")).toBeNull();
    expect(screen.queryByText("undated-task")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Filters" }));
    expect(screen.getByLabelText("Task age")).toHaveValue("7d");
    expect(screen.getByRole("option", { name: "Last 1 day" })).toBeDefined();
    expect(screen.getByRole("option", { name: "Last 2 days" })).toBeDefined();
    expect(screen.getByRole("option", { name: "Last 3 days" })).toBeDefined();
    await waitFor(() => {
      expect(localStorage.getItem("pivan.kanban-filters")).toContain('"taskAgeFilter":"7d"');
    });

    fireEvent.change(screen.getByLabelText("Task age"), { target: { value: "all" } });

    expect(screen.getByText("old-task")).toBeDefined();
    expect(screen.getByText("undated-task")).toBeDefined();
    await waitFor(() => {
      expect(localStorage.getItem("pivan.kanban-filters")).toContain('"taskAgeFilter":"all"');
    });
  });

  it("includes recent lifecycle events while composing age, assignee, lane and epic filters", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-07-16T12:00:00Z"));
    localStorage.setItem(
      "pivan.kanban-filters",
      JSON.stringify({ filtersCollapsed: false, taskAgeFilter: "1d" }),
    );
    const recent = "2026-07-16T10:00:00Z";
    const workspace = makePivanWorkspaceWithTasks(
      [
        makeTaskSummary({
          id: "T0001",
          slug: "recent-start",
          createdDate: "2000-01-01",
          createdBy: "Kanban Agent",
          kanban: kanbanMetadata({ currentLane: "Coding", implementationStartedAt: recent }),
        }),
        makeTaskSummary({
          id: "T0002",
          slug: "recent-done",
          statusText: "✅ Done",
          createdDate: null,
          createdBy: "Other Agent",
          kanban: kanbanMetadata({
            currentLane: "Done",
            transitions: [{ at: recent, fromLane: "Review/PR", toLane: "Done", reason: null }],
          }),
        }),
        makeTaskSummary({
          id: "T0003",
          slug: "all-old",
          statusText: "❌ Cancelled",
          terminalAt: "2000-01-01T00:00:00Z",
          createdDate: "2000-01-01",
          createdBy: "Kanban Agent",
        }),
      ],
      { workspaceOverrides: { currentUser: { name: "Kanban Agent", error: null } } },
    );
    const props = { workspace, selectedTaskPath: null, onOpenTask, onOpenArtifact };
    const { unmount } = renderBoardWithEditorToolbar(props);

    expect(screen.getByLabelText("Task age")).toHaveValue("1d");
    expect(screen.getByText("recent-start")).toBeDefined();
    expect(screen.getByText("recent-done")).toBeDefined();
    expect(screen.queryByText("all-old")).toBeNull();
    for (const days of [1, 2, 3, 7, 14, 30]) {
      fireEvent.change(screen.getByLabelText("Task age"), { target: { value: `${days}d` } });
      expect(
        screen.getByText(
          `Limit completed/cancelled tasks to the last ${days} ${days === 1 ? "day" : "days"}; use trace date as fallback. Unfinished tasks are unaffected.`,
        ),
      ).toBeDefined();
      expect(screen.getByText("recent-start")).toBeDefined();
      expect(screen.getByText("recent-done")).toBeDefined();
      expect(screen.queryByText("all-old")).toBeNull();
    }
    fireEvent.click(screen.getByLabelText("Lane: Done"));
    expect(screen.queryByText("recent-done")).toBeNull();
    fireEvent.click(screen.getByLabelText("Lane: Done"));
    fireEvent.click(screen.getByLabelText("My tasks"));
    expect(screen.getByText("recent-start")).toBeDefined();
    expect(screen.queryByText("recent-done")).toBeNull();
    fireEvent.change(screen.getByLabelText("Task age"), { target: { value: "all" } });
    expect(screen.getByText("all-old")).toBeDefined();
    expect(screen.queryByText("recent-done")).toBeNull();
    fireEvent.click(screen.getByLabelText("Epic: E0007 — repohub-gui"));
    expect(screen.queryByText("recent-start")).toBeNull();
    expect(screen.queryByText("all-old")).toBeNull();
    fireEvent.click(screen.getByLabelText("Epic: E0007 — repohub-gui"));
    unmount();
    renderBoardWithEditorToolbar(props);
    expect(screen.getByLabelText("Task age")).toHaveValue("all");
    expect(screen.getByLabelText("My tasks")).toBeChecked();
    expect(screen.getByText("recent-start")).toBeDefined();
    expect(screen.getByText("all-old")).toBeDefined();
    expect(screen.queryByText("recent-done")).toBeNull();
  });

  it("reloads persisted short task age choices", async () => {
    localStorage.setItem(
      "pivan.kanban-filters",
      JSON.stringify({ filtersCollapsed: false, taskAgeFilter: "2d" }),
    );
    const workspace = makePivanWorkspaceWithTasks([
      makeTaskSummary({ id: "T0001", slug: "short-range-task", createdDate: "2099-01-01" }),
    ]);

    renderBoardWithEditorToolbar({
      workspace,
      selectedTaskPath: null,
      onOpenTask,
      onOpenArtifact,
    });

    expect(screen.getByLabelText("Task age")).toHaveValue("2d");

    fireEvent.change(screen.getByLabelText("Task age"), { target: { value: "3d" } });

    expect(screen.getByLabelText("Task age")).toHaveValue("3d");
    await waitFor(() => {
      expect(localStorage.getItem("pivan.kanban-filters")).toContain('"taskAgeFilter":"3d"');
    });
  });

  it("explains when the age filter hides every matching card", () => {
    const workspace = makePivanWorkspaceWithTasks([
      makeTaskSummary({
        id: "T0001",
        slug: "old-task",
        statusText: "✅ Done",
        terminalAt: "2000-01-01T00:00:00Z",
      }),
    ]);

    renderBoardWithEditorToolbar({
      workspace,
      selectedTaskPath: null,
      onOpenTask,
      onOpenArtifact,
    });

    expect(screen.getByRole("status")).toHaveTextContent(
      "Terminal age is limited to Last 7 days; choose Show all to include older or undated completed/cancelled tasks.",
    );
  });

  it("renders explicit kanban metadata and detail rail sections", () => {
    const workspace = makePivanWorkspaceWithTasks([
      makeTaskSummary({
        id: "T0141",
        slug: "metadata-parser",
        path: "/ws/epics/E0007/T0141-metadata-parser",
        statusText: "🟡 In progress",
        progressPercent: 20,
        goalText: "Make metadata easy to review from the detail rail.",
        whatsLeftText: "Phase 4 — Open PR and capture smoke evidence.",
        kanban: kanbanMetadata({
          allowedActions: ["Run focused tests"],
          forbiddenActions: ["Merge PR"],
          timeBudget: "45 min / $2",
          stopConditions: ["Guardrail fails"],
          lanePersona: "Integrator",
          scheduler: schedulerMetadata({
            runState: "running",
            runId: "workflow-1",
            attempt: 1,
            controller: "gui-kanban-one-click",
            taskPath: "/ws/epics/E0007/T0141-metadata-parser",
            version: null,
            piSession: "kanban-task-workflow-1 cockpit:7",
            piSessionName: null,
            piSessionPath: null,
            continuationOf: null,
            executionModel: "openai/gpt-5 (explicit Start override)",
            sessionCostUsd: null,
            started: "2026-06-03T19:50:00Z",
            deadline: "2026-06-03T20:20:00Z",
            lastHeartbeat: "2026-06-03T19:50:00Z",
            pauseRequested: null,
            stopRequested: null,
            stopReason: null,
            lastOutcome: "Pi RPC session started",
          }),
        }),
      }),
    ]);

    renderWorkspace(workspace);

    expect(screen.queryByLabelText("Kanban task detail")).toBeNull();
    const card = screen.getByText("metadata-parser").closest("article")!;
    expect(within(card).getByText("E0007")).toBeDefined();
    expect(within(card).queryByText("PR ready")).toBeNull();
    expect(within(card).queryByText("kanban.json")).toBeNull();
    expect(within(card).queryByText("Guardrails 1/2")).toBeNull();
    expect(within(card).queryByText(/Review explicit metadata\./)).toBeNull();
    expect(card.querySelector<HTMLButtonElement>(".kanban-card-main")!.title).toBe(
      "Open task details.",
    );

    fireEvent.click(within(card).getByText("Details"));
    const detail = screen.getByLabelText("Kanban task detail");
    const closeButton = within(detail).getByRole("button", { name: "Close Kanban detail" });
    const scrollRegion = within(detail).getByLabelText("Kanban task detail content");
    expect(closeButton.closest("header")?.className).toBe("kanban-detail-header");
    expect(scrollRegion.contains(closeButton)).toBe(false);
    expect(scrollRegion.classList.contains("kanban-detail-content-kanban")).toBe(true);
    expect(within(detail).getByText("Task brief")).toBeDefined();
    expect(
      within(detail).getByText("Make metadata easy to review from the detail rail."),
    ).toBeDefined();
    expect(within(detail).queryByText(/What's left:/)).toBeNull();
    expect(within(detail).queryByText(/Phase 4 — Open PR and capture smoke evidence\./)).toBeNull();
    expect(within(detail).queryByText(/Summary source:/)).toBeNull();
    const taskFilesHeading = within(detail).getByText("Task files");
    const nextStepHeading = within(detail).getByText("General info");
    expect(
      Boolean(
        taskFilesHeading.compareDocumentPosition(nextStepHeading) &
        Node.DOCUMENT_POSITION_FOLLOWING,
      ),
    ).toBe(true);
    expect(nextStepHeading.closest("section")).toHaveTextContent("Review explicit metadata.");
    expect(within(detail).queryByText(/PR \/ CI \/ review state/)).toBeNull();
    for (const label of ["PR", "CI", "Review state"]) {
      expect(within(detail).queryByText(label, { selector: "dt" })).toBeNull();
    }
    const prEvidence = within(detail).getByLabelText("Repository PR and CI evidence");
    expect(within(prEvidence).getAllByRole("listitem")).toHaveLength(1);
    expect(prEvidence.textContent).toContain(
      "repohub-gui · #1: #1 · review open · CI Not recorded",
    );
    const executionModelField = within(detail)
      .getByText("Execution model")
      .closest(".kanban-detail-field") as HTMLElement;
    expect(executionModelField.parentElement).toHaveClass("kanban-detail-model-pair");
    expect(within(executionModelField.parentElement!).getByText("Planner model")).toBeDefined();
    const indicatorGroup = detail.querySelector(
      ".kanban-detail-indicator-group",
    ) as HTMLElement | null;
    expect(indicatorGroup).toBeTruthy();
    expect(detail.querySelectorAll(".kanban-detail-indicator-group")).toHaveLength(1);
    expect(indicatorGroup!.closest("section")).toBe(detail.querySelector(".kanban-task-brief"));
    expect(
      nextStepHeading.closest("section")!.querySelector(".kanban-detail-indicator-group"),
    ).toBeNull();
    expect(indicatorGroup!.closest("dl")).toBe(
      detail.querySelector(".kanban-detail-status-grid")!.nextElementSibling,
    );
    expect(Array.from(indicatorGroup!.querySelectorAll("dt")).map((el) => el.textContent)).toEqual([
      "Planning cost",
      "Implementation cost",
      "Execution time",
    ]);
    expect(
      within(indicatorGroup!).getByText("Execution time").nextElementSibling,
    ).toBeEmptyDOMElement();
    expect(within(detail).queryByText("Run state", { selector: "dt" })).toBeNull();
    expect(indicatorGroup!.textContent).toContain("not recorded");
    expect(executionModelField.closest(".kanban-detail-indicator-group")).toBeNull();
    expect(within(detail).getByText("openai/gpt-5")).toBeDefined();
    expect(
      within(detail).getByText("Planner model", { selector: "dt" }).nextElementSibling?.textContent,
    ).toBe("Unknown");
    expect(within(detail).queryByText("openai/gpt-5 (explicit Start override)")).toBeNull();
    expect(within(detail).queryByText("Substate")).toBeNull();
    expect(within(detail).queryByText("Guardrails and blockers")).toBeNull();
    const workspaceContextHeading = within(detail).getByText("Workspace context");
    expect(
      Boolean(
        nextStepHeading.compareDocumentPosition(workspaceContextHeading) &
        Node.DOCUMENT_POSITION_FOLLOWING,
      ),
    ).toBe(true);
    expect(within(detail).getByLabelText("Workspace context indicators")).toBeDefined();
    expect(within(detail).getByText("Review and branch context")).toBeDefined();
    expect(within(detail).getByLabelText("Repository branch context")).toBeDefined();
    expect(within(detail).getByText(/base origin\/main · feature e0007-test/)).toBeDefined();
    expect(within(detail).queryByText("Dirty state")).toBeNull();
    expect(within(detail).queryByText("Advanced branch diagnostics")).toBeNull();
    expect(within(detail).queryByText("Deploy target")).toBeNull();
    expect(within(detail).queryByText("Target confidence")).toBeNull();
    expect(within(detail).getByText("Task files")).toBeDefined();
    expect(within(detail).getByRole("button", { name: "Checklist" })).toBeDefined();
    expect(within(detail).getByRole("button", { name: "Plan" })).toBeDefined();
    expect(within(detail).getByRole("button", { name: "Trace" })).toBeDefined();
    expect(within(detail).getByRole("button", { name: "kanban.json" })).toBeDefined();
    expect(within(detail).queryByRole("button", { name: "Open cockpit" })).toBeNull();
    expect(within(detail).queryByRole("button", { name: "Start workflow" })).toBeNull();
    expect(within(detail).queryByRole("button", { name: "Start dispatcher run" })).toBeNull();
    expect(within(detail).queryByText("Advanced policy and scheduler metadata")).toBeNull();
    expect(within(detail).queryByText("Policy/debug summary")).toBeNull();
    expect(within(detail).queryByText("Debug: full merged policy lists")).toBeNull();
    expect(within(detail).queryByText("Task-specific allowed actions")).toBeNull();
    expect(within(detail).getByText("Raw transitions and warnings")).toBeDefined();
    expect(within(detail).queryByText("Resume prompt")).toBeNull();
    expect(within(detail).getByText("Trace entry 19:50.")).toBeDefined();
    expect(within(detail).getByText(/feature e0007-test/)).toBeDefined();
    const rawSummary = within(detail).getByText("Raw transitions and warnings");
    expect(rawSummary.closest("details")!.open).toBe(false);
    const transition = within(detail).getByText(
      "2026-06-03T19:50:00Z — Validation → Delivery — Ready for review.",
    );
    expect(transition).not.toBeVisible();
    fireEvent.click(rawSummary);
    expect(transition).toBeVisible();
  });

  it("renders Tech Spec button in Task files when task has tech-spec.md", () => {
    const workspace = makePivanWorkspaceWithTasks([
      makeTaskSummary({
        id: "T0653",
        slug: "task-card-tech-spec-file-button",
        path: "/ws/epics/E0007/T0653-task-card-tech-spec-file-button",
        hasTechSpec: true,
        statusText: "🟡 In progress",
        progressText: "50%",
        progressPercent: 50,
      }),
    ]);

    renderWorkspace(workspace);

    const card = screen.getByText("task-card-tech-spec-file-button").closest("article")!;
    fireEvent.click(within(card).getByText("Details"));
    const detail = screen.getByLabelText("Kanban task detail");
    expect(within(detail).getByRole("button", { name: "Tech Spec" })).toBeDefined();
    expect(within(detail).getByRole("button", { name: "Checklist" })).toBeDefined();
    expect(within(detail).getByRole("button", { name: "Plan" })).toBeDefined();
    expect(within(detail).getByRole("button", { name: "Trace" })).toBeDefined();
  });

  it("opens tech-spec.md artifact when Tech Spec button is clicked", () => {
    const freshOnOpenArtifact = vi.fn();
    const workspace = makePivanWorkspaceWithTasks([
      makeTaskSummary({
        id: "T0653",
        slug: "task-card-tech-spec-file-button",
        path: "/ws/epics/E0007/T0653-task-card-tech-spec-file-button",
        hasTechSpec: true,
        statusText: "🟡 In progress",
        progressText: "50%",
        progressPercent: 50,
      }),
    ]);

    renderWithProviders(
      <KanbanBoardPane
        workspace={workspace}
        selectedTaskPath={null}
        onOpenTask={onOpenTask}
        onOpenArtifact={freshOnOpenArtifact}
      />,
    );

    const card = screen.getByText("task-card-tech-spec-file-button").closest("article")!;
    fireEvent.click(within(card).getByText("Details"));
    const detail = screen.getByLabelText("Kanban task detail");
    fireEvent.click(within(detail).getByRole("button", { name: "Tech Spec" }));
    expect(freshOnOpenArtifact).toHaveBeenCalledWith(
      expect.objectContaining({ path: "/ws/epics/E0007/T0653-task-card-tech-spec-file-button" }),
      "tech-spec.md",
    );
  });

  it.each([
    ["✅ Done", "2026-07-21T10:00:00Z", "2 h"],
    ["🟡 In progress", "2026-07-21T10:00:00Z", ""],
    ["✅ Done", null, ""],
    ["✅ Done", "invalid", ""],
  ])("shows completed execution time in Kanban: %s / %s", (statusText, start, expected) => {
    localStorage.setItem("pivan.kanban-filters", JSON.stringify({ taskAgeFilter: "all" }));
    const task = makeTaskSummary({
      slug: "execution-time-fixture",
      statusText,
      completedAt: "2026-07-21T12:00:00Z",
      kanban: kanbanMetadata({
        implementationStartedAt: start,
        scheduler: schedulerMetadata({ runState: "succeeded" }),
      }),
    });
    renderWorkspace(makePivanWorkspaceWithTasks([task]));
    const card = screen.getByText("execution-time-fixture").closest("article")!;
    fireEvent.click(within(card).getByText("Details"));
    const detail = screen.getByLabelText("Kanban task detail");
    expect(within(detail).getByText("Execution time").nextElementSibling?.textContent).toBe(
      expected,
    );
  });

  it("surfaces completed multi-repo PR and CI evidence in a dedicated Details section", async () => {
    localStorage.setItem("pivan.kanban-filters", JSON.stringify({ taskAgeFilter: "all" }));
    const task = makeTaskSummary({
      id: "T0643",
      slug: "scaffold-first-workspace-sync-flow",
      path: "/ws/epics/E0007/T0643-scaffold-first-workspace-sync-flow",
      statusText: "✅ Done",
      progressText: "100%",
      progressPercent: 100,
      goalText: "Codify scaffold-first workspace sync flow.",
      kanban: kanbanMetadata({
        modeType: "Dispatcher-managed",
        autonomyLevel: "A3",
        currentLane: "Done",
        substate: "Complete",
        handoffNextAction: "Task closed; no further action.",
        handoffEvidence: "PRs merged, validation/smoke recorded, and post-merge CI passed.",
        repositories: [
          {
            name: "repohub-gui",
            baseBranch: "main",
            featureBranch: "t0643-scaffold-first-workspace-sync-flow",
            deployTarget: null,
            pullRequests: [
              {
                number: 521,
                url: "https://github.com/example-org/repohub-gui/pull/521",
                state: "MERGED",
                ci: "passed",
                taskLink: "/ws/epics/E0008/T0049-another task/checklist.md",
              },
            ],
          },
          {
            name: "km-repo-tasks",
            baseBranch: "main",
            featureBranch: "T0643-scaffold-first-workspace-sync-flow",
            deployTarget: null,
            pullRequests: [
              {
                number: 157,
                url: "https://github.com/example-org/km-repo-tasks/pull/157",
                state: "MERGED",
                ci: "none",
                taskLink: "/ws/epics/E0007/T0643-scaffold-first-workspace-sync-flow/checklist.md",
              },
            ],
          },
        ],
      }),
    });
    const workspace = makePivanWorkspaceWithTasks([task]);

    renderWithProviders(
      <KanbanBoardPane
        workspace={workspace}
        selectedTaskPath={null}
        onOpenTask={onOpenTask}
        onOpenArtifact={onOpenArtifact}
      />,
    );

    const card = screen.getByText("scaffold-first-workspace-sync-flow").closest("article")!;
    fireEvent.click(within(card).getByText("Details"));
    const detail = screen.getByLabelText("Kanban task detail");
    const evidenceSection = within(detail).getByRole("region", { name: "PR/CI section" });
    expect(within(detail).getAllByRole("region", { name: "PR/CI section" })).toHaveLength(1);
    expect(within(evidenceSection).getByRole("heading", { name: "PR/CI" })).toBeDefined();
    const evidenceList = within(evidenceSection).getByLabelText("Repository PR and CI evidence");
    expect(evidenceList.textContent).toContain(
      "repohub-gui · #521: https://github.com/example-org/repohub-gui/pull/521 · review MERGED · CI passed",
    );
    expect(evidenceList.textContent).toContain(
      "km-repo-tasks · #157: https://github.com/example-org/km-repo-tasks/pull/157 · review MERGED · CI none",
    );
    expect(
      within(evidenceList).getByRole("link", {
        name: "https://github.com/example-org/repohub-gui/pull/521",
      }),
    ).toHaveAttribute("href", "https://github.com/example-org/repohub-gui/pull/521");
    expect(
      within(evidenceList).getByRole("link", {
        name: "https://github.com/example-org/km-repo-tasks/pull/157",
      }),
    ).toHaveAttribute("href", "https://github.com/example-org/km-repo-tasks/pull/157");
    expect(
      within(detail).getByText("Current lane").closest(".kanban-detail-field")?.textContent,
    ).toContain("Done");
    expect(within(evidenceList).getAllByRole("listitem")).toHaveLength(2);
    expect(
      within(detail).getAllByRole("link", {
        name: "https://github.com/example-org/repohub-gui/pull/521",
      }),
    ).toHaveLength(1);
    expect(within(detail).queryByLabelText("Pull request CI states")).toBeNull();
    expect(
      within(evidenceList).queryByRole("link", {
        name: "/ws/epics/E0008/T0049-another task/checklist.md",
      }),
    ).toBeNull();
    expect(evidenceList).not.toHaveTextContent("task link");
    fireEvent.click(within(detail).getByRole("button", { name: "Checklist" }));
    expect(onOpenArtifact).toHaveBeenCalledWith(workspace.epics[0].tasks[0], "checklist.md");
  });

  it("renders a placeholder execution model for legacy scheduler metadata", () => {
    const workspace = makePivanWorkspaceWithTasks([
      makeTaskSummary({
        id: "T0142",
        slug: "legacy-model-metadata",
        path: "/ws/epics/E0007/T0142-legacy-model-metadata",
        statusText: "🟡 In progress",
        kanban: kanbanMetadata({
          scheduler: schedulerMetadata({
            runState: "running",
            runId: "workflow-legacy",
            attempt: 1,
            controller: "gui-kanban-one-click",
            taskPath: "/ws/epics/E0007/T0142-legacy-model-metadata",
            version: null,
            piSession: "kanban-task-workflow-legacy cockpit:7",
            piSessionName: null,
            piSessionPath: null,
            continuationOf: null,
            executionModel: null,
            sessionCostUsd: null,
            started: "2026-06-03T19:50:00Z",
            deadline: "2026-06-03T20:20:00Z",
            lastHeartbeat: "2026-06-03T19:50:00Z",
            pauseRequested: null,
            stopRequested: null,
            stopReason: null,
            lastOutcome: "Pi RPC session started",
          }),
        }),
      }),
    ]);

    renderWorkspace(workspace);

    fireEvent.click(screen.getByText("Details"));
    const detail = screen.getByLabelText("Kanban task detail");
    const executionModelField = within(detail)
      .getByText("Execution model")
      .closest(".kanban-detail-field") as HTMLElement;
    expect(within(executionModelField).getByText("Unknown")).toBeDefined();
  });

  it("starts one task session for an existing eligible card", () => {
    const workflowTask = makeTaskSummary({
      id: "T0157",
      slug: "start-workflow",
      path: "/ws/epics/E0007/T0157-start-workflow",
      statusText: "🟡 Not started",
      progressPercent: 0,
    });
    const workspace = makePivanWorkspaceWithTasks([workflowTask]);

    renderWithProviders(
      <KanbanBoardPane
        workspace={workspace}
        selectedTaskPath={null}
        onOpenTask={onOpenTask}
        onOpenArtifact={onOpenArtifact}
        onStartDispatcher={onStartDispatcher}
      />,
    );

    const card = screen.getByText("start-workflow").closest("article")!;
    expect(within(card).queryByRole("button", { name: "Start workflow" })).toBeNull();
    expect(within(card).getByRole("button", { name: "Start task" })).toBeEnabled();
    fireEvent.click(within(card).getByRole("button", { name: "Start task" }));

    const dialog = screen.getByLabelText("Kanban start task confirmation");
    expect(within(dialog).getByText("Start T0157")).toBeDefined();
    expect(within(dialog).getByLabelText(/QA manual smoke confirmation/)).not.toBeChecked();
    expect(within(dialog).getByLabelText(/Review\/PR approval before merge/)).not.toBeChecked();
    expect(onStartDispatcher).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(onStartDispatcher).not.toHaveBeenCalled();
    expect(onStartWorkflow).not.toHaveBeenCalled();
    expect(screen.queryByLabelText("Kanban start workflow form")).toBeNull();
    expect(screen.queryByLabelText("Kanban start task confirmation")).toBeNull();
  });

  it("protects the connected eligibility → confirmation → cancel story and rejected cards without state mutation", async () => {
    // Real board/card policy, confirmation wiring, selectors and Redux reducers.
    // External model/settings services are replaced above. Confirmed launch is outside
    // this story: cancellation/rejection must never reach its callback.
    const eligible = makeTaskSummary({
      slug: "eligibility-anchor",
      taskCreationState: "finalized",
      statusText: "🟡 Not started",
      kanban: makeKanbanMetadata({ currentLane: "Intake", scheduler: null }),
    });
    const creating = makeTaskSummary({
      id: "T0002",
      slug: "creating-anchor",
      path: "/ws/epics/E0001/T0002-creating",
      taskCreationState: "creating",
      statusText: "🟡 Not started",
      kanban: eligible.kanban,
    });
    const blocked = makeTaskSummary({
      id: "T0003",
      slug: "blocked-anchor",
      path: "/ws/epics/E0001/T0003-blocked",
      taskCreationState: "finalized",
      statusText: "🔴 Blocked",
      kanban: eligible.kanban,
    });
    const workspace = makePivanWorkspaceWithTasks([eligible, creating, blocked]);
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));
    seedModelContext(store);
    const before = store.getState();
    renderWithProviders(
      <KanbanBoardPane
        workspace={workspace}
        selectedTaskPath={null}
        onOpenTask={onOpenTask}
        onOpenArtifact={onOpenArtifact}
        onStartDispatcher={onStartDispatcher}
      />,
      { store },
    );
    const card = screen.getByText("eligibility-anchor").closest("article")!;
    expect(within(card).getByRole("button", { name: "Start task" })).toBeEnabled();
    fireEvent.click(within(card).getByRole("button", { name: "Start task" }));
    const dialog = screen.getByLabelText("Kanban start task confirmation");
    expect(within(dialog).getByText(`Start ${eligible.id}`)).toBeDefined();
    expect(onStartDispatcher).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(screen.queryByLabelText("Kanban start task confirmation")).toBeNull(),
    );
    // Creating stubs are intentionally filtered by the production board projection.
    expect(screen.queryByText("creating-anchor")).toBeNull();
    const rejected = screen.getByText("blocked-anchor").closest("article")!;
    expect(within(rejected).getByRole("button", { name: "Start task" })).toBeEnabled();
    expect(onStartDispatcher).not.toHaveBeenCalled();
    expect(onOpenTask).not.toHaveBeenCalled();
    expect(store.getState()).toEqual(before);
    expect(store.getState().workspace.summary).toEqual(workspace);
    expect(store.getState().selection).toEqual(before.selection);
    expect(store.getState().harness.liveCockpitSessionId).toBe(before.harness.liveCockpitSessionId);
  });

  it("loads optional Start dialog model/thinking choices and submits selected overrides", async () => {
    const dispatchableTask = makeTaskSummary({
      id: "T0292",
      slug: "model-thinking-overrides",
      path: "/ws/epics/E0007/T0292-model-thinking-overrides",
      statusText: "🟡 In progress",
      progressPercent: 20,
      kanban: kanbanMetadata({
        modeType: "Dispatcher-managed",
        currentLane: "Coding",
        substate: "Ready",
      }),
    });
    const workspace = makePivanWorkspaceWithTasks([dispatchableTask]);

    renderWithProviders(
      <KanbanBoardPane
        workspace={workspace}
        selectedTaskPath={null}
        onOpenTask={onOpenTask}
        onOpenArtifact={onOpenArtifact}
        onStartDispatcher={onStartDispatcher}
      />,
    );

    const card = screen.getByText("model-thinking-overrides").closest("article")!;
    fireEvent.click(within(card).getByRole("button", { name: "Start task" }));
    const dialog = screen.getByLabelText("Kanban start task confirmation");

    await waitFor(() => expect(within(dialog).getByText(/No override is selected/)).toBeDefined());
    fireEvent.click(within(dialog).getByRole("button", { name: "Choose model override" }));
    const picker = screen.getByRole("dialog", { name: "Choose Kanban Start Model" });
    fireEvent.change(within(picker).getByPlaceholderText("Filter models..."), {
      target: { value: "gpt" },
    });
    fireEvent.click(within(picker).getByText("openai/gpt-5"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Choose thinking override" }));
    const thinkingPicker = screen.getByRole("dialog", { name: "Choose Kanban Start Thinking" });
    fireEvent.click(within(thinkingPicker).getByText("high"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Start task" }));

    await waitFor(() =>
      expect(onStartDispatcher).toHaveBeenCalledWith(
        dispatchableTask,
        { qaManualSmoke: false, reviewPr: false, deployRelease: false },
        { model: { provider: "openai", id: "gpt-5" }, thinkingLevel: "high" },
      ),
    );
  });

  it("keeps Start available with defaults when model/settings choices cannot load", async () => {
    vi.mocked(piRpcGetAvailableModelsSnapshot).mockRejectedValueOnce(new Error("pi unavailable"));
    vi.mocked(piRpcGetSettingsSnapshot).mockRejectedValueOnce(new Error("settings missing"));
    const dispatchableTask = makeTaskSummary({
      id: "T0293",
      slug: "choice-fallback",
      path: "/ws/epics/E0007/T0293-choice-fallback",
      statusText: "🟡 In progress",
      progressPercent: 20,
      kanban: kanbanMetadata({
        modeType: "Dispatcher-managed",
        currentLane: "Coding",
        substate: "Ready",
      }),
    });
    const workspace = makePivanWorkspaceWithTasks([dispatchableTask]);

    renderWithProviders(
      <KanbanBoardPane
        workspace={workspace}
        selectedTaskPath={null}
        onOpenTask={onOpenTask}
        onOpenArtifact={onOpenArtifact}
        onStartDispatcher={onStartDispatcher}
      />,
    );

    const card = screen.getByText("choice-fallback").closest("article")!;
    fireEvent.click(within(card).getByRole("button", { name: "Start task" }));
    const dialog = screen.getByLabelText("Kanban start task confirmation");

    await waitFor(() =>
      expect(within(dialog).getByText(/Model choices unavailable/)).toBeDefined(),
    );
    expectEmptyPicker(dialog);
    const thinkingButton = within(dialog).getByRole("button", { name: "Choose thinking override" });
    expect(thinkingButton).toBeDisabled();
    expect(within(dialog).getByText(/Choose a model override first/)).toBeDefined();
    fireEvent.click(within(dialog).getByRole("button", { name: "Start task" }));

    await waitFor(() =>
      expect(onStartDispatcher).toHaveBeenCalledWith(dispatchableTask, {
        qaManualSmoke: false,
        reviewPr: false,
        deployRelease: false,
      }),
    );
  });

  it("shows a clear initialized-workflow next action without false failure state", () => {
    const initializedTask = makeTaskSummary({
      id: "T0161",
      slug: "ci-cargo-udeps-stabilization",
      path: "/ws/epics/E0007/T0161-ci-cargo-udeps-stabilization",
      statusText: "🟡 Not started",
      progressPercent: 0,
      kanban: kanbanMetadata({
        modeType: "Dispatcher-managed",
        autonomyLevel: "A1",
        currentLane: "Intake",
        substate: "Ready",
        handoffNextAction:
          "Start T0161 by reading checklist.md, plan.md, trace.md, and kanban.json.",
        forbiddenActions:
          "create new task records; hidden board state; merge; deploy; protected branch changes; bypass failed guardrails".split(
            "; ",
          ),
        stopConditions:
          "unclear scope; unsafe branch state; failed validation needing judgment; operator approval required".split(
            "; ",
          ),
        scheduler: schedulerMetadata({
          runState: "idle",
          runId: null,
          attempt: 0,
          controller: "workflow-not-dispatched",
          piSession: "kanban-dispatcher-workflow-1 cockpit:7",
          started: null,
          deadline: null,
          lastHeartbeat: null,
          pauseRequested: false,
          stopRequested: false,
          stopReason: "none",
          lastOutcome: "Start workflow initialized",
        }),
        guardrails: [],
      }),
    });
    const workspace = makePivanWorkspaceWithTasks([initializedTask]);

    renderWithProviders(
      <KanbanBoardPane
        workspace={workspace}
        selectedTaskPath={null}
        onOpenTask={onOpenTask}
        onOpenArtifact={onOpenArtifact}
        onStartDispatcher={onStartDispatcher}
      />,
    );

    const card = screen.getByText("ci-cargo-udeps-stabilization").closest("article")!;
    expect(within(card).queryByText("QA failed")).toBeNull();
    expect(screen.getByLabelText("Intake lane")).toContainElement(card);
    expect(within(card).getByTitle("Open task details.")).toBeDefined();
    expect(within(card).queryByRole("button", { name: "Start workflow" })).toBeNull();
    expect(within(card).queryByRole("button", { name: "Start dispatcher run" })).toBeNull();
    expect(within(card).getByRole("button", { name: "Start task" })).toBeEnabled();

    fireEvent.click(within(card).getByText("Details"));
    const detail = screen.getByLabelText("Kanban task detail");
    expect(within(detail).queryByText("QA failed")).toBeNull();
    expect(within(detail).queryByRole("button", { name: "Start workflow" })).toBeNull();
    expect(within(detail).queryByRole("button", { name: "Start dispatcher run" })).toBeNull();
    expect(within(detail).queryByRole("button", { name: "Start task" })).toBeNull();
    expect(within(detail).queryByText("Advanced policy and scheduler metadata")).toBeNull();
    expect(within(detail).getByText("Raw transitions and warnings")).toBeDefined();
    expect(within(detail).getByText(/kanban-dispatcher-workflow-1 cockpit:7/)).toBeDefined();
  });

  it("shows Start task for guided Create planning-cost-only Intake metadata", () => {
    const planningCostTask = makeTaskSummary({
      id: "T0121",
      slug: "guided-create-planning-cost-startable",
      path: "/ws/epics/E0007/T0121-guided-create-planning-cost-startable",
      statusText: "🟡 Not started",
      progressPercent: 0,
      taskCreationState: "finalized",
      kanban: makeKanbanMetadata({
        modeType: "Dispatcher-managed",
        autonomyLevel: "A3",
        currentLane: "Intake",
        substate: "Ready",
        hitlGates: { qaManualSmoke: false, reviewPr: false, deployRelease: false },
        repositories: [],
        transitions: [],
        scheduler: null,
        planningSessionCostUsd: 1.207881,
      }),
    });
    const workspace = makePivanWorkspaceWithTasks([planningCostTask]);

    renderWithProviders(
      <KanbanBoardPane
        workspace={workspace}
        selectedTaskPath={null}
        onOpenTask={onOpenTask}
        onOpenArtifact={onOpenArtifact}
        onStartDispatcher={onStartDispatcher}
      />,
    );

    const card = screen.getByText("guided-create-planning-cost-startable").closest("article")!;
    expect(screen.getByLabelText("Intake lane")).toContainElement(card);
    expect(within(card).getByTitle("Open task details.")).toBeDefined();
    expect(within(card).getByRole("button", { name: "Start task" })).toBeEnabled();

    fireEvent.click(within(card).getByText("Details"));
    const detail = screen.getByLabelText("Kanban task detail");
    expect(within(detail).getByText("$1.21")).toBeDefined();
    expect(within(detail).queryByRole("button", { name: "Start task" })).toBeNull();
  });

  it("does not force-open the detail rail after starting from a closed board path", async () => {
    const dispatchableTask = makeTaskSummary({
      id: "T0258",
      slug: "no-detail-auto-open",
      path: "/ws/epics/E0007/T0258-no-detail-auto-open",
      statusText: "🟡 In progress",
      progressPercent: 50,
      kanban: kanbanMetadata({
        modeType: "Dispatcher-managed",
        currentLane: "Coding",
        substate: "Ready",
      }),
    });
    const workspace = makePivanWorkspaceWithTasks([dispatchableTask]);

    renderWithProviders(
      <KanbanBoardPane
        workspace={workspace}
        selectedTaskPath={null}
        onOpenTask={onOpenTask}
        onOpenArtifact={onOpenArtifact}
        onStartDispatcher={onStartDispatcher}
      />,
    );

    expect(screen.queryByLabelText("Kanban task detail")).toBeNull();
    const card = screen.getByText("no-detail-auto-open").closest("article")!;
    fireEvent.click(within(card).getByRole("button", { name: "Start task" }));
    const dialog = screen.getByLabelText("Kanban start task confirmation");
    fireEvent.click(within(dialog).getByRole("button", { name: "Start task" }));

    await waitFor(() =>
      expect(onStartDispatcher).toHaveBeenCalledWith(dispatchableTask, {
        qaManualSmoke: false,
        reviewPr: false,
        deployRelease: false,
      }),
    );
    await waitFor(() =>
      expect(screen.queryByLabelText("Kanban start task confirmation")).toBeNull(),
    );
    expect(screen.queryByLabelText("Kanban task detail")).toBeNull();
  });

  it("preserves an already-open detail rail instead of retargeting it after starting another card", async () => {
    const openDetailTask = makeTaskSummary({
      id: "T0250",
      slug: "open-detail-task",
      path: "/ws/epics/E0007/T0250-open-detail-task",
      statusText: "🟡 In progress",
      progressPercent: 50,
    });
    const dispatchableTask = makeTaskSummary({
      id: "T0258",
      slug: "no-detail-auto-open",
      path: "/ws/epics/E0007/T0258-no-detail-auto-open",
      statusText: "🟡 In progress",
      progressPercent: 50,
      kanban: kanbanMetadata({
        modeType: "Dispatcher-managed",
        currentLane: "Coding",
        substate: "Ready",
      }),
    });
    const workspace = makePivanWorkspaceWithTasks([openDetailTask, dispatchableTask]);

    renderWithProviders(
      <KanbanBoardPane
        workspace={workspace}
        selectedTaskPath={null}
        onOpenTask={onOpenTask}
        onOpenArtifact={onOpenArtifact}
        onStartDispatcher={onStartDispatcher}
      />,
    );

    fireEvent.click(
      within(screen.getByText("open-detail-task").closest("article")!).getByText("Details"),
    );
    expect(screen.getByLabelText("Kanban task detail").textContent).toContain("open-detail-task");

    const dispatchableCard = screen.getByText("no-detail-auto-open").closest("article")!;
    fireEvent.click(within(dispatchableCard).getByRole("button", { name: "Start task" }));
    const dialog = screen.getByLabelText("Kanban start task confirmation");
    fireEvent.click(within(dialog).getByRole("button", { name: "Start task" }));

    await waitFor(() =>
      expect(onStartDispatcher).toHaveBeenCalledWith(dispatchableTask, {
        qaManualSmoke: false,
        reviewPr: false,
        deployRelease: false,
      }),
    );
    const detail = screen.getByLabelText("Kanban task detail");
    expect(detail.textContent).toContain("open-detail-task");
    expect(detail.textContent).not.toContain("no-detail-auto-open");
  });

  it("does not reopen the detail rail when resume finishes after the rail was closed", async () => {
    let resolveResume!: () => void;
    const delayedResumeDispatcher = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveResume = resolve;
        }),
    );
    const interruptedTask = makeTaskSummary({
      id: "T0170",
      slug: "kanban-pi-session-traceability-resume",
      path: "/ws/epics/E0007/T0170-kanban-pi-session-traceability-resume",
      statusText: "🟡 In progress",
      progressPercent: 60,
      kanban: kanbanMetadata({
        modeType: "Dispatcher-managed",
        currentLane: "Coding",
        substate: "Running",
        scheduler: schedulerMetadata({
          runState: "running",
          runId: "workflow-1",
          attempt: 1,
          controller: "gui-kanban-one-click",
          piSession: "kanban-task-workflow-1 cockpit:7",
          started: "2026-06-05 10:15",
          deadline: "2026-06-05 10:45",
          lastHeartbeat: "2026-06-05 10:20",
          pauseRequested: false,
          stopRequested: false,
          stopReason: "none",
          lastOutcome: "Pi RPC session started",
          piSessionPath: "/Users/test/.pi/agent/sessions/workflow-1.jsonl",
        }),
      }),
    });
    const workspace = makePivanWorkspaceWithTasks([interruptedTask]);

    renderWithProviders(
      <KanbanBoardPane
        workspace={workspace}
        selectedTaskPath={null}
        onOpenTask={onOpenTask}
        onOpenArtifact={onOpenArtifact}
        onResumeDispatcher={delayedResumeDispatcher}
        liveCockpitSessionIds={[]}
      />,
    );

    const card = screen.getByText("kanban-pi-session-traceability-resume").closest("article")!;
    await waitFor(() => expect(within(card).getByText("resume available")).toBeDefined());
    fireEvent.click(within(card).getByText("Details"));
    const detail = screen.getByLabelText("Kanban task detail");
    await waitFor(() =>
      expect(within(detail).getByRole("button", { name: "Resume task run" })).toBeEnabled(),
    );
    fireEvent.click(within(detail).getByRole("button", { name: "Resume task run" }));
    expect(delayedResumeDispatcher).toHaveBeenCalledWith(interruptedTask);

    fireEvent.click(within(detail).getByRole("button", { name: "Close Kanban detail" }));
    expect(screen.queryByLabelText("Kanban task detail")).toBeNull();

    resolveResume();
    await waitFor(() => expect(screen.queryByLabelText("Kanban task detail")).toBeNull());
  });

  it("starts a single-card dispatcher run for an eligible card", () => {
    const dispatchableTask = makeTaskSummary({
      id: "T0148",
      slug: "pi-rpc-scheduler-poc",
      path: "/ws/epics/E0007/T0148-pi-rpc-scheduler-poc",
      statusText: "🟡 In progress",
      progressPercent: 50,
      kanban: kanbanMetadata({
        modeType: "Dispatcher-managed",
        currentLane: "Coding",
        substate: "Ready",
      }),
    });
    const workspace = makePivanWorkspaceWithTasks([dispatchableTask]);

    renderWithProviders(
      <KanbanBoardPane
        workspace={workspace}
        selectedTaskPath={null}
        onOpenTask={onOpenTask}
        onOpenArtifact={onOpenArtifact}
        onStartDispatcher={onStartDispatcher}
      />,
    );

    const card = screen.getByText("pi-rpc-scheduler-poc").closest("article")!;
    expect(within(card).queryByRole("button", { name: "Run Pi" })).toBeNull();
    fireEvent.click(within(card).getByText("Details"));
    const detail = screen.getByLabelText("Kanban task detail");
    expect(within(detail).queryByRole("button", { name: "Start task" })).toBeNull();

    fireEvent.click(within(card).getByRole("button", { name: "Start task" }));
    const dialog = screen.getByLabelText("Kanban start task confirmation");
    fireEvent.click(within(dialog).getByLabelText(/QA manual smoke confirmation/));
    fireEvent.click(within(dialog).getByLabelText(/Review\/PR approval before merge/));
    fireEvent.click(within(dialog).getByLabelText(/Deploy\/release approval/));
    fireEvent.click(within(dialog).getByRole("button", { name: "Start task" }));
    expect(onStartDispatcher).toHaveBeenCalledWith(dispatchableTask, {
      qaManualSmoke: true,
      reviewPr: true,
      deployRelease: true,
    });
  });

  it.each(["cold", "ended tab", "reused cockpit ID"])(
    "resolves a succeeded-unfinalized run on %s without interruption prose",
    async (scenario) => {
      const store = createTestStore();
      if (scenario !== "cold")
        store.dispatch(
          piRpcSessionRegistered({
            cockpitSessionId: 7,
            rpcSessionId: scenario === "reused cockpit ID" ? "unrelated-rpc" : "recorded-rpc",
          }),
        );
      const unfinished = makeTaskSummary({
        slug: "unfinished-success",
        statusText: "🟡 In progress",
        kanban: kanbanMetadata({
          currentLane: "Review/PR",
          substate: "Done evidence pending",
          handoffResumePrompt: null,
          scheduler: schedulerMetadata({
            runState: "succeeded",
            piSession: "recorded-rpc cockpit:7",
            piSessionPath: "/fixture/succeeded.jsonl",
          }),
        }),
      });
      renderWithProviders(
        <KanbanBoardPane
          workspace={makePivanWorkspaceWithTasks([unfinished])}
          selectedTaskPath={null}
          onOpenTask={onOpenTask}
          onOpenArtifact={onOpenArtifact}
          onResumeDispatcher={onResumeDispatcher}
          liveCockpitSessionIds={scenario === "reused cockpit ID" ? [7] : []}
        />,
        { store },
      );
      await waitFor(() =>
        expect(piRpcResolveSessionPath).toHaveBeenCalledWith("/fixture/succeeded.jsonl"),
      );
      const card = screen.getByText("unfinished-success").closest("article")!;
      await waitFor(() => expect(within(card).getByText("resume available")).toBeDefined());
      expect(onResumeDispatcher).not.toHaveBeenCalled();
      fireEvent.click(within(card).getByText("Details"));
      const detail = screen.getByLabelText("Kanban task detail");
      expect(within(detail).getByRole("button", { name: "Resume task run" })).toBeEnabled();
      fireEvent.click(within(detail).getByRole("button", { name: "Resume task run" }));
      expect(onResumeDispatcher).toHaveBeenCalledExactlyOnceWith(unfinished);
    },
  );

  it.each(["blocked QA", "closed running", "succeeded unfinished"])(
    "offers card Resume instead of Start for %s without opening Details",
    async (scenario) => {
      const task = makeTaskSummary({
        slug: "card-continuation",
        statusText: "🟡 In progress",
        kanban: kanbanMetadata({
          modeType: "Dispatcher-managed",
          currentLane: scenario === "closed running" ? "Coding" : "Review/PR",
          substate: scenario === "blocked QA" ? "QA failed" : "Done evidence pending",
          scheduler: schedulerMetadata({
            runState:
              scenario === "blocked QA"
                ? "blocked"
                : scenario === "closed running"
                  ? "running"
                  : "succeeded",
            piSession: "recorded-rpc cockpit:7",
            piSessionPath: "/fixture/card.jsonl",
          }),
        }),
      });
      renderWithProviders(
        <KanbanBoardPane
          workspace={makePivanWorkspaceWithTasks([task])}
          selectedTaskPath={null}
          onOpenTask={onOpenTask}
          onOpenArtifact={onOpenArtifact}
          onStartDispatcher={onStartDispatcher}
          onResumeDispatcher={onResumeDispatcher}
        />,
      );
      const card = screen.getByText("card-continuation").closest("article")!;
      await waitFor(() =>
        expect(within(card).getByRole("button", { name: "Resume task" })).toBeEnabled(),
      );
      expect(within(card).queryByRole("button", { name: "Start task" })).toBeNull();
      if (scenario === "blocked QA") {
        expect(within(card).getByText("blocked")).toBeDefined();
        expect(within(card).getByText("QA failed")).toBeDefined();
      }
      fireEvent.click(within(card).getByRole("button", { name: "Resume task" }));
      expect(onResumeDispatcher).toHaveBeenCalledExactlyOnceWith(task);
      expect(onStartDispatcher).not.toHaveBeenCalled();
      expect(onOpenTask).not.toHaveBeenCalled();
      expect(screen.queryByLabelText("Kanban task detail")).toBeNull();
      expect(screen.queryByRole("dialog")).toBeNull();
    },
  );

  it("keeps pending card Resume duplicate-safe and reports rejection with Details closed", async () => {
    let rejectResume!: (error: Error) => void;
    const resume = vi.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectResume = reject;
        }),
    );
    const task = makeTaskSummary({
      slug: "pending-card",
      kanban: kanbanMetadata({
        modeType: "Dispatcher-managed",
        scheduler: schedulerMetadata({
          runState: "blocked",
          piSession: "recorded-rpc cockpit:7",
          piSessionPath: "/fixture/card.jsonl",
        }),
      }),
    });
    renderWithProviders(
      <KanbanBoardPane
        workspace={makePivanWorkspaceWithTasks([task])}
        selectedTaskPath={null}
        onOpenTask={onOpenTask}
        onOpenArtifact={onOpenArtifact}
        onStartDispatcher={onStartDispatcher}
        onResumeDispatcher={resume}
      />,
    );
    const card = screen.getByText("pending-card").closest("article")!;
    const button = await within(card).findByRole("button", { name: "Resume task" });
    act(() => {
      button.click();
      button.click();
    });
    expect(resume).toHaveBeenCalledExactlyOnceWith(task);
    expect(button).toBeDisabled();
    expect(within(card).queryByRole("button", { name: "Start task" })).toBeNull();
    await act(async () => rejectResume(new Error("Resume admission refused")));
    expect(screen.getByRole("alert").textContent).toContain("Resume admission refused");
    expect(screen.queryByLabelText("Kanban task detail")).toBeNull();
    expect(button).toBeEnabled();
    expect(resume).toHaveBeenCalledTimes(1);
    resume.mockImplementationOnce(() => Promise.resolve());
    fireEvent.click(button);
    await waitFor(() => expect(button).toBeEnabled());
    expect(resume).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(onStartDispatcher).not.toHaveBeenCalled();
  });

  it("suppresses fresh Start for a resumable card even without a Resume callback", async () => {
    const task = makeTaskSummary({
      slug: "missing-resume-callback",
      kanban: kanbanMetadata({
        modeType: "Dispatcher-managed",
        scheduler: schedulerMetadata({
          runState: "blocked",
          piSession: "recorded-rpc cockpit:7",
          piSessionPath: "/fixture/card.jsonl",
        }),
      }),
    });
    renderWithProviders(
      <KanbanBoardPane
        workspace={makePivanWorkspaceWithTasks([task])}
        selectedTaskPath={null}
        onOpenTask={onOpenTask}
        onOpenArtifact={onOpenArtifact}
        onStartDispatcher={onStartDispatcher}
      />,
    );
    const card = screen.getByText("missing-resume-callback").closest("article")!;
    await waitFor(() => expect(within(card).getByText("resume available")).toBeDefined());
    expect(within(card).queryByRole("button", { name: "Start task" })).toBeNull();
    expect(within(card).queryByRole("button", { name: "Resume task" })).toBeNull();
  });

  it.each([
    "done",
    "cancelled lifecycle",
    "cancelled run",
    "proposed",
    "live",
    "missing file",
    "lookup error",
    "missing linkage",
  ])("does not expose card Resume for %s", async (scenario) => {
    localStorage.setItem("pivan.kanban-filters", JSON.stringify({ taskAgeFilter: "all" }));
    const store = createTestStore();
    if (scenario === "live")
      store.dispatch(piRpcSessionRegistered({ cockpitSessionId: 7, rpcSessionId: "recorded-rpc" }));
    if (scenario === "missing file") vi.mocked(piRpcResolveSessionPath).mockResolvedValueOnce(null);
    if (scenario === "lookup error")
      vi.mocked(piRpcResolveSessionPath).mockRejectedValueOnce(new Error("missing"));
    const task = makeTaskSummary({
      slug: "negative-card",
      statusText:
        scenario === "done"
          ? "✅ Done"
          : scenario === "cancelled lifecycle"
            ? "❌ Cancelled"
            : scenario === "proposed"
              ? "🔵 Proposed"
              : "🟡 In progress",
      kanban: kanbanMetadata({
        modeType: "Dispatcher-managed",
        scheduler: schedulerMetadata({
          runState: scenario === "cancelled run" ? "cancelled" : "blocked",
          piSession: scenario === "missing linkage" ? null : "recorded-rpc cockpit:7",
          piSessionPath: "/fixture/card.jsonl",
        }),
      }),
    });
    renderWithProviders(
      <KanbanBoardPane
        workspace={makePivanWorkspaceWithTasks([task])}
        selectedTaskPath={null}
        onOpenTask={onOpenTask}
        onOpenArtifact={onOpenArtifact}
        onStartDispatcher={onStartDispatcher}
        onResumeDispatcher={onResumeDispatcher}
        liveCockpitSessionIds={scenario === "live" ? [7] : []}
      />,
      { store },
    );
    await act(async () => {});
    const card = screen.getByText("negative-card").closest("article")!;
    expect(within(card).queryByRole("button", { name: "Resume task" })).toBeNull();
    expect(within(card).queryByText("resume available")).toBeNull();
    expect(onResumeDispatcher).not.toHaveBeenCalled();
  });

  it("rejects stale path results and resolves again after a cold remount", async () => {
    let finishOld!: (path: string | null) => void;
    let finishNew!: (path: string | null) => void;
    vi.mocked(piRpcResolveSessionPath)
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishOld = resolve;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishNew = resolve;
          }),
      );
    const fixture = (path: string) =>
      makeTaskSummary({
        slug: "delayed-resume",
        statusText: "🟡 In progress",
        kanban: kanbanMetadata({
          scheduler: schedulerMetadata({
            runState: "succeeded",
            piSession: "recorded-rpc cockpit:7",
            piSessionPath: path,
          }),
        }),
      });
    const board = (path: string) => (
      <KanbanBoardPane
        workspace={makePivanWorkspaceWithTasks([fixture(path)])}
        selectedTaskPath={null}
        onOpenTask={onOpenTask}
        onOpenArtifact={onOpenArtifact}
        onStartDispatcher={onStartDispatcher}
        onResumeDispatcher={onResumeDispatcher}
      />
    );
    const view = renderWithProviders(board("/fixture/old.jsonl"));
    await waitFor(() => expect(piRpcResolveSessionPath).toHaveBeenCalledWith("/fixture/old.jsonl"));
    view.rerender(board("/fixture/new.jsonl"));
    await waitFor(() => expect(piRpcResolveSessionPath).toHaveBeenCalledWith("/fixture/new.jsonl"));
    await act(async () => finishOld("/fixture/old.jsonl"));
    expect(screen.queryByText("resume available")).toBeNull();
    expect(screen.queryByRole("button", { name: "Resume task" })).toBeNull();
    await act(async () => finishNew("/fixture/new.jsonl"));
    await waitFor(() => expect(screen.getByText("resume available")).toBeDefined());
    expect(screen.getByRole("button", { name: "Resume task" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Start task" })).toBeNull();
    view.unmount();
    vi.mocked(piRpcResolveSessionPath).mockResolvedValueOnce(null);
    renderWithProviders(board("/fixture/new.jsonl"));
    await waitFor(() => expect(piRpcResolveSessionPath).toHaveBeenCalledTimes(3));
    expect(screen.queryByText("resume available")).toBeNull();
    expect(onResumeDispatcher).not.toHaveBeenCalled();
  });

  it("shows resume action for a recorded running session that is no longer live and local", async () => {
    const interruptedTask = makeTaskSummary({
      id: "T0170",
      slug: "kanban-pi-session-traceability-resume",
      path: "/ws/epics/E0007/T0170-kanban-pi-session-traceability-resume",
      statusText: "🟡 In progress",
      progressPercent: 60,
      kanban: kanbanMetadata({
        modeType: "Dispatcher-managed",
        currentLane: "Coding",
        substate: "Running",
        scheduler: schedulerMetadata({
          runState: "running",
          runId: "workflow-1",
          attempt: 1,
          controller: "gui-kanban-one-click",
          piSession: "kanban-task-workflow-1 cockpit:7",
          started: "2026-06-05 10:15",
          deadline: "2026-06-05 10:45",
          lastHeartbeat: "2026-06-05 10:20",
          pauseRequested: false,
          stopRequested: false,
          stopReason: "none",
          lastOutcome: "Pi RPC session started",
          piSessionPath: "/Users/test/.pi/agent/sessions/workflow-1.jsonl",
        }),
      }),
    });
    const workspace = makePivanWorkspaceWithTasks([interruptedTask]);

    renderWithProviders(
      <KanbanBoardPane
        workspace={workspace}
        selectedTaskPath={null}
        onOpenTask={onOpenTask}
        onOpenArtifact={onOpenArtifact}
        onStartDispatcher={onStartDispatcher}
        onResumeDispatcher={onResumeDispatcher}
        liveCockpitSessionIds={[]}
      />,
    );

    const card = screen.getByText("kanban-pi-session-traceability-resume").closest("article")!;
    await waitFor(() => expect(within(card).getByText("resume available")).toBeDefined());
    fireEvent.click(within(card).getByText("Details"));
    const detail = screen.getByLabelText("Kanban task detail");
    await waitFor(() =>
      expect(within(detail).getByRole("button", { name: "Resume task run" })).toBeEnabled(),
    );

    fireEvent.click(within(detail).getByRole("button", { name: "Resume task run" }));
    expect(onResumeDispatcher).toHaveBeenCalledWith(interruptedTask);
  });

  it("shows resume action for a closed Review/PR operator-gate session when the session file is local", async () => {
    const reviewTask = makeTaskSummary({
      id: "T0005",
      slug: "ceo-local-memory-session-architecture",
      path: "/ws/epics/E0012/T0005-ceo-local-memory-session-architecture",
      statusText: "🟡 In progress",
      progressPercent: 99,
      kanban: kanbanMetadata({
        modeType: "Dispatcher-managed",
        currentLane: "Review/PR",
        substate: "PR open",
        repositories: [
          {
            name: "staffera-v2",
            baseBranch: "main",
            featureBranch: "feature/T0005-ceo-local-memory-session-architecture",
            deployTarget: null,
            pullRequests: [
              {
                number: 353,
                url: "https://github.com/OWNER/staffera-v2/pull/353",
                state: "open",
                ci: "green",
                taskLink: "PR body links Pivan T0005",
              },
            ],
          },
        ],
        handoffNextAction: "PR #353 is green and open; wait for operator review/merge decision.",
        handoffResumePrompt:
          "Resume T0005 by opening cockpit session 13 / Pi RPC session kanban-task-workflow-20260624-104134.",
        handoffEvidence:
          "terminal verifier RESULT: needs-operator only because PR is open/unmerged.",
        scheduler: schedulerMetadata({
          runState: "needs-operator",
          runId: "workflow-20260624-104134",
          attempt: 1,
          controller: "gui-kanban-one-click",
          piSession: "kanban-task-workflow-20260624-104134 cockpit:13",
          started: "2026-06-24 10:41",
          deadline: "2026-06-24 11:11",
          lastHeartbeat: "2026-06-24 13:05",
          pauseRequested: false,
          stopRequested: false,
          stopReason: "none",
          lastOutcome:
            "PR #353 head 448f166c; CI passed; terminal verifier RESULT: needs-operator only because PR is open/unmerged.",
          piSessionPath: "/Users/test/.pi/agent/sessions/workflow-20260624-104134.jsonl",
        }),
      }),
    });
    const workspace = makePivanWorkspaceWithTasks([reviewTask]);

    renderWithProviders(
      <KanbanBoardPane
        workspace={workspace}
        selectedTaskPath={null}
        onOpenTask={onOpenTask}
        onOpenArtifact={onOpenArtifact}
        onResumeDispatcher={onResumeDispatcher}
        liveCockpitSessionIds={[]}
      />,
    );

    const card = screen.getByText("ceo-local-memory-session-architecture").closest("article")!;
    await waitFor(() => expect(within(card).getByText("resume available")).toBeDefined());
    fireEvent.click(within(card).getByText("Details"));
    const detail = screen.getByLabelText("Kanban task detail");
    expect(within(detail).getByText("Delivery")).toBeDefined();
    expect(within(detail).getByLabelText("Repository PR and CI evidence").textContent).toContain(
      " · review open · CI green",
    );
    expect(within(detail).queryByText(/needs operator review/)).toBeNull();
    expect(within(detail).getByRole("button", { name: "Resume task run" })).toBeEnabled();
  });

  it("shows resume action for a blocked closed session while preserving blocker context", async () => {
    vi.mocked(piRpcResolveSessionPath).mockResolvedValue(
      "/Users/test/.pi/agent/sessions/t0124.jsonl",
    );
    const blockedTask = makeTaskSummary({
      id: "T0124",
      slug: "harden-synthetic-form-cleanup",
      path: "/ws/epics/E0012/T0124-harden-synthetic-form-cleanup",
      statusText: "🔴 Blocked",
      progressPercent: 80,
      kanban: kanbanMetadata({
        modeType: "Dispatcher-managed",
        autonomyLevel: "A3",
        currentLane: "Review/PR",
        substate: "Blocked",
        repositories: [
          {
            name: "staffera-v2",
            baseBranch: "main",
            featureBranch: "t0124-harden-synthetic-form-cleanup",
            deployTarget: "production",
            pullRequests: [
              {
                number: 1007,
                url: "https://github.com/example-org/staffera-v2/pull/1007",
                state: "MERGED",
                ci: "success",
                taskLink: "/ws/epics/E0012/T0124-harden-synthetic-form-cleanup/checklist.md",
              },
            ],
          },
        ],
        handoffNextAction:
          "Decide next recovery path for failed Deploy PROD/fleet reprovision; no reprovision/profile sync triggered.",
        handoffResumePrompt:
          "Resume T0124 by opening cockpit session 17 / Pi RPC session kanban-task-workflow-20260720-110645.",
        handoffEvidence: "Durable deploy state still 0/101 succeeded and 101/101 remaining.",
        scheduler: schedulerMetadata({
          runState: "blocked",
          runId: "workflow-20260720-110645",
          attempt: 1,
          controller: "gui-kanban-one-click",
          piSession: "kanban-task-workflow-20260720-110645 cockpit:17",
          piSessionName: "T0124 harden-synthetic-form-cleanup",
          piSessionPath: "/Users/test/.pi/agent/sessions/t0124.jsonl",
          started: "2026-07-20T11:06:00Z",
          deadline: "2026-07-20T11:36:00Z",
          lastHeartbeat: "2026-07-20T13:05:33+02:00",
          lastOutcome: "Durable deploy state still 0/101 succeeded and 101/101 remaining.",
        }),
      }),
    });
    const workspace = makePivanWorkspaceWithTasks([blockedTask]);

    renderWithProviders(
      <KanbanBoardPane
        workspace={workspace}
        selectedTaskPath={null}
        onOpenTask={onOpenTask}
        onOpenArtifact={onOpenArtifact}
        onResumeDispatcher={onResumeDispatcher}
        liveCockpitSessionIds={[]}
      />,
    );

    const card = screen.getByText("harden-synthetic-form-cleanup").closest("article")!;
    await waitFor(() =>
      expect(piRpcResolveSessionPath).toHaveBeenCalledWith(
        "/Users/test/.pi/agent/sessions/t0124.jsonl",
      ),
    );
    await waitFor(() => expect(within(card).getByText("resume available")).toBeDefined());
    fireEvent.click(within(card).getByText("Details"));
    const detail = screen.getByLabelText("Kanban task detail");

    expect(within(detail).getByText("🔴 Blocked")).toBeDefined();
    expect(within(detail).getAllByText("blocked").length).toBeGreaterThan(0);
    expect(within(detail).queryByText(/Task lifecycle status is not dispatchable/)).toBeNull();
    expect(within(detail).queryByText(/needs operator review/)).toBeNull();
    expect(within(detail).getByRole("button", { name: "Resume task run" })).toBeEnabled();

    fireEvent.click(within(detail).getByRole("button", { name: "Resume task run" }));
    expect(onResumeDispatcher).toHaveBeenCalledWith(blockedTask);
    expect(blockedTask.statusText).toBe("🔴 Blocked");
    expect(blockedTask.kanban?.substate).toBe("Blocked");
    expect(blockedTask.kanban?.scheduler?.runState).toBe("blocked");
  });

  it("hides resume action when no preserved session path is recorded", async () => {
    const interruptedTask = makeTaskSummary({
      id: "T0170",
      slug: "kanban-pi-session-traceability-resume",
      path: "/ws/epics/E0007/T0170-kanban-pi-session-traceability-resume",
      statusText: "🟡 In progress",
      progressPercent: 60,
      kanban: kanbanMetadata({
        modeType: "Dispatcher-managed",
        currentLane: "Coding",
        substate: "Running",
        scheduler: schedulerMetadata({
          runState: "running",
          runId: "workflow-1",
          attempt: 1,
          controller: "gui-kanban-one-click",
          piSession: "kanban-task-workflow-1 cockpit:7",
          piSessionName: "T0170 workflow-1 kanban-pi-session-traceability-resume",
          started: "2026-06-05 10:15",
          deadline: "2026-06-05 10:45",
          lastHeartbeat: "2026-06-05 10:20",
          pauseRequested: false,
          stopRequested: false,
          stopReason: "none",
          lastOutcome: "Pi RPC session started",
        }),
      }),
    });
    const workspace = makePivanWorkspaceWithTasks([interruptedTask]);

    renderWithProviders(
      <KanbanBoardPane
        workspace={workspace}
        selectedTaskPath={null}
        onOpenTask={onOpenTask}
        onOpenArtifact={onOpenArtifact}
        onResumeDispatcher={onResumeDispatcher}
        liveCockpitSessionIds={[]}
      />,
    );

    const card = screen.getByText("kanban-pi-session-traceability-resume").closest("article")!;
    await waitFor(() => expect(piRpcResolveSessionPath).not.toHaveBeenCalled());
    expect(within(card).queryByText("resume available")).toBeNull();
    fireEvent.click(within(card).getByText("Details"));
    const detail = screen.getByLabelText("Kanban task detail");
    expect(within(detail).queryByRole("button", { name: "Resume task run" })).toBeNull();
  });

  it("hides resume action when the preserved session file is not local", async () => {
    vi.mocked(piRpcResolveSessionPath).mockResolvedValueOnce(null);
    const interruptedTask = makeTaskSummary({
      id: "T0170",
      slug: "kanban-pi-session-traceability-resume",
      path: "/ws/epics/E0007/T0170-kanban-pi-session-traceability-resume",
      statusText: "🟡 In progress",
      progressPercent: 60,
      kanban: kanbanMetadata({
        modeType: "Dispatcher-managed",
        currentLane: "Coding",
        substate: "Running",
        scheduler: schedulerMetadata({
          runState: "running",
          runId: "workflow-1",
          attempt: 1,
          controller: "gui-kanban-one-click",
          piSession: "kanban-task-workflow-1 cockpit:7",
          piSessionPath: "/Users/other/.pi/agent/sessions/workflow-1.jsonl",
          started: "2026-06-05 10:15",
          deadline: "2026-06-05 10:45",
          lastHeartbeat: "2026-06-05 10:20",
          pauseRequested: false,
          stopRequested: false,
          stopReason: "none",
          lastOutcome: "Pi RPC session started",
        }),
      }),
    });
    const workspace = makePivanWorkspaceWithTasks([interruptedTask]);

    renderWithProviders(
      <KanbanBoardPane
        workspace={workspace}
        selectedTaskPath={null}
        onOpenTask={onOpenTask}
        onOpenArtifact={onOpenArtifact}
        onResumeDispatcher={onResumeDispatcher}
        liveCockpitSessionIds={[]}
      />,
    );

    const card = screen.getByText("kanban-pi-session-traceability-resume").closest("article")!;
    await waitFor(() => expect(piRpcResolveSessionPath).toHaveBeenCalled());
    expect(within(card).queryByText("resume available")).toBeNull();
    fireEvent.click(within(card).getByText("Details"));
    const detail = screen.getByLabelText("Kanban task detail");
    expect(within(detail).queryByRole("button", { name: "Resume task run" })).toBeNull();
  });

  it("hides resume action when a recorded Review/PR session is still live", () => {
    const reviewTask = makeTaskSummary({
      id: "T0005",
      slug: "ceo-local-memory-session-architecture",
      path: "/ws/epics/E0012/T0005-ceo-local-memory-session-architecture",
      statusText: "🟡 In progress",
      progressPercent: 99,
      kanban: kanbanMetadata({
        modeType: "Dispatcher-managed",
        currentLane: "Review/PR",
        substate: "PR open",
        scheduler: schedulerMetadata({
          runState: "needs-operator",
          runId: "workflow-20260624-104134",
          attempt: 1,
          controller: "gui-kanban-one-click",
          piSession: "kanban-task-workflow-20260624-104134 cockpit:13",
          started: "2026-06-24 10:41",
          deadline: "2026-06-24 11:11",
          lastHeartbeat: "2026-06-24 13:05",
          pauseRequested: false,
          stopRequested: false,
          stopReason: "none",
          lastOutcome: "PR open; needs operator review.",
        }),
      }),
    });
    const workspace = makePivanWorkspaceWithTasks([reviewTask]);

    renderWithProviders(
      <KanbanBoardPane
        workspace={workspace}
        selectedTaskPath={null}
        onOpenTask={onOpenTask}
        onOpenArtifact={onOpenArtifact}
        onResumeDispatcher={onResumeDispatcher}
        liveCockpitSessionIds={[13]}
      />,
    );

    const card = screen.getByText("ceo-local-memory-session-architecture").closest("article")!;
    expect(within(card).queryByText("resume available")).toBeNull();
    fireEvent.click(within(card).getByText("Details"));
    const detail = screen.getByLabelText("Kanban task detail");
    expect(within(detail).queryByRole("button", { name: "Resume task run" })).toBeNull();
  });

  it("shows active run details without manual dispatcher outcome controls", () => {
    const dispatchableTask = makeTaskSummary({
      id: "T0148",
      slug: "pi-rpc-scheduler-poc",
      path: "/ws/epics/E0007/T0148-pi-rpc-scheduler-poc",
      statusText: "🟡 In progress",
      progressPercent: 50,
      kanban: kanbanMetadata({
        modeType: "Dispatcher-managed",
        currentLane: "Coding",
        substate: "Ready",
        scheduler: schedulerMetadata({
          runState: "running",
          runId: "workflow-1",
          attempt: 1,
          controller: "gui-kanban-dispatcher",
          piSession: "kanban-dispatcher-workflow-1 cockpit:7",
          started: "2026-06-05 10:15",
          deadline: "2026-06-05 10:45",
          lastHeartbeat: "2026-06-05 10:20",
          pauseRequested: false,
          stopRequested: false,
          stopReason: "none",
          lastOutcome: "Pi RPC session started",
        }),
      }),
    });
    const workspace = makePivanWorkspaceWithTasks([dispatchableTask]);
    renderWithProviders(
      <KanbanBoardPane
        workspace={workspace}
        selectedTaskPath={null}
        onOpenTask={onOpenTask}
        onOpenArtifact={onOpenArtifact}
        onStartDispatcher={onStartDispatcher}
      />,
    );

    const card = screen.getByText("pi-rpc-scheduler-poc").closest("article")!;
    fireEvent.click(within(card).getByText("Details"));
    const detail = screen.getByLabelText("Kanban task detail");
    expect(within(detail).getByText("kanban-dispatcher-workflow-1 cockpit:7")).toBeDefined();
    expect(within(detail).getByText("workflow-1")).toBeDefined();
    expect(within(detail).queryByRole("button", { name: "Start task" })).toBeNull();
    expect(within(detail).queryByLabelText("Current blockers and gates")).toBeNull();
    expect(within(detail).queryByText("Workflow run workflow-1 is already active.")).toBeNull();
    expect(
      within(detail).getByText("No explicit blocker or operator gate is recorded."),
    ).toBeDefined();
    expect(within(detail).queryByRole("button", { name: "Record success" })).toBeNull();
    expect(within(detail).queryByRole("button", { name: "Record failure" })).toBeNull();
  });

  it("renders read-only branch and PR status from its opening Git read", async () => {
    const workspace = makePivanWorkspaceWithTasks([
      makeTaskSummary({
        id: "T0145",
        slug: "branch-pr",
        path: "/ws/epics/E0007/T0145-branch-pr",
        statusText: "🟡 In progress",
        progressPercent: 85,
        kanban: kanbanMetadata({
          repositories: [
            {
              name: "repohub-gui",
              baseBranch: "main",
              featureBranch: "e0007-t0145",
              deployTarget: null,
              pullRequests: [
                {
                  number: 5,
                  url: "https://github.com/OWNER/repohub-gui/pull/5",
                  state: "clean",
                  ci: "green",
                  taskLink: "epics/E0007/T0145-branch-pr/checklist.md",
                },
              ],
            },
          ],
        }),
      }),
    ]);
    const gitStatus: GitRepoStatus = {
      repoRoot: "/ws/repos/_worktrees/repohub-gui/e0007-t0145",
      displayName: "repohub-gui / e0007-t0145",
      rootKind: "feature-worktree",
      rootKindLabel: "Feature worktree",
      repoName: "repohub-gui",
      worktreeName: "e0007-t0145",
      branch: "e0007-t0145",
      upstream: "origin/e0007-t0145",
      aheadBy: 1,
      behindBy: 0,
      files: [{ path: "/ws/src/file.ts", repoRelativePath: "src/file.ts", status: "M" }],
    };

    vi.mocked(listAllGitChanges).mockResolvedValueOnce([gitStatus]);
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));
    renderWithProviders(
      <KanbanBoardPane
        workspace={workspace}
        selectedTaskPath={null}
        onOpenTask={onOpenTask}
        onOpenArtifact={onOpenArtifact}
      />,
      { store },
    );

    const card = screen.getByText("branch-pr").closest("article")!;
    expect(within(card).queryByText("1 dirty file")).toBeNull();

    fireEvent.click(within(card).getByText("Details"));
    const detail = screen.getByLabelText("Kanban task detail");
    const prField = within(detail).getByLabelText("Repository PR and CI evidence");
    const prLink = within(prField).getByRole("link", {
      name: "https://github.com/OWNER/repohub-gui/pull/5",
    });
    expect(prLink.getAttribute("href")).toBe("https://github.com/OWNER/repohub-gui/pull/5");
    expect(prLink.getAttribute("target")).toBe("_blank");
    expect(prLink.getAttribute("rel")).toBe("noopener noreferrer");
    expect(prLink.className).toContain("kanban-pr-link");
    expect(prLink.closest("section")).toHaveAttribute("aria-label", "PR/CI section");
    expect(prField.textContent).toContain(" · review clean · CI green");
    expect(within(detail).queryByText(/epics\/E0007\/T0145-branch-pr\/checklist.md/)).toBeNull();
    expect(within(detail).getByLabelText("Repository branch context")).toBeDefined();
    expect(within(detail).getAllByText("repohub-gui").length).toBeGreaterThan(0);
    expect(within(detail).getByText(/base main · feature e0007-t0145/)).toBeDefined();
    expect(within(detail).queryByText("Dirty state")).toBeNull();
    expect(within(detail).queryByText("Advanced branch diagnostics")).toBeNull();
    expect(within(detail).queryByText("Matched root")).toBeNull();
    expect(within(detail).queryByText("origin/e0007-t0145")).toBeNull();
    expect(within(detail).queryByText("ahead 1")).toBeNull();
    expect(within(detail).queryByText(/Read-only: push, merge, deploy/)).toBeNull();
    expect(within(detail).queryByLabelText("Current blockers and gates")).toBeNull();
    const workspaceContext = within(detail).getByLabelText("Workspace context indicators");
    expect(within(workspaceContext).getByText("Working tree")).toBeDefined();
    expect(await within(workspaceContext).findByText("1 dirty file")).toBeDefined();
    expect(within(workspaceContext).getByText("Git root")).toBeDefined();
    expect(
      within(workspaceContext).getByText(/repohub-gui \/ e0007-t0145 · Feature worktree/),
    ).toBeDefined();
    expect(within(workspaceContext).getByText("Branch confidence")).toBeDefined();
    expect(
      within(workspaceContext).getByText(
        /e0007-t0145 · Matched recorded feature branch in feature worktree\./i,
      ),
    ).toBeDefined();
    const rawDisclosure = within(detail)
      .getByText("Raw transitions and warnings")
      .closest("details") as HTMLDetailsElement;
    expect(rawDisclosure.open).toBe(false);
    expect(within(rawDisclosure).queryByText("Working tree")).toBeNull();
    expect(within(rawDisclosure).queryByText("Git root")).toBeNull();
    expect(within(rawDisclosure).queryByText("Branch confidence")).toBeNull();
    expect(within(rawDisclosure).queryByLabelText("Branch diagnostics")).toBeNull();
  });

  it("hides guardrail entry UI while preserving card guardrail overlays", () => {
    const workspace = makePivanWorkspaceWithTasks([
      makeTaskSummary({
        id: "T0144",
        slug: "guardrails",
        path: "/ws/epics/E0007/T0144-guardrails",
        statusText: "🟡 In progress",
        progressPercent: 75,
        kanban: kanbanMetadata({
          currentLane: "QA",
          guardrails: [
            {
              label: "Smoke passed",
              checked: false,
              status: "failed",
              group: "Smoke",
              evidence: "trace 14:00",
              reason: "Detail rail stayed open",
              command: "scripts/dev_bridge.sh smoke",
            },
          ],
        }),
      }),
    ]);

    renderWorkspace(workspace);

    const card = screen.getByText("guardrails").closest("article")!;
    expect(within(card).getByText("75%")).toBeDefined();
    expect(within(card).getByText("QA failed")).toBeDefined();
    expect(within(card).queryByText("needs smoke")).toBeNull();
    fireEvent.click(within(card).getByText("Details"));
    const detail = screen.getByLabelText("Kanban task detail");
    expect(within(detail).queryByText("Guardrails and blockers")).toBeNull();
    expect(within(detail).queryByText("No explicit guardrail metadata yet.")).toBeNull();
    expect(within(detail).queryByText("Add guardrail result")).toBeNull();
    expect(within(detail).queryByText("Record result")).toBeNull();
    expect(within(detail).queryByText("Create pushback")).toBeNull();
    expect(screen.queryByLabelText("Kanban guardrail form")).toBeNull();
  });

  it("omits the Attempt field and manual transition form while retaining raw history", () => {
    const workspace = makePivanWorkspaceWithTasks([
      makeTaskSummary({
        id: "T0141",
        slug: "metadata-parser",
        path: "/ws/epics/E0007/T0141-metadata-parser",
        statusText: "🟡 In progress",
        progressPercent: 75,
        kanban: kanbanMetadata({
          currentLane: "QA",
          substate: "Running",
          transitions: [
            {
              at: "2026-06-03T19:55:00Z",
              fromLane: "Coding",
              toLane: "QA",
              reason: "Focused validation passed.",
            },
          ],
        }),
      }),
    ]);

    renderWorkspace(workspace);

    const card = screen.getByText("metadata-parser").closest("article")!;
    fireEvent.click(within(card).getByText("Details"));
    const detail = screen.getByLabelText("Kanban task detail");

    expect(within(detail).queryByText("Attempt")).toBeNull();
    expect(within(detail).queryByRole("button", { name: "Open transition form" })).toBeNull();
    expect(screen.queryByLabelText("Kanban transition form")).toBeNull();

    const rawSummary = within(detail).getByText("Raw transitions and warnings");
    expect(rawSummary.closest("details")!.open).toBe(false);
    expect(within(detail).getByText(/Implementation → Validation/)).not.toBeVisible();
    fireEvent.click(rawSummary);
    expect(within(detail).getByText(/Implementation → Validation/)).toBeVisible();
    expect(within(detail).queryByRole("button", { name: "Open transition form" })).toBeNull();
    expect(screen.queryByLabelText("Kanban transition form")).toBeNull();
  });

  it("opens details from cards and artifacts from the detail rail without cockpit navigation", () => {
    renderBoard();
    const projectionCard = screen.getByText("projection-board").closest("article")!;

    fireEvent.click(screen.getByText("projection-board"));
    expect(screen.getByLabelText("Kanban task detail")).toBeDefined();
    expect(onOpenTask).not.toHaveBeenCalled();

    expect(within(projectionCard).queryByText("Expand")).toBeNull();
    expect(within(projectionCard).queryByText("Checklist")).toBeNull();

    const detail = screen.getByLabelText("Kanban task detail");
    expect(within(detail).queryByRole("button", { name: "Open cockpit" })).toBeNull();
    expect(onOpenTask).not.toHaveBeenCalled();

    fireEvent.click(within(detail).getByText("Checklist"));
    expect(onOpenArtifact).toHaveBeenCalledWith(
      expect.objectContaining({ id: "T0140" }),
      "checklist.md",
    );
  });

  it("filters visible cards to tasks locked by or created by the current workspace git user", () => {
    const workspace = makePivanWorkspaceWithTasks(
      [
        makeTaskSummary({
          id: "T0470",
          slug: "locked-task",
          path: "/ws/epics/E0007/T0470-locked-task",
          statusText: "🟡 In progress",
          progressPercent: 50,
          lock: { owner: "Kanban Agent", started: "2026-07-02T10:57:00Z" },
          createdBy: "Other Agent",
        }),
        makeTaskSummary({
          id: "T0471",
          slug: "created-task",
          path: "/ws/epics/E0007/T0471-created-task",
          statusText: "🟡 In progress",
          progressPercent: 50,
          lock: null,
          createdBy: "kanban agent",
        }),
        makeTaskSummary({
          id: "T0472",
          slug: "other-task",
          path: "/ws/epics/E0007/T0472-other-task",
          statusText: "🟡 In progress",
          progressPercent: 50,
          lock: { owner: "Other Agent", started: "2026-07-02T10:58:00Z" },
          createdBy: "Another Agent",
        }),
      ],
      { workspaceOverrides: { currentUser: { name: "Kanban Agent", error: null } } },
    );

    renderBoardWithEditorToolbar({
      workspace,
      selectedTaskPath: null,
      onOpenTask,
      onOpenArtifact,
    });
    fireEvent.click(screen.getByRole("button", { name: "Filters" }));

    expect(screen.getByText("locked-task")).toBeDefined();
    expect(screen.getByText("created-task")).toBeDefined();
    expect(screen.getByText("other-task")).toBeDefined();

    fireEvent.click(screen.getByLabelText("My tasks"));

    expect(screen.getByText("locked-task")).toBeDefined();
    expect(screen.getByText("created-task")).toBeDefined();
    expect(screen.queryByText("other-task")).toBeNull();
    expect(screen.queryByText(/Matches tasks locked by Kanban Agent/)).toBeNull();
    expect(screen.queryByText(/Creator matching will appear/)).toBeNull();
  });

  it("leaves normal filters usable and disables My tasks when current user is unavailable", () => {
    const workspace = makePivanWorkspaceWithTasks(
      [
        makeTaskSummary({
          id: "T0470",
          slug: "owned-task",
          path: "/ws/epics/E0007/T0470-owned-task",
          statusText: "🟡 In progress",
          progressPercent: 50,
          lock: { owner: "Kanban Agent", started: "2026-07-02T10:57:00Z" },
        }),
        makeTaskSummary({
          id: "T0471",
          slug: "other-task",
          path: "/ws/epics/E0007/T0471-other-task",
          statusText: "🟡 In progress",
          progressPercent: 50,
          lock: { owner: "Other Agent", started: "2026-07-02T10:58:00Z" },
        }),
      ],
      {
        workspaceOverrides: {
          currentUser: { name: null, error: "git config user.name is not set" },
        },
      },
    );

    renderBoardWithEditorToolbar({
      workspace,
      selectedTaskPath: null,
      onOpenTask,
      onOpenArtifact,
    });
    fireEvent.click(screen.getByRole("button", { name: "Filters" }));

    const myTasksToggle = screen.getByLabelText("My tasks") as HTMLInputElement;
    expect(myTasksToggle.disabled).toBe(true);
    expect(myTasksToggle.checked).toBe(false);
    expect(
      screen.getByText(/My tasks is unavailable: git config user.name is not set/),
    ).toBeDefined();
    expect(screen.getByText("owned-task")).toBeDefined();
    expect(screen.getByText("other-task")).toBeDefined();
  });

  it("renders an empty state when workspace is unavailable", () => {
    renderWithProviders(
      <KanbanBoardPane
        workspace={null}
        selectedTaskPath={null}
        onOpenTask={onOpenTask}
        onOpenArtifact={onOpenArtifact}
      />,
    );
    expect(screen.getByText("Workspace unavailable")).toBeDefined();
  });
});
