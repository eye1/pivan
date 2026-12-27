import { act, fireEvent, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { KanbanBoardPane } from "../features/kanban/ui/KanbanBoardPane";
import { loadKanbanFilterPrefs } from "../features/kanban/ui/kanbanBoardUi";
import * as piRpc from "../services/piRpc";
import * as piRpcEvents from "../services/piRpcEvents";
import { capturedBindings } from "./callbackCapture";
import {
  Board,
  onOpenArtifact,
  onOpenTask,
  openDetails,
  renderBoardWithEditorToolbar,
  renderWorkspace,
  taskCard,
  type TestFilterToolbarState,
} from "./factories/kanbanBoardPane";
import {
  makeKanbanGuardrail,
  makeKanbanMetadata,
  makeKanbanScheduler,
  makePivanWorkspaceWithTasks,
  makeTaskSummary,
} from "./factories/index";
import { renderWithProviders } from "./test-utils";
import type { KanbanMetadata } from "../shared/kanban";

const onStartDispatcher = vi.fn(async () => {});
const kanbanMetadata = (overrides: Partial<KanbanMetadata> = {}) =>
  makeKanbanMetadata({
    modeType: "Hybrid",
    handoffNextAction: "Review explicit metadata.",
    guardrails: [
      makeKanbanGuardrail(),
      makeKanbanGuardrail({ label: "Smoke passed", checked: false }),
    ],
    repositories: makeKanbanMetadata().repositories.map((repo) => ({
      ...repo,
      pullRequests: [{ number: 1, url: null, state: "open", ci: null, taskLink: null }],
    })),
    ...overrides,
  });

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
});

describe("Kanban board presentation", () => {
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
    expect(openDetails(taskCard(task)).getByRole("note")).toBeVisible();
    expect(start).not.toHaveBeenCalled();
    expect(workspace).toEqual(before);
  });

  it("shows a neutral, accessible count on the card with friction only", () => {
    const tasks = [2, 0, undefined].map((unprocessedFrictionCount, index) => {
      const id = `T000${index + 1}`;
      return makeTaskSummary({
        id,
        slug: `friction-test-${index}`,
        path: `/ws/epics/E0007/${id}-friction-test-${index}`,
        unprocessedFrictionCount,
      });
    });
    renderWorkspace(makePivanWorkspaceWithTasks(tasks));
    const card = (index: number) => within(screen.getByText(tasks[index].slug).closest("article")!);
    const badge = card(0).getByRole("note", { name: "2 unprocessed friction entries" });
    expect(badge.className).toBe("kanban-badge neutral");
    for (const index of [1, 2]) {
      expect(card(index).queryByRole("note", { name: /friction/ })).toBeNull();
    }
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

  it("shows blocked and QA badges independently without coloring cards", () => {
    const running = makeKanbanScheduler();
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
      const badge = within(card).getByRole("note", {
        name: /other #42: open not confirmed; pivan #42: open not confirmed/,
      });
      expect(badge).toHaveClass("neutral");
      expect(screen.getByLabelText("Done lane").contains(card)).toBe(true);
    },
  );

  it.each(["merged", "closed", "unknown", null])(
    "does not infer open from URL/CI for %s",
    (state) => {
      const task = makeTaskSummary({
        statusText: "✅ Done",
        terminalAt: new Date().toISOString(),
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
      expect(within(screen.getByLabelText("Card overlays")).queryByRole("note")).toBeNull();
    },
  );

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

  it("opens Details explicitly and keeps its close control outside the scrolling content", () => {
    const task = makeTaskSummary({
      goalText: "A task-specific brief.",
      progressPercent: 75,
      unprocessedFrictionCount: 2,
      statusText: "✅ Done",
      kanban: kanbanMetadata({ currentLane: "Done" }),
    });
    localStorage.setItem("pivan.kanban-filters", JSON.stringify({ taskAgeFilter: "all" }));
    renderWorkspace(makePivanWorkspaceWithTasks([task]));
    expect(screen.queryByLabelText("Kanban task detail")).toBeNull();
    const card = taskCard(task);
    expect(card.getByLabelText("Epic E0007")).toBeVisible();
    const detail = openDetails(card);
    const close = detail.getByRole("button", { name: "Close Kanban detail" });
    const content = detail.getByLabelText("Kanban task detail content");
    const header = close.closest("header")!;
    expect(header).toHaveClass("kanban-detail-header");
    const title = within(header.querySelector<HTMLElement>(".kanban-detail-title-row")!);
    expect(title.getByText(`${task.id} — ${task.slug}`)).toBeVisible();
    expect(title.getAllByText("75%")).toHaveLength(1);
    expect(title.getByRole("note", { name: "2 unprocessed friction entries" })).toBeVisible();
    expect(content).toHaveClass("kanban-detail-content-kanban");
    expect(content).not.toContainElement(close);
    expect(detail.getByText(task.goalText!)).toBeVisible();
    expect(detail.getByLabelText("Repository PR and CI evidence")).toHaveTextContent(
      "CI Not recorded",
    );
    fireEvent.click(close);
    expect(screen.queryByLabelText("Kanban task detail")).toBeNull();
  });

  it.each(["initialized", "planning cost only"])(
    "keeps %s work startable in Intake without a false QA badge",
    async (scenario) => {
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
            ? makeKanbanScheduler({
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
      const readSessions = vi.spyOn(piRpc, "readTaskSessions").mockResolvedValue({
        rows: initialized
          ? []
          : [
              {
                kind: "planning",
                model: null,
                knownCostUsd: 1.207881,
                incomplete: false,
                turns: null,
                workingMs: null,
                timeIncomplete: true,
              },
            ],
        reviewed: "no",
      });
      try {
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
        if (initialized) {
          expect(detail.getByText("kanban-dispatcher-workflow-1 cockpit:7")).toBeVisible();
        } else {
          const sessions = await detail.findByRole("list", {
            name: "Sessions by model, turns, working time and cost",
          });
          const [row] = within(sessions).getAllByRole("listitem");
          expect(row).toHaveTextContent("Unknown turns Unknown $1.21");
          expect(readSessions).toHaveBeenCalledWith(task.path);
        }
        for (const region of [detail, card]) {
          expect(region.queryByText("QA failed")).toBeNull();
          expect(
            region.queryByRole("button", { name: /Start workflow|Start dispatcher run/ }),
          ).toBeNull();
        }
      } finally {
        readSessions.mockRestore();
      }
    },
  );

  it("refreshes the open Sessions card after any Pi session goes idle", async () => {
    const task = makeTaskSummary({ kanban: makeKanbanMetadata() });
    const readSessions = vi.spyOn(piRpc, "readTaskSessions");
    const listenDone = vi.spyOn(piRpcEvents, "onPiRpcDone").mockResolvedValue(() => undefined);
    const sessionDetails = (knownCostUsd: number, workingMs: number, turns: number) => ({
      rows: [
        {
          kind: "planning" as const,
          model: "fixture/planner",
          knownCostUsd,
          incomplete: false,
          turns,
          workingMs,
          timeIncomplete: false,
        },
      ],
      reviewed: "no" as const,
    });
    readSessions.mockResolvedValue(sessionDetails(1.25, 30_000, 1));
    try {
      renderWorkspace(makePivanWorkspaceWithTasks([task]));
      const detail = openDetails(taskCard(task));
      const sessions = within(
        await detail.findByRole("list", {
          name: "Sessions by model, turns, working time and cost",
        }),
      );
      expect(sessions.getAllByRole("listitem")[0]).toHaveTextContent("1 turn 1 min $1.25");
      readSessions.mockResolvedValue(sessionDetails(2.5, 120_000, 42));
      act(() => listenDone.mock.calls[0][0]({ sessionId: "unrelated-session" }));
      expect(
        await within(sessions.getAllByRole("listitem")[0]).findByText("42 turns"),
      ).toBeVisible();
      expect(sessions.getAllByRole("listitem")[0]).toHaveTextContent("42 turns 2 min $2.50");
      expect(readSessions).toHaveBeenLastCalledWith(task.path);
    } finally {
      readSessions.mockRestore();
      listenDone.mockRestore();
    }
  });

  it("shows repository evidence for a finished task without PR records", () => {
    localStorage.setItem("pivan.kanban-filters", JSON.stringify({ taskAgeFilter: "all" }));
    const task = makeTaskSummary({
      statusText: "✅ Done",
      completedAt: "2026-07-21T12:00:00Z",
      kanban: kanbanMetadata({
        currentLane: "Done",
        implementationStartedAt: "2026-07-21T10:00:00Z",
      }),
    });
    renderWorkspace(makePivanWorkspaceWithTasks([task]));
    const detail = openDetails(taskCard(task));
    expect(detail.getByLabelText("Repository PR and CI evidence")).toBeVisible();
    expect(detail.queryByLabelText("Pull request CI states")).toBeNull();
  });

  it("shows active run details without manual dispatcher outcome controls", () => {
    const dispatchableTask = makeTaskSummary({
      id: "T0148",
      slug: "pi-rpc-scheduler-poc",
      path: "/ws/epics/E0007/T0148-pi-rpc-scheduler-poc",
      kanban: kanbanMetadata({
        modeType: "Dispatcher-managed",
        currentLane: "Coding",
        substate: "Ready",
        scheduler: makeKanbanScheduler({
          controller: "gui-kanban-dispatcher",
          runId: "workflow-1",
          piSession: "kanban-dispatcher-workflow-1 cockpit:7",
          started: "2026-06-05 10:15",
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
  });

  it("preserves card guardrail overlays", () => {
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
    expect(card.querySelector(".kanban-progress-badge")).toHaveTextContent("75%");
    expect(
      within(card).getByLabelText("Card overlays").querySelectorAll(".kanban-badge.danger"),
    ).toHaveLength(1);
  });

  it("retains raw transition history disclosure in task detail", () => {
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

    const rawSummary = within(detail).getByText("Raw transitions and warnings");
    expect(rawSummary.closest("details")!.open).toBe(false);
    expect(within(detail).getByText(/Implementation → Validation/)).not.toBeVisible();
    fireEvent.click(rawSummary);
    expect(within(detail).getByText(/Implementation → Validation/)).toBeVisible();
  });

  it("labels the My tasks and age controls together and explains unavailable assignee identity", () => {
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

    const assignee = within(screen.getByRole("group", { name: "Assignee" }));
    expect(assignee.getByLabelText("My tasks")).toBeDisabled();
    expect(assignee.getByLabelText("My tasks")).not.toBeChecked();
    expect(assignee.getByLabelText("Task age")).toBeEnabled();
    expect(
      screen.getByText(/My tasks is unavailable: git config user.name is not set/),
    ).toBeDefined();
    expect(screen.getByText("owned-task")).toBeDefined();
    expect(screen.getByText("other-task")).toBeDefined();
  });

  it("falls back to the default toolbar after invalid saved filter JSON", () => {
    localStorage.setItem("pivan.kanban-filters", "broken");
    renderBoardWithEditorToolbar({ workspace: makePivanWorkspaceWithTasks([]) });
    const toolbar = screen.getByRole("button", { name: "Filters" });
    expect(toolbar).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toolbar);
    expect(screen.getByLabelText("Task age")).toHaveValue("7d");
  });

  it("renders an empty state when workspace is unavailable", () => {
    const { container } = renderWithProviders(<Board workspace={null} />);
    expect(container.querySelector(".empty-state")).toBeVisible();
  });
});
