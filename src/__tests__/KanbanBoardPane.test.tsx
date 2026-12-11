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
import { showKanbanStartApprovalOptionsSet } from "../store/slices/uiPrefsSlice";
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
const onStartDispatcher = vi.fn(() => Promise.resolve());
const onResumeDispatcher = vi.fn(() => Promise.resolve());

type BoardProps = Parameters<typeof KanbanBoardPane>[0];

function Board(props: Pick<BoardProps, "workspace"> & Partial<BoardProps>) {
  return (
    <KanbanBoardPane
      selectedTaskPath={null}
      onOpenTask={onOpenTask}
      onOpenArtifact={onOpenArtifact}
      {...props}
    />
  );
}

function taskCard(task: { slug: string }) {
  return within(screen.getByText(task.slug).closest("article")!);
}

function openDetails(card: ReturnType<typeof within>) {
  fireEvent.click(card.getByRole("button", { name: "Details" }));
  return within(screen.getByLabelText("Kanban task detail"));
}

type TestFilterToolbarState = {
  filtersCollapsed: boolean;
  toggleFilters: () => void;
} | null;

function renderBoardWithEditorToolbar(
  props: Parameters<typeof Board>[0],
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
        <Board {...props} onFilterToolbarStateChange={setFilterToolbarState} />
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
  return renderWithProviders(<Board workspace={workspace} />);
}

function renderBoard(selectedTaskPath = "/ws/epics/E0007/T0140-projection-board") {
  const workspace = makePivanWorkspaceWithTasks(
    [
      makeTaskSummary({
        id: "T0140",
        slug: "projection-board",
        path: "/ws/epics/E0007/T0140-projection-board",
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
  });
}

describe("KanbanBoardPane", () => {
  it("keeps historical proposed tasks read-only: no Review, no Start", () => {
    const task = makeTaskSummary({
      statusText: "🔵 Proposed",
      taskCreationState: "creating",
      progressPercent: 100,
    });
    const workspace = makePivanWorkspaceWithTasks([task]);
    const start = vi.fn();
    const before = structuredClone(workspace);
    renderWithProviders(<Board workspace={workspace} onStartDispatcher={start} />);
    expect(screen.queryByRole("button", { name: "Start task" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Review proposal" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Details" }));
    const detail = screen.getByLabelText("Kanban task detail");
    expect(within(detail).getByRole("note")).toHaveTextContent(/cannot be started/);
    expect(start).not.toHaveBeenCalled();
    expect(workspace).toEqual(before);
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

  it("shows a neutral, accessible count on the card with friction only", () => {
    const tasks = [2, 0, undefined].map((frictionEntryCount, index) => {
      const id = `T000${index + 1}`;
      return makeTaskSummary({
        id,
        slug: `friction-test-${index}`,
        path: `/ws/epics/E0007/${id}-friction-test-${index}`,
        frictionEntryCount,
      });
    });
    renderWorkspace(makePivanWorkspaceWithTasks(tasks));
    const card = (index: number) => within(screen.getByText(tasks[index].slug).closest("article")!);
    const badge = card(0).getByRole("note", { name: "2 friction entries recorded" });
    expect(badge).toHaveTextContent("friction · 2");
    expect(badge.className).toBe("kanban-badge neutral");
    expect(card(1).queryByText(/^friction · /)).toBeNull();
    expect(card(2).queryByText(/^friction · /)).toBeNull();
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

  it("keeps compact balanced outer gutters and a tight top inset without changing internal spacing", () => {
    const css = readFileSync(resolve(__dirname, "../styles/100-kanban.css"), "utf-8");
    const paneRule = css.match(/\.kanban-board-pane\s*\{[^}]*\}/)?.[0] ?? "";
    const lanesRule = css.match(/\.kanban-lanes\s*\{[^}]*\}/)?.[0] ?? "";
    const laneCardsRule = css.match(/\.kanban-lane-cards\s*\{[^}]*\}/)?.[0] ?? "";

    expect(paneRule).toContain("padding: 2px 4px 12px;");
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
    expect(within(projectionCard).queryByText("Status")).toBeNull();
    expect(within(projectionCard).queryByText("Active")).toBeNull();
    expect(within(projectionCard).queryByText("Not started")).toBeNull();
    expect(screen.getByLabelText("Implementation lane")).toBeDefined();
    const qaCard = screen.getByText("qa-task").closest("article")!;
    expect(within(qaCard).getByText("E0008")).toBeDefined();
  });

  it("shows blocked and QA badges independently without coloring cards", () => {
    const running = schedulerMetadata();
    const cases = [
      { slug: "normal", badges: [] },
      { slug: "blocked", blocked: true, substate: "Blocked", badges: ["blocked"] },
      { slug: "QA", substate: "QA failed", badges: ["QA failed"] },
      { slug: "deploy", deploy: true, badges: [] },
      { slug: "running", scheduler: running, badges: [] },
      {
        slug: "both",
        blocked: true,
        substate: "QA failed",
        scheduler: running,
        badges: ["blocked", "QA failed"],
      },
    ];
    const tasks = cases.map(({ slug, blocked, substate = "Ready", scheduler, deploy }, index) =>
      makeTaskSummary({
        id: `T010${index}`,
        slug,
        path: `/ws/${slug}`,
        statusText: blocked ? "🔴 Blocked" : "🟡 In progress",
        progressPercent: null,
        progressText: null,
        kanban: makeKanbanMetadata({
          substate,
          scheduler: scheduler ?? null,
          ...(deploy
            ? {
                repositories: makeKanbanMetadata().repositories.map((repo) => ({
                  ...repo,
                  deployTarget: "prod",
                })),
              }
            : {}),
        }),
      }),
    );
    renderBoardWithEditorToolbar({
      workspace: makePivanWorkspaceWithTasks(tasks),
      selectedTaskPath: tasks[0].path,
    });
    for (const [index, { slug, badges }] of cases.entries()) {
      const card = screen.getByText(slug, { selector: ".kanban-card-title" }).closest("article")!;
      expect(card.classList.contains("selected")).toBe(index === 0);
      expect([...card.classList].filter((value) => value.startsWith("is-"))).toEqual([]);
      const overlay = within(within(card).getByLabelText("Card overlays"));
      for (const badge of ["blocked", "QA failed", "running"]) {
        expect(Boolean(overlay.queryByText(badge)), slug).toBe(
          badges.some((label) => label === badge),
        );
      }
      expect(overlay.queryByRole("img", { name: /Dispatcher session/ })).toBeNull();
    }
    const css = readFileSync(resolve(__dirname, "../styles/100-kanban.css"), "utf-8");
    expect(css.match(/\.kanban-card\s*\{[^}]*\}/)?.[0]).toContain("border-left-width: 3px;");
    const selected = css.match(/\.kanban-card\.selected\s*\{[^}]*\}/)?.[0];
    expect(selected).toContain("outline:");
    expect(selected).not.toContain("border-color");
    expect(css).not.toMatch(/\.kanban-card\.is-(blocked|qa-failed|high-risk|running)/);
  });

  it.each([0, 50, 100, null])(
    "shows canonical progress %s only in card metadata",
    (progressPercent) => {
      const progressText = progressPercent === null ? null : `${progressPercent}%`;
      const task = makeTaskSummary({ progressPercent, progressText });
      renderWorkspace(makePivanWorkspaceWithTasks([task]));
      const card = taskCard(task);
      const title = card.getByText(task.slug);
      const header = title.previousElementSibling!;
      expect(header).toHaveClass("kanban-card-title-row");
      expect([...header.children].map((node) => node.textContent)).toEqual([
        task.id,
        "E0007",
        ...(progressText ? [progressText] : []),
      ]);
      expect(card.getByLabelText("Card overlays")).toBeEmptyDOMElement();
      if (progressText) {
        expect(card.getByText(progressText)).toHaveClass("kanban-progress-badge");
      } else {
        expect(card.queryByText(/%$/)).toBeNull();
      }
      expect(title).not.toHaveAttribute("title");
      expect(card.getByRole("button", { name: "Details" })).toBeEnabled();
    },
  );

  it.each([null, "", "Inspect the long next step. ".repeat(30)])(
    "keeps next action in Details, not the card (%j)",
    (nextAction) => {
      const task = makeTaskSummary({
        goalText: "Next: keep this authored summary.",
        kanban: nextAction === null ? null : makeKanbanMetadata({ handoffNextAction: nextAction }),
      });
      renderWorkspace(makePivanWorkspaceWithTasks([task]));
      const card = taskCard(task);
      expect(card.getByText(task.goalText!)).toBeVisible();
      expect(card.queryByText(/^Next:/)).toHaveTextContent(task.goalText!);
      const main = card.getByTitle("Open task details.");
      expect(main).toHaveAttribute("data-task-id", task.id);
      expect(main.lastElementChild).toHaveClass("kanban-card-summary");
      if (nextAction) expect(main).not.toHaveTextContent(nextAction.trim());
      const detail = openDetails(card);
      if (nextAction)
        expect(
          detail.getByRole("heading", { name: "General info" }).closest("section"),
        ).toHaveTextContent(nextAction.trim());
    },
  );

  it.each([undefined, { kind: "accepted-unmerged" as const, reason: "Keep for review" }])(
    "keeps one accessible unconfirmed PR badge even when acknowledged %j",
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
        terminalAt: new Date().toISOString(),
        kanban: makeKanbanMetadata({
          currentLane: "QA",
          repositories: [repo, { ...repo, name: "other" }],
        }),
      });
      renderBoardWithEditorToolbar({
        workspace: makePivanWorkspaceWithTasks([task]),
      });
      const card = screen.getByText(task.slug).closest("article")!;
      expect(within(card).getAllByText("Done · PR open?")).toHaveLength(1);
      const hint = "other #42: open not confirmed; pivan #42: open not confirmed";
      const badge = within(card).getByRole("note", { name: hint });
      expect(badge.title).toBe(hint);
      expect(badge).toHaveClass("neutral");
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
      });
      expect(screen.queryByText(/^Done · PR open/)).toBeNull();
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
    });
    renderBoardWithEditorToolbar({
      workspace: makePivanWorkspaceWithTasks([task]),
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
      makeTaskSummary({ slug: "closed-task", statusText: "✅ Done" }),
      makeTaskSummary({ id: "T0002", slug: "active-task", statusText: "🟡 In progress" }),
    ]);

    renderBoardWithEditorToolbar({
      workspace,
    });

    expect(screen.queryByText("active-task")).toBeNull();
    expect(screen.getByText("closed-task")).toBeDefined();
    expect(screen.queryByText("Status and overlays")).toBeNull();
    expect(screen.queryByLabelText("Status: Done")).toBeNull();
    await waitFor(() => {
      expect(localStorage.getItem("pivan.kanban-filters")).not.toContain("selectedStatuses");
    });
  });

  it("binds the model's date order to lane DOM order", () => {
    const tasks = [
      ["older", "2099-01-01"],
      ["undated", null],
      ["newer", "2099-03-01"],
    ].map(([slug, createdDate], i) =>
      makeTaskSummary({
        id: `T010${i}`,
        slug: slug!,
        path: `/ws/${slug}`,
        createdDate,
      }),
    );
    renderWorkspace(makePivanWorkspaceWithTasks(tasks));
    const lane = within(screen.getByLabelText("Implementation lane"));
    expect(
      lane
        .getAllByTestId("kanban-card")
        .map((card) => card.querySelector(".kanban-card-title")?.textContent),
    ).toEqual(["newer", "older", "undated"]);
  });

  it("defaults to seven days for terminal tasks only and Show all restores old or undated terminals", async () => {
    const workspace = makePivanWorkspaceWithTasks([
      makeTaskSummary({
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
      makeTaskSummary({ slug: "short-range-task", createdDate: "2099-01-01" }),
    ]);

    renderBoardWithEditorToolbar({
      workspace,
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
        slug: "old-task",
        statusText: "✅ Done",
        terminalAt: "2000-01-01T00:00:00Z",
      }),
    ]);

    renderBoardWithEditorToolbar({
      workspace,
    });

    expect(screen.getByRole("status")).toHaveTextContent(
      "Terminal age is limited to Last 7 days; choose Show all to include older or undated completed/cancelled tasks.",
    );
  });

  it("opens Details explicitly and keeps its close control outside the scrolling content", () => {
    const task = makeTaskSummary({ goalText: "A task-specific brief.", kanban: kanbanMetadata() });
    renderWorkspace(makePivanWorkspaceWithTasks([task]));
    expect(screen.queryByLabelText("Kanban task detail")).toBeNull();
    const card = taskCard(task);
    expect(card.getByText("E0007")).toBeInTheDocument();
    expect(card.queryByText(/Review explicit metadata|kanban.json|Guardrails 1\/2/)).toBeNull();
    const detail = openDetails(card);
    const close = detail.getByRole("button", { name: "Close Kanban detail" });
    const content = detail.getByLabelText("Kanban task detail content");
    expect(close.closest("header")).toHaveClass("kanban-detail-header");
    expect(content).toHaveClass("kanban-detail-content-kanban");
    expect(content).not.toContainElement(close);
    expect(detail.getByText(task.goalText!)).toBeVisible();
    expect(detail.getByLabelText("Repository PR and CI evidence")).toHaveTextContent(
      "CI Not recorded",
    );
    fireEvent.click(close);
    expect(screen.queryByLabelText("Kanban task detail")).toBeNull();
  });

  it("routes Tech Spec from the rail to the board's artifact callback", () => {
    const task = makeTaskSummary({ hasTechSpec: true });
    renderWorkspace(makePivanWorkspaceWithTasks([task]));
    fireEvent.click(openDetails(taskCard(task)).getByRole("button", { name: "Tech Spec" }));
    expect(onOpenArtifact).toHaveBeenCalledExactlyOnceWith(task, "tech-spec.md");
  });

  it("shows each repository's recorded PR and CI once, without task links", () => {
    localStorage.setItem("pivan.kanban-filters", JSON.stringify({ taskAgeFilter: "all" }));
    const refs = [
      ["gui", 521, "passed"],
      ["tasks", 157, "none"],
    ] as const;
    const url = (repo: string, pr: number) => `https://github.com/example/${repo}/pull/${pr}`;
    const task = makeTaskSummary({
      statusText: "✅ Done",
      completedAt: "2026-07-21T12:00:00Z",
      kanban: kanbanMetadata({
        currentLane: "Done",
        implementationStartedAt: "2026-07-21T10:00:00Z",
        repositories: refs.map(([name, number, ci]) => ({
          name,
          baseBranch: "main",
          featureBranch: "pilot",
          deployTarget: null,
          pullRequests: [
            {
              number,
              url: url(name, number),
              state: "MERGED",
              ci,
              taskLink: "/ws/other/checklist.md",
            },
          ],
        })),
      }),
    });
    renderWorkspace(makePivanWorkspaceWithTasks([task]));
    const detail = openDetails(taskCard(task));
    const evidence = within(detail.getByRole("region", { name: "PR/CI section" }));
    const rows = evidence.getAllByRole("listitem");
    expect(rows).toHaveLength(refs.length);
    refs.forEach(([repo, number, ci], i) => {
      const href = url(repo, number);
      expect(rows[i]).toHaveTextContent(`${repo} · #${number}: ${href} · review MERGED · CI ${ci}`);
      expect(detail.getByRole("link", { name: href })).toHaveAttribute("href", href);
    });
    expect(evidence.queryByRole("link", { name: "/ws/other/checklist.md" })).toBeNull();
    expect(detail.queryByLabelText("Pull request CI states")).toBeNull();
    expect(detail.getByText("Execution").nextElementSibling).toHaveTextContent("2 h");
  });

  it("protects the connected eligibility → confirmation → cancel story and rejected cards without state mutation", async () => {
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
    renderWithProviders(<Board workspace={workspace} onStartDispatcher={onStartDispatcher} />, {
      store,
    });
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
      progressPercent: 20,
      kanban: kanbanMetadata({
        modeType: "Dispatcher-managed",
        currentLane: "Coding",
        substate: "Ready",
      }),
    });
    const workspace = makePivanWorkspaceWithTasks([dispatchableTask]);

    renderWithProviders(<Board workspace={workspace} onStartDispatcher={onStartDispatcher} />);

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
      expect(onStartDispatcher).toHaveBeenCalledWith(dispatchableTask, undefined, {
        model: { provider: "openai", id: "gpt-5" },
        thinkingLevel: "high",
      }),
    );
  });

  it("keeps Start available with defaults when model/settings choices cannot load", async () => {
    vi.mocked(piRpcGetAvailableModelsSnapshot).mockRejectedValueOnce(new Error("pi unavailable"));
    vi.mocked(piRpcGetSettingsSnapshot).mockRejectedValueOnce(new Error("settings missing"));
    const dispatchableTask = makeTaskSummary({
      id: "T0293",
      slug: "choice-fallback",
      path: "/ws/epics/E0007/T0293-choice-fallback",
      progressPercent: 20,
      kanban: kanbanMetadata({
        modeType: "Dispatcher-managed",
        currentLane: "Coding",
        substate: "Ready",
      }),
    });
    const workspace = makePivanWorkspaceWithTasks([dispatchableTask]);

    renderWithProviders(<Board workspace={workspace} onStartDispatcher={onStartDispatcher} />);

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
      expect(onStartDispatcher).toHaveBeenCalledWith(dispatchableTask, undefined),
    );
  });

  it.each(["initialized", "planning cost only"])(
    "keeps %s work startable in Intake without a false QA badge",
    (scenario) => {
      const initialized = scenario === "initialized";
      const task = makeTaskSummary({
        statusText: "🟡 Not started",
        progressPercent: 0,
        kanban: makeKanbanMetadata({
          currentLane: "Intake",
          substate: "Ready",
          autonomyLevel: initialized ? "A1" : "A3",
          repositories: [],
          scheduler: initialized
            ? schedulerMetadata({
                runState: "idle",
                runId: null,
                attempt: 0,
                controller: "workflow-not-dispatched",
                piSession: "kanban-dispatcher-workflow-1 cockpit:7",
                lastOutcome: "Start workflow initialized",
              })
            : null,
          planningSessionCostUsd: initialized ? undefined : 1.207881,
        }),
      });
      renderWithProviders(
        <Board
          workspace={makePivanWorkspaceWithTasks([task])}
          onStartDispatcher={onStartDispatcher}
        />,
      );
      const lane = within(screen.getByLabelText("Intake lane"));
      expect(lane.getByText(task.slug)).toBeVisible();
      const card = taskCard(task);
      expect(card.getByRole("button", { name: "Start task" })).toBeEnabled();
      const detail = openDetails(card);
      expect(detail.queryByRole("button", { name: "Start task" })).toBeNull();
      expect(
        detail.getByText(initialized ? "kanban-dispatcher-workflow-1 cockpit:7" : "$1.21"),
      ).toBeVisible();
      for (const region of [detail, card]) {
        expect(region.queryByText("QA failed")).toBeNull();
        expect(
          region.queryByRole("button", { name: /Start workflow|Start dispatcher run/ }),
        ).toBeNull();
      }
    },
  );

  it.each([false, true])(
    "leaves Details closed after card Start (previously open: %s)",
    async (wasOpen) => {
      const other = makeTaskSummary({ id: "T0002", slug: "other", path: "/ws/T0002" });
      const task = makeTaskSummary({ kanban: makeKanbanMetadata({ substate: "Ready" }) });
      renderWithProviders(
        <Board
          workspace={makePivanWorkspaceWithTasks([task, other])}
          onStartDispatcher={onStartDispatcher}
        />,
      );
      if (wasOpen) {
        openDetails(taskCard(other));
        expect(screen.getByLabelText("Kanban task detail")).toHaveTextContent(other.slug);
      } else {
        expect(screen.queryByLabelText("Kanban task detail")).toBeNull();
      }
      fireEvent.click(taskCard(task).getByRole("button", { name: "Start task" }));
      expect(screen.queryByLabelText("Kanban task detail")).toBeNull();
      const dialog = within(screen.getByLabelText("Kanban start task confirmation"));
      fireEvent.click(dialog.getByRole("button", { name: "Start task" }));
      await waitFor(() =>
        expect(onStartDispatcher).toHaveBeenCalledExactlyOnceWith(task, undefined),
      );
      expect(screen.queryByLabelText("Kanban start task confirmation")).toBeNull();
      expect(screen.queryByLabelText("Kanban task detail")).toBeNull();
    },
  );

  it("does not reopen Details when Resume settles after the operator closes it", async () => {
    let finish!: () => void;
    const resume = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    const task = makeTaskSummary({
      kanban: makeKanbanMetadata({
        scheduler: schedulerMetadata({
          piSession: "recorded-rpc cockpit:7",
          piSessionPath: "/sessions/recorded.jsonl",
        }),
      }),
    });
    renderWithProviders(
      <Board
        workspace={makePivanWorkspaceWithTasks([task])}
        onResumeDispatcher={resume}
        liveCockpitSessionIds={[]}
      />,
    );
    const card = taskCard(task);
    await card.findByText("resume available");
    const detail = openDetails(card);
    const button = detail.getByRole("button", { name: "Resume task run" });
    expect(button).toBeEnabled();
    fireEvent.click(button);
    expect(resume).toHaveBeenCalledExactlyOnceWith(task);
    fireEvent.click(detail.getByRole("button", { name: "Close Kanban detail" }));
    expect(screen.queryByLabelText("Kanban task detail")).toBeNull();
    await act(async () => finish());
    expect(screen.queryByLabelText("Kanban task detail")).toBeNull();
  });

  it("shows approval choices only after opt-in and discards edits on Cancel before Start", () => {
    const dispatchableTask = makeTaskSummary({
      id: "T0148",
      slug: "pi-rpc-scheduler-poc",
      path: "/ws/epics/E0007/T0148-pi-rpc-scheduler-poc",
      kanban: kanbanMetadata({
        modeType: "Dispatcher-managed",
        currentLane: "Coding",
        substate: "Ready",
      }),
    });
    const workspace = makePivanWorkspaceWithTasks([dispatchableTask]);

    const { store } = renderWithProviders(
      <Board workspace={workspace} onStartDispatcher={onStartDispatcher} />,
    );

    const card = screen.getByText("pi-rpc-scheduler-poc").closest("article")!;
    expect(within(card).queryByRole("button", { name: "Run Pi" })).toBeNull();
    fireEvent.click(within(card).getByText("Details"));
    const detail = screen.getByLabelText("Kanban task detail");
    expect(within(detail).queryByRole("button", { name: "Start task" })).toBeNull();

    const open = () => {
      fireEvent.click(within(card).getByRole("button", { name: "Start task" }));
      return within(screen.getByLabelText("Kanban start task confirmation"));
    };
    const hidden = open();
    expect(hidden.queryByRole("group", { name: "Approval options" })).toBeNull();
    act(() => store.dispatch(showKanbanStartApprovalOptionsSet(true)));
    fireEvent.click(hidden.getByRole("checkbox", { name: "QA manual smoke confirmation" }));
    fireEvent.click(hidden.getByRole("button", { name: "Cancel" }));
    expect(onStartDispatcher).not.toHaveBeenCalled();
    const shown = open();
    for (const name of [
      "QA manual smoke confirmation",
      "Review/PR approval before merge",
      "Deploy/release approval",
    ]) {
      const checkbox = shown.getByRole("checkbox", { name });
      expect(checkbox).not.toBeChecked();
      fireEvent.click(checkbox);
    }
    fireEvent.click(shown.getByRole("button", { name: "Start task" }));
    expect(screen.queryByRole("form", { name: "Kanban start task confirmation" })).toBeNull();
    expect(within(card).getByRole("button", { name: "Start task" })).toBeDisabled();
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
        <Board
          workspace={makePivanWorkspaceWithTasks([unfinished])}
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
        <Board
          workspace={makePivanWorkspaceWithTasks([task])}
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
      await waitFor(() =>
        expect(within(card).getByRole("button", { name: "Resume task" })).toBeEnabled(),
      );
      fireEvent.click(within(card).getByRole("button", { name: "Details" }));
      expect(screen.getByLabelText("Kanban task detail")).toBeDefined();
      fireEvent.click(within(card).getByRole("button", { name: "Resume task" }));
      expect(onResumeDispatcher).toHaveBeenCalledTimes(2);
      expect(onResumeDispatcher).toHaveBeenLastCalledWith(task);
      expect(screen.queryByLabelText("Kanban task detail")).toBeNull();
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
      <Board
        workspace={makePivanWorkspaceWithTasks([task])}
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
      <Board
        workspace={makePivanWorkspaceWithTasks([task])}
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
      <Board
        workspace={makePivanWorkspaceWithTasks([task])}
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
        kanban: kanbanMetadata({
          scheduler: schedulerMetadata({
            runState: "succeeded",
            piSession: "recorded-rpc cockpit:7",
            piSessionPath: path,
          }),
        }),
      });
    const board = (path: string) => (
      <Board
        workspace={makePivanWorkspaceWithTasks([fixture(path)])}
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

  it.each([
    { name: "closed running", lane: "Coding", runState: "running", substate: "Running" },
    { name: "closed review", lane: "Review/PR", runState: "needs-operator", substate: "PR open" },
    { name: "blocked", lane: "Review/PR", runState: "blocked", substate: "Blocked" },
  ] as const)(
    "routes Details Resume for $name without changing saved task state",
    async ({ lane, runState, substate }) => {
      const path = "/sessions/recorded.jsonl";
      vi.mocked(piRpcResolveSessionPath).mockResolvedValueOnce(path);
      const blocked = runState === "blocked";
      const pr = {
        number: 17,
        state: blocked ? "MERGED" : "open",
        ci: "green",
        url: null,
        taskLink: null,
      };
      const task = makeTaskSummary({
        statusText: blocked ? "🔴 Blocked" : "🟡 In progress",
        kanban: kanbanMetadata({
          modeType: "Dispatcher-managed",
          currentLane: lane,
          substate,
          repositories: [
            {
              name: "gui",
              baseBranch: "main",
              featureBranch: "feature",
              deployTarget: null,
              pullRequests: [pr],
            },
          ],
          scheduler: schedulerMetadata({
            runState,
            piSession: "recorded-rpc cockpit:7",
            piSessionPath: path,
          }),
        }),
      });
      renderWithProviders(
        <Board
          workspace={makePivanWorkspaceWithTasks([task])}
          onResumeDispatcher={onResumeDispatcher}
          liveCockpitSessionIds={[]}
        />,
      );
      const card = taskCard(task);
      await card.findByText("resume available");
      expect(piRpcResolveSessionPath).toHaveBeenCalledWith(path);
      const detail = openDetails(card);
      if (lane === "Review/PR") {
        expect(detail.getByText("Delivery")).toBeVisible();
        expect(detail.getByLabelText("Repository PR and CI evidence")).toHaveTextContent(
          `review ${pr.state} · CI green`,
        );
      }
      if (blocked) {
        expect(detail.getByText("🔴 Blocked")).toBeVisible();
        expect(detail.getAllByText("blocked").length).toBeGreaterThan(0);
      }
      expect(
        detail.queryByText(/needs operator review|Task lifecycle status is not dispatchable/),
      ).toBeNull();
      const resume = detail.getByRole("button", { name: "Resume task run" });
      expect(resume).toBeEnabled();
      fireEvent.click(resume);
      expect(onResumeDispatcher).toHaveBeenCalledExactlyOnceWith(task);
      expect(task.kanban).toMatchObject({ substate, scheduler: { runState } });
    },
  );

  it.each(["no recorded path", "missing file", "still live"])(
    "withholds Details Resume for %s",
    async (scenario) => {
      const path = scenario === "no recorded path" ? null : "/sessions/recorded.jsonl";
      if (scenario === "missing file")
        vi.mocked(piRpcResolveSessionPath).mockResolvedValueOnce(null);
      const task = makeTaskSummary({
        kanban: kanbanMetadata({
          modeType: "Dispatcher-managed",
          currentLane: "Review/PR",
          scheduler: schedulerMetadata({
            runState: "needs-operator",
            piSession: "recorded-rpc cockpit:7",
            piSessionPath: path,
          }),
        }),
      });
      renderWithProviders(
        <Board
          workspace={makePivanWorkspaceWithTasks([task])}
          onResumeDispatcher={onResumeDispatcher}
          liveCockpitSessionIds={scenario === "still live" ? [7] : []}
        />,
      );
      await act(async () => {});
      if (scenario === "missing file") expect(piRpcResolveSessionPath).toHaveBeenCalledWith(path);
      if (!path) expect(piRpcResolveSessionPath).not.toHaveBeenCalled();
      const card = taskCard(task);
      expect(card.queryByText("resume available")).toBeNull();
      expect(openDetails(card).queryByRole("button", { name: "Resume task run" })).toBeNull();
    },
  );

  it("shows active run details without manual dispatcher outcome controls", () => {
    const dispatchableTask = makeTaskSummary({
      id: "T0148",
      slug: "pi-rpc-scheduler-poc",
      path: "/ws/epics/E0007/T0148-pi-rpc-scheduler-poc",
      kanban: kanbanMetadata({
        modeType: "Dispatcher-managed",
        currentLane: "Coding",
        substate: "Ready",
        scheduler: schedulerMetadata({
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
    renderWithProviders(<Board workspace={workspace} onStartDispatcher={onStartDispatcher} />);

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

  it("reads Git only for Details and shows dirty state beside stored PR evidence", async () => {
    const branch = "feature";
    const name = "pivan";
    const url = "https://github.com/example/pivan/pull/5";
    const task = makeTaskSummary({
      kanban: kanbanMetadata({
        repositories: [
          {
            name,
            baseBranch: "main",
            featureBranch: branch,
            deployTarget: null,
            pullRequests: [
              { number: 5, url, state: "clean", ci: "green", taskLink: "/ws/other/checklist.md" },
            ],
          },
        ],
      }),
    });
    const observed: GitRepoStatus = {
      repoRoot: "/ws/worktrees/pivan/feature",
      displayName: `${name} / ${branch}`,
      rootKind: "feature-worktree",
      rootKindLabel: "Feature worktree",
      repoName: name,
      worktreeName: branch,
      branch,
      upstream: "origin/feature",
      aheadBy: 1,
      behindBy: 0,
      files: [{ path: "/ws/src/file.ts", repoRelativePath: "src/file.ts", status: "M" }],
    };
    vi.mocked(listAllGitChanges).mockResolvedValueOnce([observed]);
    const workspace = makePivanWorkspaceWithTasks([task]);
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));
    renderWithProviders(<Board workspace={workspace} />, { store });
    expect(listAllGitChanges).not.toHaveBeenCalled();
    const card = taskCard(task);
    expect(card.queryByText("1 dirty file")).toBeNull();
    const detail = openDetails(card);
    const branchContext = within(detail.getByLabelText("Repository branch context"));
    expect(await branchContext.findByText("1 dirty file")).toBeVisible();
    expect(branchContext.getByText(/pivan \/ feature · Feature worktree/)).toBeVisible();
    expect(branchContext.getByText(/base main · 1 PR/)).toBeVisible();
    const evidence = within(detail.getByRole("region", { name: "PR/CI section" }));
    const link = evidence.getByRole("link", { name: url });
    expect(link).toHaveAttribute("href", url);
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(evidence.getByLabelText("Repository PR and CI evidence")).toHaveTextContent(
      "review clean · CI green",
    );
    expect(detail.queryByText(/\/ws\/other\/checklist\.md/)).toBeNull();
    expect(detail.queryByLabelText("Current blockers and gates")).toBeNull();
  });

  it("hides guardrail entry UI while preserving card guardrail overlays", () => {
    const workspace = makePivanWorkspaceWithTasks([
      makeTaskSummary({
        id: "T0144",
        slug: "guardrails",
        path: "/ws/epics/E0007/T0144-guardrails",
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
          lock: { owner: "Kanban Agent", started: "2026-07-02T10:57:00Z" },
          createdBy: "Other Agent",
        }),
        makeTaskSummary({
          id: "T0471",
          slug: "created-task",
          path: "/ws/epics/E0007/T0471-created-task",
          lock: null,
          createdBy: "kanban agent",
        }),
        makeTaskSummary({
          id: "T0472",
          slug: "other-task",
          path: "/ws/epics/E0007/T0472-other-task",
          lock: { owner: "Other Agent", started: "2026-07-02T10:58:00Z" },
          createdBy: "Another Agent",
        }),
      ],
      { workspaceOverrides: { currentUser: { name: "Kanban Agent", error: null } } },
    );

    renderBoardWithEditorToolbar({
      workspace,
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
          lock: { owner: "Kanban Agent", started: "2026-07-02T10:57:00Z" },
        }),
        makeTaskSummary({
          id: "T0471",
          slug: "other-task",
          path: "/ws/epics/E0007/T0471-other-task",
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
    renderWithProviders(<Board workspace={null} />);
    expect(screen.getByText("Workspace unavailable")).toBeDefined();
  });
});
