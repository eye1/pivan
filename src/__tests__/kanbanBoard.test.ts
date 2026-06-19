import { describe, expect, it } from "vitest";
import { deriveKanbanCards, groupKanbanCardsByLane } from "../lib/kanbanBoard";
import { makeTaskSummary, makeWorkspaceSummary } from "./factories";
import type { KanbanMetadata } from "../types";

function makeKanbanMetadata(overrides: Partial<KanbanMetadata> = {}): KanbanMetadata {
  return {
    modeType: "Hybrid",
    autonomyLevel: "A2",
    ownerSession: null,
    lastUpdated: null,
    currentLane: "QA",
    substate: "Running",
    returnCount: 0,
    targetReturnLane: null,
    repos: ["repohub-gui"],
    baseBranch: "origin/main",
    featureBranch: "e0007-test",
    pr: null,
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
    ],
    handoffNextAction: "Use the explicit handoff.",
    handoffResumePrompt: null,
    handoffEvidence: null,
    transitions: [],
    pushback: null,
    scheduler: null,
    warnings: [],
    ...overrides,
  };
}

function laneForTask(overrides: Parameters<typeof makeTaskSummary>[0]) {
  const [card] = deriveKanbanCards([
    {
      id: "E0007",
      slug: "repohub-gui",
      path: "/ws/epics/E0007-repohub-gui",
      statusText: "🟡 In progress",
      tasks: [makeTaskSummary(overrides)],
    },
  ]);
  return card?.laneId;
}

function laneForProgress(progressPercent: number) {
  return laneForTask({
    statusText: "🟡 In progress",
    progressPercent,
    progressText: `${progressPercent}%`,
  });
}

describe("kanbanBoard derivation", () => {
  it.each([
    [0, "coding"],
    [24, "coding"],
    [25, "coding"],
    [44, "coding"],
    [45, "coding"],
    [69, "coding"],
    [70, "qa"],
    [84, "qa"],
    [85, "review-pr"],
    [94, "review-pr"],
    [95, "integrate"],
    [99, "integrate"],
  ] as const)("maps active progress %s to %s", (progress, laneId) => {
    expect(laneForProgress(progress)).toBe(laneId);
  });

  it("maps not-started tasks to Intake before progress bands", () => {
    expect(
      laneForTask({ statusText: "🟡 Not started", progressPercent: 0, progressText: "0%" }),
    ).toBe("intake");
  });

  it("keeps reserved proposed task statuses in Intake for normal Kanban view", () => {
    expect(laneForTask({ statusText: "🔵 Proposed", progressPercent: 0 })).toBe("intake");
  });

  it("omits unfinalized task-creation stubs from normal Kanban cards", () => {
    const cards = deriveKanbanCards([
      {
        id: "E0007",
        slug: "repohub-gui",
        path: "/ws/epics/E0007-repohub-gui",
        statusText: "🟡 In progress",
        tasks: [
          makeTaskSummary({ id: "T001", slug: "creating-stub", taskCreationState: "creating" }),
          makeTaskSummary({ id: "T002", slug: "ready-task", taskCreationState: "finalized" }),
        ],
      },
    ]);

    expect(cards.map((card) => card.task.id)).toEqual(["T002"]);
  });

  it("maps done and cancelled tasks to Done", () => {
    expect(laneForTask({ statusText: "✅ Done" })).toBe("done");
    expect(laneForTask({ statusText: "❌ Cancelled" })).toBe("done");
  });

  it("prefers explicit kanban metadata over progress-derived lanes", () => {
    const [card] = deriveKanbanCards([
      {
        id: "E0007",
        slug: "repohub-gui",
        path: "/ws/epics/E0007-repohub-gui",
        statusText: "🟡 In progress",
        tasks: [
          makeTaskSummary({
            progressPercent: 20,
            kanban: makeKanbanMetadata({ currentLane: "Review/PR" }),
          }),
        ],
      },
    ]);

    expect(card?.laneId).toBe("review-pr");
    expect(card?.laneSource).toBe("explicit");
    expect(card?.nextAction).toBe("Use the explicit handoff.");
    expect(card?.overlays.projectionOnly).toBe(false);
    expect(card?.guardrailsPassed).toBe(1);
    expect(card?.guardrailsTotal).toBe(1);
  });

  it("maps legacy Plan and Analysis metadata into supported lanes", () => {
    const [activePlan, activeAnalysis, todoPlan] = deriveKanbanCards([
      {
        id: "E0007",
        slug: "repohub-gui",
        path: "/ws/epics/E0007-repohub-gui",
        statusText: "🟡 In progress",
        tasks: [
          makeTaskSummary({
            id: "T150",
            statusText: "🟡 In progress",
            progressPercent: 10,
            kanban: makeKanbanMetadata({ currentLane: "Plan" }),
          }),
          makeTaskSummary({
            id: "T151",
            statusText: "🟡 In progress",
            progressPercent: 30,
            kanban: makeKanbanMetadata({ currentLane: "Analysis" }),
          }),
          makeTaskSummary({
            id: "T152",
            statusText: "🟡 Not started",
            progressPercent: 0,
            kanban: makeKanbanMetadata({ currentLane: "Plan" }),
          }),
        ],
      },
    ]);

    expect(activePlan?.laneId).toBe("coding");
    expect(activeAnalysis?.laneId).toBe("coding");
    expect(todoPlan?.laneId).toBe("intake");
    expect(activePlan?.laneReason).toContain(
      "legacy kanban.md current lane: Plan mapped to Coding",
    );
    expect(activeAnalysis?.laneReason).toContain("plan/analysis are implicit");
  });

  it("uses terminal checklist status to override stale non-Done kanban metadata", () => {
    const [card] = deriveKanbanCards([
      {
        id: "E0007",
        slug: "repohub-gui",
        path: "/ws/epics/E0007-repohub-gui",
        statusText: "🟡 In progress",
        tasks: [
          makeTaskSummary({
            statusText: "✅ Done",
            progressPercent: 100,
            kanban: makeKanbanMetadata({
              currentLane: "Review/PR",
              substate: "Done evidence pending",
              scheduler: {
                runState: "succeeded",
                runId: "workflow-1",
                attempt: 1,
                controller: "gui-kanban-one-click",
                piSession: "kanban-task-workflow-1 cockpit:7",
                started: "2026-06-08 12:00",
                deadline: "2026-06-08 12:30",
                lastHeartbeat: "2026-06-08 12:20",
                pauseRequested: "no",
                stopRequested: "no",
                stopReason: "none",
                lastOutcome: "Task finalized but stale lane remained.",
              },
            }),
          }),
        ],
      },
    ]);

    expect(card?.laneId).toBe("done");
    expect(card?.laneSource).toBe("derived");
    expect(card?.laneReason).toContain("overrides stale kanban.md current lane: Review/PR");
  });

  it("falls back to derived lane when kanban metadata has an unrecognized lane", () => {
    const [card] = deriveKanbanCards([
      {
        id: "E0007",
        slug: "repohub-gui",
        path: "/ws/epics/E0007-repohub-gui",
        statusText: "🟡 In progress",
        tasks: [
          makeTaskSummary({
            progressPercent: 70,
            kanban: makeKanbanMetadata({ currentLane: "Invented lane" }),
          }),
        ],
      },
    ]);

    expect(card?.laneId).toBe("qa");
    expect(card?.laneSource).toBe("derived");
    expect(card?.laneReason).toContain("unrecognized kanban.md lane");
  });

  it("derives cards with epic context and overlays", () => {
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
              path: "/ws/epics/E0007/T140",
              statusText: "🟡 In progress — blocked by test",
              progressPercent: 70,
              lock: { owner: "agent", started: "2026-06-03T00:00:00Z" },
            }),
          ],
        },
      ],
    });

    const [card] = deriveKanbanCards(workspace.epics);
    expect(card?.epicId).toBe("E0007");
    expect(card?.epicTag).toBe("E0007");
    expect(card?.laneId).toBe("qa");
    expect(card?.overlays.locked).toBe(true);
    expect(card?.overlays.running).toBe(true);
    expect(card?.overlays.blocked).toBe(true);
    expect(card?.overlays.projectionOnly).toBe(true);
  });

  it("derives richer guardrail state overlays", () => {
    const [card] = deriveKanbanCards([
      {
        id: "E0007",
        slug: "repohub-gui",
        path: "/ws/epics/E0007-repohub-gui",
        statusText: "🟡 In progress",
        tasks: [
          makeTaskSummary({
            progressPercent: 80,
            kanban: makeKanbanMetadata({
              guardrails: [
                {
                  label: "Smoke passed",
                  checked: false,
                  status: "failed",
                  group: "Smoke",
                  evidence: "trace 12:00",
                  reason: "Modal stayed open",
                  command: null,
                },
                {
                  label: "Rust udeps",
                  checked: false,
                  status: "skipped",
                  group: "Tests",
                  evidence: null,
                  reason: "nightly unavailable",
                  command: null,
                },
                {
                  label: "Operator approval",
                  checked: false,
                  status: "needs-operator",
                  group: "PR",
                  evidence: null,
                  reason: "review required",
                  command: null,
                },
              ],
            }),
          }),
        ],
      },
    ]);

    expect(card?.guardrailsPassed).toBe(0);
    expect(card?.guardrailsTotal).toBe(3);
    expect(card?.overlays.qaFailed).toBe(true);
    expect(card?.overlays.smokeRequired).toBe(true);
    expect(card?.overlays.skippedGuardrail).toBe(true);
    expect(card?.overlays.needsOperator).toBe(true);
  });

  it("derives high-signal metadata overlays", () => {
    const [card] = deriveKanbanCards([
      {
        id: "E0007",
        slug: "repohub-gui",
        path: "/ws/epics/E0007-repohub-gui",
        statusText: "🟡 In progress",
        tasks: [
          makeTaskSummary({
            progressPercent: 80,
            kanban: makeKanbanMetadata({
              substate: "Failed guardrail — Needs operator",
              deployTarget: "prod",
              pr: "#1",
              repos: ["repo-a", "repo-b"],
            }),
          }),
        ],
      },
    ]);

    expect(card?.overlays.needsOperator).toBe(true);
    expect(card?.overlays.qaFailed).toBe(true);
    expect(card?.overlays.highRisk).toBe(true);
    expect(card?.overlays.prReady).toBe(true);
  });

  it("derives card summary from task-specific canonical content before generic lane actions", () => {
    const [card] = deriveKanbanCards([
      {
        id: "E0007",
        slug: "repohub-gui",
        path: "/ws/epics/E0007-repohub-gui",
        statusText: "🟡 In progress",
        tasks: [
          makeTaskSummary({
            slug: "kanban-card-summary-tooltip-signal",
            progressPercent: 10,
            goalText:
              "Make Kanban cards explain what each task is about instead of repeating boilerplate.",
          }),
        ],
      },
    ]);

    expect(card?.nextAction).toBe("Continue implementation on the task branch.");
    expect(card?.summary).toContain("Kanban cards explain what each task is about");
    expect(card?.summarySource).toBe("checklist Goal");
    expect(card?.showNextAction).toBe(false);
    expect(card?.tooltip).toContain("About (checklist Goal)");
    expect(card?.tooltip).not.toContain("Next: Complete planning and entry criteria.");
  });

  it("falls back through notes and plan content while suppressing generic plan text", () => {
    const [card] = deriveKanbanCards([
      {
        id: "E0007",
        slug: "repohub-gui",
        path: "/ws/epics/E0007-repohub-gui",
        statusText: "🟡 In progress",
        tasks: [
          makeTaskSummary({
            goalText: "Define plan and checklist.",
            notesText: "Created from operator request: Show the dispatcher prompt on the card.",
            planGoalText: "Define plan and checklist.",
          }),
        ],
      },
    ]);

    expect(card?.summary).toBe("Show the dispatcher prompt on the card.");
    expect(card?.summarySource).toBe("checklist Notes");
    expect(card?.tooltip).toContain("Show the dispatcher prompt on the card.");
  });

  it("groups cards by all lanes with empty lane arrays", () => {
    const cards = deriveKanbanCards([
      {
        id: "E0007",
        slug: "repohub-gui",
        path: "/ws/epics/E0007-repohub-gui",
        statusText: "🟡 In progress",
        tasks: [makeTaskSummary({ progressPercent: 70 })],
      },
    ]);
    const grouped = groupKanbanCardsByLane(cards);
    expect(grouped.qa).toHaveLength(1);
    expect(grouped.intake).toHaveLength(0);
    expect(grouped.done).toHaveLength(0);
  });
});
