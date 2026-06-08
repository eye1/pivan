import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { KanbanBoardPane } from "../components/KanbanBoardPane";
import { makeTaskSummary, makeWorkspaceSummary } from "./factories";
import type { GitRepoStatus, KanbanMetadata } from "../types";

vi.mock("../services/workspace", () => ({
  readWorkspaceAssetDataUrl: vi.fn(() => Promise.resolve("data:image/png;base64,abc")),
}));

const onOpenTask = vi.fn();
const onOpenArtifact = vi.fn();
const onStartWorkflow = vi.fn(() => Promise.resolve());
const onStartDispatcher = vi.fn(() => Promise.resolve());
const onResumeDispatcher = vi.fn(() => Promise.resolve());
const onRecordDispatcherOutcome = vi.fn(() => Promise.resolve());

function kanbanMetadata(overrides: Partial<KanbanMetadata> = {}): KanbanMetadata {
  return {
    modeType: "Hybrid",
    autonomyLevel: "A2",
    ownerSession: "agent",
    lastUpdated: "2026-06-03 19:50",
    currentLane: "Review/PR",
    substate: "Needs operator",
    returnCount: 0,
    targetReturnLane: null,
    repos: ["repohub-gui"],
    baseBranch: "origin/main",
    featureBranch: "e0007-test",
    pr: "#1",
    deployTarget: "none",
    guardrails: [
      {
        label: "Tests passed",
        checked: true,
        status: null,
        group: null,
        evidence: null,
        reason: null,
        command: null,
      },
      {
        label: "Smoke passed",
        checked: false,
        status: null,
        group: null,
        evidence: null,
        reason: null,
        command: null,
      },
    ],
    handoffNextAction: "Review explicit metadata.",
    handoffResumePrompt: "Resume with the PR detail rail.",
    handoffEvidence: "Trace entry 19:50.",
    transitions: [{ raw: "2026-06-03 — QA → Review/PR — Ready for review." }],
    pushback: null,
    scheduler: null,
    warnings: [],
    ...overrides,
  };
}

function renderBoard(selectedTaskPath = "/ws/epics/E0007/T140-projection-board") {
  const workspace = makeWorkspaceSummary({
    epics: [
      {
        id: "E0007",
        slug: "repohub-gui",
        path: "/ws/epics/E0007-repohub-gui",
        statusText: "🟡 In progress",
        tasks: [
          makeTaskSummary({
            id: "T140",
            slug: "projection-board",
            path: "/ws/epics/E0007/T140-projection-board",
            statusText: "🟡 In progress",
            progressPercent: 50,
            progressText: "50%",
            goalText: "Make the projection board easy to understand at a glance.",
          }),
          makeTaskSummary({
            id: "T141",
            slug: "metadata-parser",
            path: "/ws/epics/E0007/T141-metadata-parser",
            statusText: "🟡 Not started",
            progressPercent: 0,
            progressText: "0%",
          }),
        ],
      },
      {
        id: "E0008",
        slug: "other-epic",
        path: "/ws/epics/E0008-other-epic",
        statusText: "🟡 In progress",
        tasks: [
          makeTaskSummary({
            id: "T200",
            slug: "qa-task",
            path: "/ws/epics/E0008/T200-qa-task",
            statusText: "🟡 In progress",
            progressPercent: 75,
            progressText: "75%",
          }),
        ],
      },
    ],
  });
  return render(
    <KanbanBoardPane
      workspace={workspace}
      selectedTaskPath={selectedTaskPath}
      onOpenTask={onOpenTask}
      onOpenArtifact={onOpenArtifact}
    />,
  );
}

describe("KanbanBoardPane", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it("renders the board with all epics and states included by default", () => {
    renderBoard();
    expect(screen.getByTestId("kanban-board-pane")).toBeDefined();
    expect(screen.getByRole("button", { name: "Filters" }).getAttribute("aria-expanded")).toBe(
      "false",
    );
    expect(screen.queryByText("Status and overlays")).toBeNull();
    expect(screen.getByText("projection-board")).toBeDefined();
    expect(screen.getByText("metadata-parser")).toBeDefined();
    const qaCard = screen.getByText("qa-task").closest("article")!;
    expect(within(qaCard).getByText("E0008")).toBeDefined();
  });

  it("shows a task-specific card summary and richer tooltip", () => {
    renderBoard();
    expect(
      screen.getByText("Make the projection board easy to understand at a glance."),
    ).toBeDefined();
    const cardButton = screen.getByTitle(/About \(checklist Goal\): Make the projection board/i);
    expect(cardButton.getAttribute("title")).toContain("Epic: E0007");
    expect(cardButton.getAttribute("title")).toContain("Lane:");
  });

  it("filters cards by search", () => {
    renderBoard();
    fireEvent.change(screen.getByLabelText("Search Kanban cards"), {
      target: { value: "metadata" },
    });
    expect(screen.getByText("metadata-parser")).toBeDefined();
    expect(screen.queryByText("projection-board")).toBeNull();
  });

  it("shows a board-level empty state when filters hide every card", () => {
    renderBoard();
    fireEvent.change(screen.getByLabelText("Search Kanban cards"), {
      target: { value: "no-card-matches-this" },
    });
    expect(screen.getByRole("status")).toHaveTextContent(
      "No Kanban cards match the current filters. Clear filters or search to bring cards back.",
    );
  });

  it("supports persistent elimination filters and hides filtered lanes", () => {
    const { unmount } = renderBoard();
    fireEvent.click(screen.getByRole("button", { name: "Filters" }));
    expect(screen.getByText("qa-task")).toBeDefined();

    fireEvent.click(screen.getByLabelText("Epic: E0008 — other-epic"));
    expect(screen.getByText("projection-board")).toBeDefined();
    expect(screen.queryByText("qa-task")).toBeNull();

    fireEvent.click(screen.getByLabelText("Lane: Plan"));
    expect(screen.getByLabelText("Coding lane")).toBeDefined();
    expect(screen.queryByLabelText("Plan lane")).toBeNull();
    expect(screen.getByLabelText("Kanban lanes").style.gridTemplateColumns).toContain("repeat(7");

    unmount();
    renderBoard();
    expect(screen.getByRole("button", { name: "Filters" }).getAttribute("aria-expanded")).toBe(
      "true",
    );
    expect(screen.getByLabelText("Lane: Coding")).toBeChecked();
    expect(screen.getByLabelText("Lane: Plan")).not.toBeChecked();
  });

  it("includes done tasks by default and supports explicit done elimination", () => {
    const workspace = makeWorkspaceSummary({
      epics: [
        {
          id: "E0007",
          slug: "repohub-gui",
          path: "/ws/epics/E0007-repohub-gui",
          statusText: "🟡 In progress",
          tasks: [
            makeTaskSummary({ id: "T001", slug: "closed-task", statusText: "✅ Done" }),
            makeTaskSummary({ id: "T002", slug: "active-task", statusText: "🟡 In progress" }),
          ],
        },
      ],
    });

    render(
      <KanbanBoardPane
        workspace={workspace}
        selectedTaskPath={null}
        onOpenTask={onOpenTask}
        onOpenArtifact={onOpenArtifact}
      />,
    );

    expect(screen.getByText("active-task")).toBeDefined();
    expect(screen.getByText("closed-task")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Filters" }));
    fireEvent.click(screen.getByLabelText("Status: Done"));
    expect(screen.queryByText("closed-task")).toBeNull();
  });

  it("renders explicit kanban metadata and detail rail sections", () => {
    const workspace = makeWorkspaceSummary({
      epics: [
        {
          id: "E0007",
          slug: "repohub-gui",
          path: "/ws/epics/E0007-repohub-gui",
          statusText: "🟡 In progress",
          tasks: [
            makeTaskSummary({
              id: "T141",
              slug: "metadata-parser",
              path: "/ws/epics/E0007/T141-metadata-parser",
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
              }),
            }),
          ],
        },
      ],
    });

    render(
      <KanbanBoardPane
        workspace={workspace}
        selectedTaskPath={null}
        onOpenTask={onOpenTask}
        onOpenArtifact={onOpenArtifact}
      />,
    );

    expect(screen.queryByLabelText("Kanban task detail")).toBeNull();
    const card = screen.getByText("metadata-parser").closest("article")!;
    expect(within(card).getByText("E0007")).toBeDefined();
    expect(within(card).queryByText("PR ready")).toBeNull();
    expect(within(card).queryByText("kanban.md")).toBeNull();
    expect(within(card).queryByText("Guardrails 1/2")).toBeNull();
    expect(within(card).getByText(/Review explicit metadata\./)).toBeDefined();

    fireEvent.click(within(card).getByText("Details"));
    const detail = screen.getByLabelText("Kanban task detail");
    expect(within(detail).getByText("Task brief")).toBeDefined();
    expect(
      within(detail).getByText("Make metadata easy to review from the detail rail."),
    ).toBeDefined();
    expect(
      within(detail).getByText(/Phase 4 — Open PR and capture smoke evidence\./),
    ).toBeDefined();
    expect(within(detail).getByText("Operator next step")).toBeDefined();
    expect(within(detail).getByText(/PR \/ CI \/ review state/)).toBeDefined();
    expect(within(detail).getByText("Guardrails and blockers")).toBeDefined();
    expect(within(detail).getByText("Review and branch context")).toBeDefined();
    expect(within(detail).getByText("Task files")).toBeDefined();
    expect(within(detail).queryByRole("button", { name: "Start workflow" })).toBeNull();
    expect(within(detail).queryByRole("button", { name: "Start dispatcher run" })).toBeNull();
    expect(within(detail).getByText("Advanced policy and scheduler metadata")).toBeDefined();
    expect(within(detail).getByText("Raw transitions and warnings")).toBeDefined();
    fireEvent.click(within(detail).getByText("Advanced policy and scheduler metadata"));
    expect(within(detail).getByText("Policy/debug summary")).toBeDefined();
    expect(within(detail).getByText("A2 · Local implementation")).toBeDefined();
    expect(within(detail).getByText("Integrator")).toBeDefined();
    expect(within(detail).getByText("45 min / $2")).toBeDefined();
    expect(within(detail).getByText(/no deploys, protected-branch changes/)).toBeDefined();
    expect(within(detail).getByText("Task-specific allowed actions")).toBeDefined();
    expect(within(detail).getAllByText("Run focused tests").length).toBeGreaterThan(0);
    expect(within(detail).getByText("Task-specific forbidden actions")).toBeDefined();
    expect(within(detail).getAllByText("Merge PR").length).toBeGreaterThan(0);
    expect(within(detail).queryByText("Task-specific stop conditions")).toBeNull();
    expect(within(detail).getByText("Debug: full merged policy lists")).toBeDefined();
    expect(within(detail).getByText("Dispatcher workflow run")).toBeDefined();
    expect(within(detail).getByText("Resume with the PR detail rail.")).toBeDefined();
    expect(within(detail).getByText("Trace entry 19:50.")).toBeDefined();
    expect(within(detail).getByText("e0007-test")).toBeDefined();
    fireEvent.click(within(detail).getByText("Raw transitions and warnings"));
    expect(
      within(detail).getByText("2026-06-03 — QA → Review/PR — Ready for review."),
    ).toBeDefined();
  });

  it("starts one task session for an existing eligible card", () => {
    const workflowTask = makeTaskSummary({
      id: "T157",
      slug: "start-workflow",
      path: "/ws/epics/E0007/T157-start-workflow",
      statusText: "🟡 Not started",
      progressPercent: 0,
      latestVersion: "v1",
    });
    const workspace = makeWorkspaceSummary({
      epics: [
        {
          id: "E0007",
          slug: "repohub-gui",
          path: "/ws/epics/E0007-repohub-gui",
          statusText: "🟡 In progress",
          tasks: [workflowTask],
        },
      ],
    });

    render(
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

    expect(onStartDispatcher).toHaveBeenCalledWith(workflowTask);
    expect(onStartWorkflow).not.toHaveBeenCalled();
    expect(screen.queryByLabelText("Kanban start workflow form")).toBeNull();
    expect(screen.queryByLabelText("Kanban task detail")).toBeNull();
  });

  it("shows a clear initialized-workflow next action without false failure state", () => {
    const initializedTask = makeTaskSummary({
      id: "T161",
      slug: "ci-cargo-udeps-stabilization",
      path: "/ws/epics/E0007/T161-ci-cargo-udeps-stabilization",
      statusText: "🟡 Not started",
      progressPercent: 0,
      kanban: kanbanMetadata({
        modeType: "Dispatcher-managed",
        autonomyLevel: "A1",
        currentLane: "Plan",
        substate: "Ready",
        pr: null,
        handoffNextAction: "Start T161 by reading checklist.md, plan.md, trace.md, and kanban.md.",
        forbiddenActions:
          "create new task records; hidden board state; merge; deploy; protected branch changes; bypass failed guardrails".split(
            "; ",
          ),
        stopConditions:
          "unclear scope; unsafe branch state; failed validation needing judgment; operator approval required".split(
            "; ",
          ),
        scheduler: {
          runState: "idle",
          runId: null,
          attempt: 0,
          controller: "workflow-not-dispatched",
          piSession: "kanban-dispatcher-workflow-1 cockpit:7",
          started: null,
          deadline: null,
          lastHeartbeat: null,
          pauseRequested: "no",
          stopRequested: "no",
          stopReason: "none",
          lastOutcome: "Start workflow initialized",
        },
        guardrails: [],
      }),
    });
    const workspace = makeWorkspaceSummary({
      epics: [
        {
          id: "E0007",
          slug: "repohub-gui",
          path: "/ws/epics/E0007-repohub-gui",
          statusText: "🟡 In progress",
          tasks: [initializedTask],
        },
      ],
    });

    render(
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
    expect(within(card).queryByRole("button", { name: "Start workflow" })).toBeNull();
    expect(within(card).queryByRole("button", { name: "Start dispatcher run" })).toBeNull();
    expect(within(card).getByRole("button", { name: "Start task" })).toBeEnabled();

    fireEvent.click(within(card).getByText("Details"));
    const detail = screen.getByLabelText("Kanban task detail");
    expect(within(detail).queryByText("QA failed")).toBeNull();
    expect(within(detail).queryByRole("button", { name: "Start workflow" })).toBeNull();
    expect(within(detail).queryByRole("button", { name: "Start dispatcher run" })).toBeNull();
    expect(within(detail).getByRole("button", { name: "Start task" })).toBeEnabled();
    expect(within(detail).getByText("Advanced policy and scheduler metadata")).toBeDefined();
    expect(within(detail).getByText("Raw transitions and warnings")).toBeDefined();
    expect(within(detail).getByText(/kanban-dispatcher-workflow-1 cockpit:7/)).toBeDefined();
  });

  it("starts a single-card dispatcher run for an eligible card", () => {
    const dispatchableTask = makeTaskSummary({
      id: "T148",
      slug: "pi-rpc-scheduler-poc",
      path: "/ws/epics/E0007/T148-pi-rpc-scheduler-poc",
      statusText: "🟡 In progress",
      progressPercent: 50,
      kanban: kanbanMetadata({
        modeType: "Dispatcher-managed",
        currentLane: "Coding",
        substate: "Ready",
      }),
    });
    const workspace = makeWorkspaceSummary({
      epics: [
        {
          id: "E0007",
          slug: "repohub-gui",
          path: "/ws/epics/E0007-repohub-gui",
          statusText: "🟡 In progress",
          tasks: [dispatchableTask],
        },
      ],
    });

    render(
      <KanbanBoardPane
        workspace={workspace}
        selectedTaskPath={null}
        onOpenTask={onOpenTask}
        onOpenArtifact={onOpenArtifact}
        onStartDispatcher={onStartDispatcher}
        onRecordDispatcherOutcome={onRecordDispatcherOutcome}
      />,
    );

    const card = screen.getByText("pi-rpc-scheduler-poc").closest("article")!;
    expect(within(card).queryByRole("button", { name: "Run Pi" })).toBeNull();
    fireEvent.click(within(card).getByText("Details"));
    const detail = screen.getByLabelText("Kanban task detail");
    expect(within(detail).getByRole("button", { name: "Start task" })).toBeEnabled();

    fireEvent.click(within(detail).getByRole("button", { name: "Start task" }));
    expect(onStartDispatcher).toHaveBeenCalledWith(dispatchableTask);
  });

  it("shows resume action for a recorded running session that is no longer live", () => {
    const interruptedTask = makeTaskSummary({
      id: "T170",
      slug: "kanban-pi-session-traceability-resume",
      path: "/ws/epics/E0007/T170-kanban-pi-session-traceability-resume",
      statusText: "🟡 In progress",
      progressPercent: 60,
      kanban: kanbanMetadata({
        modeType: "Dispatcher-managed",
        currentLane: "Coding",
        substate: "Running",
        scheduler: {
          runState: "running",
          runId: "workflow-1",
          attempt: 1,
          controller: "gui-kanban-one-click",
          piSession: "kanban-task-workflow-1 cockpit:7",
          started: "2026-06-05 10:15",
          deadline: "2026-06-05 10:45",
          lastHeartbeat: "2026-06-05 10:20",
          pauseRequested: "no",
          stopRequested: "no",
          stopReason: "none",
          lastOutcome: "Pi RPC session started",
        },
      }),
    });
    const workspace = makeWorkspaceSummary({
      epics: [
        {
          id: "E0007",
          slug: "repohub-gui",
          path: "/ws/epics/E0007-repohub-gui",
          statusText: "🟡 In progress",
          tasks: [interruptedTask],
        },
      ],
    });

    render(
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
    expect(within(card).getByText("resume available")).toBeDefined();
    fireEvent.click(within(card).getByText("Details"));
    const detail = screen.getByLabelText("Kanban task detail");
    expect(within(detail).getByRole("button", { name: "Resume task run" })).toBeEnabled();

    fireEvent.click(within(detail).getByRole("button", { name: "Resume task run" }));
    expect(onResumeDispatcher).toHaveBeenCalledWith(interruptedTask);
  });

  it("records a single-card dispatcher outcome from active run detail controls", () => {
    const dispatchableTask = makeTaskSummary({
      id: "T148",
      slug: "pi-rpc-scheduler-poc",
      path: "/ws/epics/E0007/T148-pi-rpc-scheduler-poc",
      statusText: "🟡 In progress",
      progressPercent: 50,
      kanban: kanbanMetadata({
        modeType: "Dispatcher-managed",
        currentLane: "Coding",
        substate: "Ready",
        scheduler: {
          runState: "running",
          runId: "workflow-1",
          attempt: 1,
          controller: "gui-kanban-dispatcher",
          piSession: "kanban-dispatcher-workflow-1 cockpit:7",
          started: "2026-06-05 10:15",
          deadline: "2026-06-05 10:45",
          lastHeartbeat: "2026-06-05 10:20",
          pauseRequested: "no",
          stopRequested: "no",
          stopReason: "none",
          lastOutcome: "Pi RPC session started",
        },
      }),
    });
    const workspace = makeWorkspaceSummary({
      epics: [
        {
          id: "E0007",
          slug: "repohub-gui",
          path: "/ws/epics/E0007-repohub-gui",
          statusText: "🟡 In progress",
          tasks: [dispatchableTask],
        },
      ],
    });
    vi.spyOn(window, "prompt").mockReturnValueOnce("handoff complete");

    render(
      <KanbanBoardPane
        workspace={workspace}
        selectedTaskPath={null}
        onOpenTask={onOpenTask}
        onOpenArtifact={onOpenArtifact}
        onStartDispatcher={onStartDispatcher}
        onRecordDispatcherOutcome={onRecordDispatcherOutcome}
      />,
    );

    const card = screen.getByText("pi-rpc-scheduler-poc").closest("article")!;
    fireEvent.click(within(card).getByText("Details"));
    const detail = screen.getByLabelText("Kanban task detail");
    expect(within(detail).getByText("kanban-dispatcher-workflow-1 cockpit:7")).toBeDefined();
    expect(within(detail).getByRole("button", { name: "Start task" })).toBeDisabled();
    expect(within(detail).getByRole("button", { name: "Record success" })).toBeEnabled();

    fireEvent.click(within(detail).getByRole("button", { name: "Record success" }));
    expect(onRecordDispatcherOutcome).toHaveBeenCalledWith(
      dispatchableTask,
      "succeeded",
      "handoff complete",
    );
  });

  it("renders read-only branch and PR status from git root metadata", () => {
    const workspace = makeWorkspaceSummary({
      epics: [
        {
          id: "E0007",
          slug: "repohub-gui",
          path: "/ws/epics/E0007-repohub-gui",
          statusText: "🟡 In progress",
          tasks: [
            makeTaskSummary({
              id: "T145",
              slug: "branch-pr",
              path: "/ws/epics/E0007/T145-branch-pr",
              statusText: "🟡 In progress",
              progressPercent: 85,
              kanban: kanbanMetadata({
                featureBranch: "e0007-t145",
                pr: "https://github.com/spletnik/repohub-gui/pull/5",
                prNumber: "5",
                prState: "clean",
                prCi: "green",
                prTaskLink: "epics/E0007/T145-branch-pr/v1/checklist.md",
              }),
            }),
          ],
        },
      ],
    });
    const gitStatus: GitRepoStatus = {
      repoRoot: "/ws/repos/_worktrees/repohub-gui/e0007-t145",
      displayName: "repohub-gui / e0007-t145",
      rootKind: "feature-worktree",
      rootKindLabel: "Feature worktree",
      repoName: "repohub-gui",
      worktreeName: "e0007-t145",
      branch: "e0007-t145",
      upstream: "origin/e0007-t145",
      aheadBy: 1,
      behindBy: 0,
      files: [{ path: "/ws/src/file.ts", repoRelativePath: "src/file.ts", status: "M" }],
    };

    render(
      <KanbanBoardPane
        workspace={workspace}
        selectedTaskPath={null}
        onOpenTask={onOpenTask}
        onOpenArtifact={onOpenArtifact}
        allReposGitStatus={[gitStatus]}
      />,
    );

    const card = screen.getByText("branch-pr").closest("article")!;
    expect(within(card).queryByText("1 dirty file")).toBeNull();

    fireEvent.click(within(card).getByText("Details"));
    const detail = screen.getByLabelText("Kanban task detail");
    expect(within(detail).getByText(/PR recorded · clean · CI green/)).toBeDefined();
    expect(
      within(detail).getByText(/epics\/E0007\/T145-branch-pr\/v1\/checklist.md/),
    ).toBeDefined();
    expect(within(detail).getAllByText(/Feature worktree/).length).toBeGreaterThan(0);
    expect(within(detail).getByText("origin/e0007-t145")).toBeDefined();
    expect(within(detail).getByText("ahead 1")).toBeDefined();
    expect(within(detail).getByText(/Read-only: push, merge, deploy/)).toBeDefined();
  });

  it("renders richer guardrail states and opens guardrail capture", () => {
    const onApplyGuardrail = vi.fn().mockResolvedValue(undefined);
    const workspace = makeWorkspaceSummary({
      epics: [
        {
          id: "E0007",
          slug: "repohub-gui",
          path: "/ws/epics/E0007-repohub-gui",
          statusText: "🟡 In progress",
          tasks: [
            makeTaskSummary({
              id: "T144",
              slug: "guardrails",
              path: "/ws/epics/E0007/T144-guardrails",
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
          ],
        },
      ],
    });

    render(
      <KanbanBoardPane
        workspace={workspace}
        selectedTaskPath={null}
        onOpenTask={onOpenTask}
        onOpenArtifact={onOpenArtifact}
        onApplyGuardrail={onApplyGuardrail}
      />,
    );

    const card = screen.getByText("guardrails").closest("article")!;
    expect(within(card).getByText("QA failed")).toBeDefined();
    expect(within(card).queryByText("needs smoke")).toBeNull();
    fireEvent.click(within(card).getByText("Details"));
    const detail = screen.getByLabelText("Kanban task detail");
    expect(within(detail).getByText(/failed · Smoke · evidence: trace 14:00/)).toBeDefined();
    expect(within(detail).getByText("Create pushback")).toBeDefined();

    fireEvent.click(within(detail).getByText("Record result"));
    expect(screen.getByLabelText("Kanban guardrail form")).toBeDefined();
    expect(screen.getByDisplayValue("Smoke passed")).toBeDefined();
    expect(screen.getByDisplayValue("trace 14:00")).toBeDefined();
  });

  it("prefills transition pushback from a failed guardrail", () => {
    const workspace = makeWorkspaceSummary({
      epics: [
        {
          id: "E0007",
          slug: "repohub-gui",
          path: "/ws/epics/E0007-repohub-gui",
          statusText: "🟡 In progress",
          tasks: [
            makeTaskSummary({
              id: "T144",
              slug: "guardrails",
              path: "/ws/epics/E0007/T144-guardrails",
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
          ],
        },
      ],
    });

    render(
      <KanbanBoardPane
        workspace={workspace}
        selectedTaskPath={null}
        onOpenTask={onOpenTask}
        onOpenArtifact={onOpenArtifact}
        onApplyTransition={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    const card = screen.getByText("guardrails").closest("article")!;
    fireEvent.click(within(card).getByText("Details"));
    fireEvent.click(
      within(screen.getByLabelText("Kanban task detail")).getByText("Create pushback"),
    );
    expect(screen.getByLabelText("Kanban transition form")).toBeDefined();
    expect(screen.getByDisplayValue("Coding")).toBeDefined();
    expect(screen.getByDisplayValue("Smoke passed")).toBeDefined();
    expect(screen.getByDisplayValue("Detail rail stayed open")).toBeDefined();
    expect(screen.getByDisplayValue("scripts/dev_bridge.sh smoke")).toBeDefined();
  });

  it("opens transition modal and submits handoff fields", async () => {
    const onApplyTransition = vi.fn().mockResolvedValue(undefined);
    const workspace = makeWorkspaceSummary({
      epics: [
        {
          id: "E0007",
          slug: "repohub-gui",
          path: "/ws/epics/E0007-repohub-gui",
          statusText: "🟡 In progress",
          tasks: [
            makeTaskSummary({
              id: "T141",
              slug: "metadata-parser",
              path: "/ws/epics/E0007/T141-metadata-parser",
              statusText: "🟡 In progress",
              progressPercent: 75,
              kanban: kanbanMetadata({ currentLane: "QA", substate: "Running" }),
            }),
          ],
        },
      ],
    });

    render(
      <KanbanBoardPane
        workspace={workspace}
        selectedTaskPath={null}
        onOpenTask={onOpenTask}
        onOpenArtifact={onOpenArtifact}
        onApplyTransition={onApplyTransition}
      />,
    );

    const card = screen.getByText("metadata-parser").closest("article")!;
    fireEvent.click(within(card).getByText("Details"));
    const detail = screen.getByLabelText("Kanban task detail");
    fireEvent.click(within(detail).getByText("Raw transitions and warnings"));
    fireEvent.click(within(detail).getByText("Open transition form"));
    expect(screen.getByLabelText("Kanban transition form")).toBeDefined();

    fireEvent.change(screen.getByLabelText("Transition reason"), {
      target: { value: "Guardrails passed." },
    });
    fireEvent.change(screen.getByLabelText("Next action"), {
      target: { value: "Open PR review." },
    });
    fireEvent.change(screen.getByLabelText("Resume prompt"), {
      target: { value: "Review the PR evidence." },
    });
    fireEvent.change(screen.getByLabelText("Evidence"), {
      target: { value: "Trace entry 12:00." },
    });
    fireEvent.click(screen.getByText("Write transition"));

    expect(onApplyTransition).toHaveBeenCalledWith(
      expect.objectContaining({ id: "T141" }),
      expect.objectContaining({
        targetLane: "Review/PR",
        substate: "Ready",
        reason: "Guardrails passed.",
      }),
    );
  });

  it("requires structured pushback fields for return transitions", () => {
    const workspace = makeWorkspaceSummary({
      epics: [
        {
          id: "E0007",
          slug: "repohub-gui",
          path: "/ws/epics/E0007-repohub-gui",
          statusText: "🟡 In progress",
          tasks: [
            makeTaskSummary({
              id: "T141",
              slug: "metadata-parser",
              path: "/ws/epics/E0007/T141-metadata-parser",
              statusText: "🟡 In progress",
              progressPercent: 90,
              kanban: kanbanMetadata({ currentLane: "Review/PR", substate: "Needs operator" }),
            }),
          ],
        },
      ],
    });

    render(
      <KanbanBoardPane
        workspace={workspace}
        selectedTaskPath={null}
        onOpenTask={onOpenTask}
        onOpenArtifact={onOpenArtifact}
        onApplyTransition={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    const card = screen.getByText("metadata-parser").closest("article")!;
    fireEvent.click(within(card).getByText("Details"));
    const detail = screen.getByLabelText("Kanban task detail");
    fireEvent.click(within(detail).getByText("Raw transitions and warnings"));
    fireEvent.click(within(detail).getByText("Open transition form"));
    fireEvent.change(screen.getByLabelText("Target lane"), { target: { value: "Coding" } });

    expect(screen.getByText("Structured pushback")).toBeDefined();
    expect(screen.getByText("Enter failed check.")).toBeDefined();
    expect(screen.getByText("Enter return criteria.")).toBeDefined();
  });

  it("opens details from cards, cockpit explicitly, and artifacts from the detail rail", () => {
    renderBoard();
    const projectionCard = screen.getByText("projection-board").closest("article")!;

    fireEvent.click(screen.getByText("projection-board"));
    expect(screen.getByLabelText("Kanban task detail")).toBeDefined();
    expect(onOpenTask).not.toHaveBeenCalled();

    expect(within(projectionCard).queryByText("Expand")).toBeNull();
    expect(within(projectionCard).queryByText("Checklist")).toBeNull();

    const detail = screen.getByLabelText("Kanban task detail");
    fireEvent.click(within(detail).getByText("Open cockpit"));
    expect(onOpenTask).toHaveBeenCalledWith(
      expect.objectContaining({ id: "T140", slug: "projection-board" }),
    );

    fireEvent.click(within(detail).getByText("Checklist"));
    expect(onOpenArtifact).toHaveBeenCalledWith(
      expect.objectContaining({ id: "T140" }),
      "checklist.md",
    );
  });

  it("renders an empty state when workspace is unavailable", () => {
    render(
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
