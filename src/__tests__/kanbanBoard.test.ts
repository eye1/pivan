import { describe, expect, it } from "vitest";
import {
  deriveKanbanCards,
  formatKanbanLane,
  groupKanbanCardsByLane,
  isKanbanCardAssociatedWithCurrentUser,
  isKanbanCardVisibleForTaskAge,
} from "../features/kanban/model/kanbanBoard";
import {
  makeEpicSummary,
  makeKanbanGuardrail,
  makeKanbanMetadata,
  makePivanWorkspaceWithTasks,
  makeTaskSummary,
} from "./factories/index";
import type { KanbanMetadata } from "../shared/kanban";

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
  });

  it.each([0, 24, 25, 44, 45, 69, 70, 84, 85, 94, 95, 99, 99.6, 100])(
    "never infers phase or completion from active progress %s",
    (progress) => {
      expect(laneForProgress(progress)).toBe("coding");
    },
  );

  it("rejects an explicit terminal claim for an unfinished checklist with diagnostics", () => {
    const [card] = deriveKanbanCards([
      makeEpicSummary({
        tasks: [
          makeTaskSummary({
            statusText: "🟡 In progress",
            progressPercent: 100,
            kanban: testKanbanMetadata({ currentLane: "Done", substate: "Complete" }),
          }),
        ],
      }),
    ]);
    expect(card?.laneId).toBe("coding");
    expect(card?.laneSource).toBe("derived");
    expect(card?.laneReason).toContain("Terminal Kanban claim conflicts");
    expect(card?.tooltip).toContain("explicit checklist checkpoint");
  });

  it("maps not-started tasks to Intake without inferring phase", () => {
    expect(
      laneForTask({ statusText: "🟡 Not started", progressPercent: 0, progressText: "0%" }),
    ).toBe("intake");
  });

  it("shows durable proposed task-creation stubs in Intake for normal Kanban view", () => {
    const cards = deriveKanbanCards([
      makeEpicSummary({
        tasks: [
          makeTaskSummary({
            id: "T0178",
            slug: "repo-path-source-alias-support",
            statusText: "🔵 Proposed",
            progressPercent: 0,
            taskCreationState: "creating",
          }),
        ],
      }),
    ]);

    expect(cards.map((card) => [card.task.id, card.laneId])).toEqual([["T0178", "intake"]]);
    expect(cards[0]?.laneReason).toContain("not-started task status");
    expect(cards[0]?.nextAction).toContain("Review the proposal approval gate");
    expect(cards[0]?.nextAction).not.toBe("Activate the task when ready to execute.");
    expect(cards[0]?.showNextAction).toBe(true);
    expect(cards[0]?.tooltip).toContain("Target layer + Cost estimate");
  });

  it("omits transient non-proposed task-creation stubs from normal Kanban cards", () => {
    const cards = deriveKanbanCards([
      {
        id: "E0007",
        slug: "repohub-gui",
        path: "/ws/epics/E0007-repohub-gui",
        statusText: "🟡 In progress",
        tasks: [
          makeTaskSummary({ id: "T0001", slug: "creating-stub", taskCreationState: "creating" }),
          makeTaskSummary({
            id: "T0002",
            slug: "durable-proposal",
            statusText: "Proposed — needs approval",
            taskCreationState: "creating",
          }),
          makeTaskSummary({ id: "T0003", slug: "ready-task", taskCreationState: "finalized" }),
        ],
      },
    ]);

    expect(cards.map((card) => card.task.id)).toEqual(["T0002", "T0003"]);
    expect(cards[0]?.laneId).toBe("intake");
  });

  it("maps done and cancelled tasks to Done", () => {
    expect(laneForTask({ statusText: "✅ Done" })).toBe("done");
    expect(laneForTask({ statusText: "❌ Cancelled" })).toBe("done");
  });

  it("prefers explicit kanban metadata independently of progress", () => {
    const [card] = deriveKanbanCards([
      {
        id: "E0007",
        slug: "repohub-gui",
        path: "/ws/epics/E0007-repohub-gui",
        statusText: "🟡 In progress",
        tasks: [
          makeTaskSummary({
            progressPercent: 20,
            kanban: testKanbanMetadata({ currentLane: "Review/PR", substate: "PR open" }),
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
            kanban: testKanbanMetadata({ currentLane: "Intake", substate: "Ready" }),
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
                taskPath: "/ws/epics/E0007/T0001",
                version: null,
                piSession: "kanban-task-workflow-1 cockpit:7",
                piSessionName: null,
                piSessionPath: null,
                continuationOf: null,
                executionModel: null,
                sessionCostUsd: null,
                started: "2026-06-08T12:00:00Z",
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
        id: "T0140",
        slug: "projection-board",
        path: "/ws/epics/E0007/T0140",
        statusText: "🟡 In progress — blocked by test",
        progressPercent: 70,
        lock: { owner: "agent", started: "2026-06-03T00:00:00Z" },
      }),
    ]);

    const [card] = deriveKanbanCards(workspace.epics);
    expect(card?.epicId).toBe("E0007");
    expect(card?.epicTag).toBe("E0007");
    expect(card?.laneId).toBe("coding");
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
            id: "T0470",
            lock: { owner: "Kanban Agent", started: "2026-07-02T10:57:00Z" },
            createdBy: "Other Agent",
          }),
          makeTaskSummary({
            id: "T0471",
            lock: null,
            createdBy: "  kanban agent  ",
          }),
          makeTaskSummary({
            id: "T0472",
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
          makeTaskSummary({ id: "T0000", createdDate: "2026-07-15T12:00:00Z" }),
          makeTaskSummary({ id: "T0001", createdDate: "2026-07-14" }),
          makeTaskSummary({ id: "T0002", createdDate: "2026-07-01" }),
          makeTaskSummary({ id: "T0003", createdDate: null }),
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

  describe("lifecycle-aware task age", () => {
    const nowMs = Date.parse("2026-07-16T12:00:00Z");
    const old = "2000-01-01T00:00:00Z";
    const recent = "2026-07-16T10:00:00Z";
    const done = (at: string | null) => ({
      at,
      fromLane: "Review/PR",
      toLane: "Done",
      reason: null,
    });
    const visible = (overrides: Parameters<typeof makeTaskSummary>[0]) =>
      isKanbanCardVisibleForTaskAge({ task: makeTaskSummary(overrides) }, "1d", nowMs);

    it.each([1, 2, 3, 7, 14, 30] as const)(
      "uses an inclusive rolling %i-day cutoff for every approved source",
      (days) => {
        const cutoff = nowMs - days * 24 * 60 * 60 * 1000;
        for (const offset of [-1, 0, 1]) {
          const at = new Date(cutoff + offset).toISOString();
          const candidates = [
            makeTaskSummary({ createdDate: at, kanban: null }),
            makeTaskSummary({
              createdDate: old,
              kanban: testKanbanMetadata({ implementationStartedAt: at }),
            }),
            makeTaskSummary({
              createdDate: old,
              kanban: testKanbanMetadata({ transitions: [done(at)] }),
            }),
          ];
          for (const task of candidates) {
            expect(isKanbanCardVisibleForTaskAge({ task }, `${days}d`, nowMs)).toBe(offset >= 0);
          }
        }
      },
    );

    it.each([null, undefined, "", "not-a-date"])(
      "allows lifecycle evidence independently of creation %s",
      (createdDate) => {
        expect(
          visible({ createdDate, kanban: testKanbanMetadata({ implementationStartedAt: recent }) }),
        ).toBe(true);
        expect(
          visible({
            createdDate,
            kanban: testKanbanMetadata({
              implementationStartedAt: "invalid",
              currentLane: "Coding",
              transitions: [done(null), done("invalid"), done(recent), done(old)],
            }),
          }),
        ).toBe(true);
      },
    );

    it.each([
      null,
      undefined,
      "",
      "invalid",
      "2026-07-16",
      "2026-07-16T10:00:00",
      "2026-02-30T10:00:00Z",
    ])("ignores invalid lifecycle instants %s without masking another valid source", (at) => {
      const kanban = testKanbanMetadata({
        implementationStartedAt: at,
        transitions: [done(at ?? null)],
      });
      expect(visible({ createdDate: old, kanban })).toBe(false);
      expect(visible({ createdDate: recent, kanban })).toBe(true);
      expect(
        visible({ createdDate: old, kanban: { ...kanban, implementationStartedAt: recent } }),
      ).toBe(true);
    });

    it("compares explicit offset instants and keeps creation-only UTC date semantics", () => {
      expect(
        visible({
          createdDate: null,
          kanban: testKanbanMetadata({ implementationStartedAt: "2026-07-15T14:00:00+02:00" }),
        }),
      ).toBe(true);
      expect(
        visible({
          createdDate: null,
          kanban: testKanbanMetadata({ transitions: [done("2026-07-15T07:59:59-04:00")] }),
        }),
      ).toBe(false);
      const task = makeTaskSummary({ createdDate: "2026-07-15", kanban: null });
      expect(
        isKanbanCardVisibleForTaskAge({ task }, "1d", Date.parse("2026-07-16T00:00:00Z")),
      ).toBe(true);
      expect(
        isKanbanCardVisibleForTaskAge({ task }, "1d", Date.parse("2026-07-16T00:00:00.001Z")),
      ).toBe(false);
    });

    it("does not treat resumes, scheduler activity, cancellation or fallback completion as evidence", () => {
      const task = makeTaskSummary({
        createdDate: old,
        completedAt: recent,
        kanban: testKanbanMetadata({
          implementationStartedAt: old,
          lastUpdated: recent,
          scheduler: {
            runState: "succeeded",
            started: recent,
            lastHeartbeat: recent,
            runId: null,
            attempt: null,
            controller: null,
            taskPath: null,
            version: null,
            piSession: null,
            piSessionName: null,
            piSessionPath: null,
            continuationOf: null,
            executionModel: null,
            sessionCostUsd: null,
            pauseRequested: null,
            stopRequested: null,
            stopReason: null,
            lastOutcome: null,
          },
          transitions: [
            done(old),
            { ...done(recent), toLane: "Coding", fromLane: "Done", phase: "implementation" },
            { ...done(recent), toLane: "Cancelled" },
            { ...done(recent), toLane: "Intake", phase: "done" },
          ],
        }),
      });
      expect(isKanbanCardVisibleForTaskAge({ task }, "1d", nowMs)).toBe(false);
      expect(isKanbanCardVisibleForTaskAge({ task }, "all", nowMs)).toBe(true);
      expect(visible({ createdDate: null, completedAt: recent, kanban: null })).toBe(false);
    });
  });

  it("sorts Kanban cards by Created at newest first while preserving stable fallbacks", () => {
    const cards = deriveKanbanCards([
      makeEpicSummary({
        tasks: [
          makeTaskSummary({ id: "T0001", createdDate: "2026-07-14T12:00:00Z" }),
          makeTaskSummary({
            id: "T0002",
            createdDate: null,
            kanban: testKanbanMetadata({
              currentLane: "Coding",
              implementationStartedAt: "2099-01-01T00:00:00Z",
            }),
          }),
          makeTaskSummary({ id: "T0003", createdDate: "2026-07-16" }),
          makeTaskSummary({ id: "T0004", createdDate: "not-a-date" }),
          makeTaskSummary({ id: "T0005", createdDate: "2026-07-16T00:00:00Z" }),
        ],
      }),
    ]);

    expect(groupKanbanCardsByLane(cards).coding.map((card) => card.task.id)).toEqual([
      "T0003",
      "T0005",
      "T0001",
      "T0002",
      "T0004",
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
          makeTaskSummary({ id: "T0001", progressPercent: 50, createdDate: "2026-07-14" }),
          makeTaskSummary({
            id: "T0002",
            progressPercent: 70,
            createdDate: "2026-07-13",
            kanban: testKanbanMetadata(),
          }),
          makeTaskSummary({ id: "T0003", progressPercent: 50, createdDate: "2026-07-16" }),
          makeTaskSummary({
            id: "T0004",
            progressPercent: 70,
            createdDate: "2026-07-15",
            kanban: testKanbanMetadata(),
          }),
        ],
      },
    ]);
    const grouped = groupKanbanCardsByLane(cards);
    expect(grouped.coding.map((card) => card.task.id)).toEqual(["T0003", "T0001"]);
    expect(grouped.qa.map((card) => card.task.id)).toEqual(["T0004", "T0002"]);
    expect(grouped.intake).toHaveLength(0);
    expect(grouped.done).toHaveLength(0);
  });
});
