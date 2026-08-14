import { describe, expect, it } from "vitest";
import {
  deriveKanbanCards,
  formatKanbanLane,
  getKanbanLaneCanonicalValue,
  groupKanbanCardsByLane,
  isKanbanCardAssociatedWithCurrentUser,
  isKanbanCardVisibleForTaskAge,
} from "../lib/kanbanBoard";
import {
  makeEpicSummary,
  makeKanbanGuardrail,
  makeKanbanMetadata,
  makePivanWorkspaceWithTasks,
  makeTaskSummary,
} from "./factories";
import type { KanbanMetadata } from "../types";

function testKanbanMetadata(overrides: Partial<KanbanMetadata> = {}): KanbanMetadata {
  return makeKanbanMetadata({
    modeType: "Hybrid",
    autonomyLevel: "A2",
    currentLane: "QA",
    guardrails: [makeKanbanGuardrail()],
    handoffNextAction: "Use the explicit handoff.",
    ...overrides,
  });
}

function laneForTask(overrides: Parameters<typeof makeTaskSummary>[0]) {
  const [card] = deriveKanbanCards([makeEpicSummary({ tasks: [makeTaskSummary(overrides)] })]);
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
  it("presents canonical Coding metadata as Implementation without changing IDs", () => {
    expect(formatKanbanLane("Coding")).toBe("Implementation");
    expect(getKanbanLaneCanonicalValue("coding")).toBe("Coding");
  });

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
            kanban: testKanbanMetadata({ currentLane: "Review/PR" }),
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

  it("maps canonical Intake metadata directly", () => {
    const [card] = deriveKanbanCards([
      {
        id: "E0007",
        slug: "repohub-gui",
        path: "/ws/epics/E0007-repohub-gui",
        statusText: "🟡 In progress",
        tasks: [
          makeTaskSummary({
            statusText: "🟡 Not started",
            progressPercent: 0,
            kanban: testKanbanMetadata({ currentLane: "Intake" }),
          }),
        ],
      },
    ]);

    expect(card?.laneId).toBe("intake");
    expect(card?.laneSource).toBe("explicit");
    expect(card?.laneReason).toContain("kanban.json current lane: Intake");
  });

  it("projects planning-cost-only not-started Intake metadata into Intake", () => {
    const [card] = deriveKanbanCards([
      {
        id: "E0007",
        slug: "repohub-gui",
        path: "/ws/epics/E0007-repohub-gui",
        statusText: "🟡 In progress",
        tasks: [
          makeTaskSummary({
            statusText: "🟡 Not started",
            progressPercent: 0,
            kanban: testKanbanMetadata({
              modeType: null,
              autonomyLevel: null,
              currentLane: "Intake",
              substate: "Ready",
              repositories: [],
              scheduler: null,
              transitions: [],
              planningSessionCostUsd: 0.012345,
            }),
          }),
        ],
      },
    ]);

    expect(card?.laneId).toBe("intake");
    expect(card?.laneSource).toBe("explicit");
    expect(card?.laneReason).toContain("kanban.json current lane: Intake");
    expect(card?.task.kanban?.scheduler).toBeNull();
    expect(card?.task.kanban?.repositories).toEqual([]);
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
            kanban: testKanbanMetadata({
              currentLane: "Review/PR",
              substate: "Done evidence pending",
              scheduler: {
                runState: "succeeded",
                runId: "workflow-1",
                attempt: 1,
                controller: "gui-kanban-one-click",
                taskPath: "/ws/epics/E0007/T001",
                version: null,
                piSession: "kanban-task-workflow-1 cockpit:7",
                piSessionName: null,
                piSessionPath: null,
                continuationOf: null,
                executionModel: null,
                sessionCostUsd: null,
                started: "2026-06-08T12:00:00Z",
                deadline: "2026-06-08T12:30:00Z",
                lastHeartbeat: "2026-06-08T12:20:00Z",
                pauseRequested: false,
                stopRequested: false,
                stopReason: null,
                lastOutcome: "Task finalized but stale lane remained.",
              },
            }),
          }),
        ],
      },
    ]);

    expect(card?.laneId).toBe("done");
    expect(card?.laneSource).toBe("derived");
    expect(card?.laneReason).toContain("overrides stale kanban.json current lane: Review/PR");
  });

  it("derives cards with epic context and overlays", () => {
    const workspace = makePivanWorkspaceWithTasks([
      makeTaskSummary({
        id: "T140",
        slug: "projection-board",
        path: "/ws/epics/E0007/T140",
        statusText: "🟡 In progress — blocked by test",
        progressPercent: 70,
        lock: { owner: "agent", started: "2026-06-03T00:00:00Z" },
      }),
    ]);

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
            kanban: testKanbanMetadata({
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
            kanban: testKanbanMetadata({
              substate: "Failed guardrail — Needs operator",
              repositories: [
                {
                  name: "repo-a",
                  baseBranch: "main",
                  featureBranch: "feature-a",
                  deployTarget: "prod",
                  pullRequests: [{ number: 1, url: null, state: "open", ci: null, taskLink: null }],
                },
                {
                  name: "repo-b",
                  baseBranch: "main",
                  featureBranch: "feature-b",
                  deployTarget: null,
                  pullRequests: [],
                },
              ],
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

  it("matches My tasks by lock owner or creator and current git user", () => {
    const [lockedCard, createdCard, otherCard] = deriveKanbanCards([
      makeEpicSummary({
        tasks: [
          makeTaskSummary({
            id: "T470",
            lock: { owner: "Kanban Agent", started: "2026-07-02T10:57:00Z" },
            createdBy: "Other Agent",
          }),
          makeTaskSummary({
            id: "T471",
            lock: null,
            createdBy: "  kanban agent  ",
          }),
          makeTaskSummary({
            id: "T472",
            lock: { owner: "Other Agent", started: "2026-07-02T10:58:00Z" },
            createdBy: "Another Agent",
          }),
        ],
      }),
    ]);

    expect(isKanbanCardAssociatedWithCurrentUser(lockedCard!, "kanban agent")).toBe(true);
    expect(isKanbanCardAssociatedWithCurrentUser(createdCard!, "Kanban Agent")).toBe(true);
    expect(isKanbanCardAssociatedWithCurrentUser(otherCard!, "Kanban Agent")).toBe(false);
    expect(isKanbanCardAssociatedWithCurrentUser(createdCard!, null)).toBe(false);
  });

  it("treats undated or stale tasks as old for bounded age filters", () => {
    const [oneDayCard, recentCard, oldCard, undatedCard] = deriveKanbanCards([
      makeEpicSummary({
        tasks: [
          makeTaskSummary({ id: "T000", createdDate: "2026-07-15T12:00:00Z" }),
          makeTaskSummary({ id: "T001", createdDate: "2026-07-14" }),
          makeTaskSummary({ id: "T002", createdDate: "2026-07-01" }),
          makeTaskSummary({ id: "T003", createdDate: null }),
        ],
      }),
    ]);
    const nowMs = Date.parse("2026-07-16T12:00:00Z");

    expect(isKanbanCardVisibleForTaskAge(oneDayCard!, "1d", nowMs)).toBe(true);
    expect(isKanbanCardVisibleForTaskAge(recentCard!, "1d", nowMs)).toBe(false);
    expect(isKanbanCardVisibleForTaskAge(recentCard!, "3d", nowMs)).toBe(true);
    expect(isKanbanCardVisibleForTaskAge(recentCard!, "7d", nowMs)).toBe(true);
    expect(isKanbanCardVisibleForTaskAge(oldCard!, "7d", nowMs)).toBe(false);
    expect(isKanbanCardVisibleForTaskAge(undatedCard!, "7d", nowMs)).toBe(false);
    expect(isKanbanCardVisibleForTaskAge(undatedCard!, "all", nowMs)).toBe(true);
  });

  it("sorts Kanban cards by Created at newest first while preserving stable fallbacks", () => {
    const cards = deriveKanbanCards([
      makeEpicSummary({
        tasks: [
          makeTaskSummary({ id: "T001", createdDate: "2026-07-14T12:00:00Z" }),
          makeTaskSummary({ id: "T002", createdDate: null }),
          makeTaskSummary({ id: "T003", createdDate: "2026-07-16" }),
          makeTaskSummary({ id: "T004", createdDate: "not-a-date" }),
          makeTaskSummary({ id: "T005", createdDate: "2026-07-16T00:00:00Z" }),
        ],
      }),
    ]);

    expect(groupKanbanCardsByLane(cards).coding.map((card) => card.task.id)).toEqual([
      "T003",
      "T005",
      "T001",
      "T002",
      "T004",
    ]);
  });

  it("groups cards by all lanes and sorts each lane independently by Created at", () => {
    const cards = deriveKanbanCards([
      {
        id: "E0007",
        slug: "repohub-gui",
        path: "/ws/epics/E0007-repohub-gui",
        statusText: "🟡 In progress",
        tasks: [
          makeTaskSummary({ id: "T001", progressPercent: 50, createdDate: "2026-07-14" }),
          makeTaskSummary({ id: "T002", progressPercent: 70, createdDate: "2026-07-13" }),
          makeTaskSummary({ id: "T003", progressPercent: 50, createdDate: "2026-07-16" }),
          makeTaskSummary({ id: "T004", progressPercent: 70, createdDate: "2026-07-15" }),
        ],
      },
    ]);
    const grouped = groupKanbanCardsByLane(cards);
    expect(grouped.coding.map((card) => card.task.id)).toEqual(["T003", "T001"]);
    expect(grouped.qa.map((card) => card.task.id)).toEqual(["T004", "T002"]);
    expect(grouped.intake).toHaveLength(0);
    expect(grouped.done).toHaveLength(0);
  });
});
