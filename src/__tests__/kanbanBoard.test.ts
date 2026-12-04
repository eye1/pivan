import { describe, expect, it } from "vitest";
import {
  deriveKanbanCards,
  deriveTaskBrief,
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
import { updateKanbanPlanningSessionCostContent } from "../features/kanban/model/kanbanMetadataWriter";
import { parseKanbanJsonContent } from "../features/kanban/model/kanbanJson";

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
    [95, "review-pr"],
    [99, "review-pr"],
  ] as const)("maps active progress %s to %s", (progress, laneId) => {
    expect(laneForProgress(progress)).toBe(laneId);
  });

  it("maps not-started tasks to Intake before progress bands", () => {
    expect(
      laneForTask({ statusText: "🟡 Not started", progressPercent: 0, progressText: "0%" }),
    ).toBe("intake");
  });

  it.each([null, 0, 0.12])(
    "keeps create → enrich → refresh/reopen in Intake with planning cost %s",
    (cost) => {
      const content =
        cost === null
          ? null
          : updateKanbanPlanningSessionCostContent({
              existingKanbanContent: JSON.stringify(
                makeKanbanMetadata({
                  currentLane: "Intake",
                  repositories: [],
                  transitions: [],
                  guardrails: [],
                }),
              ),
              cost,
              timestamp: "2026-10-07T08:00:00Z",
            });
      const task = makeTaskSummary({
        statusText: "🟡 Not started",
        progressPercent: 100,
        taskCreationState: "finalized",
        kanban: content ? parseKanbanJsonContent(content) : null,
      });
      for (const enriched of [
        task,
        { ...task, title: "Refined plan with reference PR" },
        JSON.parse(JSON.stringify(task)) as typeof task,
      ]) {
        const [card] = deriveKanbanCards([makeEpicSummary({ tasks: [enriched] })]);
        expect(card.laneId).toBe("intake");
        expect(card.laneSource).toBe(cost === null ? "derived" : "explicit");
        expect(card.task.kanban?.scheduler ?? null).toBeNull();
        expect(card.task.kanban?.ownerSession ?? null).toBeNull();
        expect(card.task.kanban?.transitions ?? []).toEqual([]);
        expect(card.task.kanban?.repositories ?? []).toEqual([]);
      }
    },
  );

  it("reproduces an accidental parent activation rather than blaming creation projection", () => {
    expect(laneForTask({ statusText: "🟡 Not started", progressPercent: 0, kanban: null })).toBe(
      "intake",
    );
    expect(laneForTask({ statusText: "🟡 In progress", progressPercent: 0, kanban: null })).toBe(
      "coding",
    );
  });

  it.each([
    ["Coding", "running", "coding"],
    ["QA", "pausing", "qa"],
    ["Review/PR", "cancelled", "review-pr"],
    ["Done", "succeeded", "done"],
  ] as const)(
    "preserves explicit %s/%s state across repeated cost enrichment and refresh",
    (currentLane, runState, laneId) => {
      const original = testKanbanMetadata({
        currentLane,
        ownerSession: "existing-owner",
        hitlGates: { qaManualSmoke: true, reviewPr: true, deployRelease: true },
        repositories: [
          {
            name: "pivan",
            baseBranch: "main",
            featureBranch: "existing-task",
            deployTarget: null,
            pullRequests: [
              {
                number: 12,
                url: "https://github.com/eye1/pivan/pull/12",
                state: "OPEN",
                ci: "pending",
                taskLink: "checklist.md",
              },
            ],
          },
        ],
      });
      original.scheduler = {
        runState,
        runId: "existing-run",
        attempt: 1,
        controller: "gui-kanban-one-click",
        taskPath: "/ws/epics/E0007/T0001",
        version: null,
        piSession: "existing-rpc cockpit:7",
        piSessionName: "existing name",
        piSessionPath: "/ws/session.jsonl",
        continuationOf: null,
        executionModel: "fixture",
        sessionCostUsd: null,
        started: "2026-10-07T07:00:00Z",
        lastHeartbeat: "2026-10-07T07:01:00Z",
        pauseRequested: runState === "pausing",
        stopRequested: runState === "cancelled",
        stopReason: null,
        lastOutcome: "Preserve state",
      };
      let content = JSON.stringify(original);
      for (const cost of [0, 0.12, 0.12]) {
        content = updateKanbanPlanningSessionCostContent({
          existingKanbanContent: content,
          cost,
          timestamp: "2026-10-07T08:00:00Z",
        })!;
        const metadata = parseKanbanJsonContent(content)!;
        expect(metadata).toMatchObject({
          currentLane,
          substate: original.substate,
          ownerSession: original.ownerSession,
          scheduler: original.scheduler,
          hitlGates: original.hitlGates,
          repositories: original.repositories,
          transitions: original.transitions,
          guardrails: original.guardrails,
        });
        expect(
          laneForTask({
            statusText: currentLane === "Done" ? "✅ Done" : "🟡 In progress",
            progressPercent: 0,
            kanban: metadata,
          }),
        ).toBe(laneId);
      }
    },
  );

  it.each(['{"schemaVersion":2,"currentLane":"QA"}', '{"schemaVersion":1,broken'])(
    "refuses malformed/unsupported metadata rather than replacing it with Intake: %s",
    (existingKanbanContent) => {
      expect(() =>
        updateKanbanPlanningSessionCostContent({
          existingKanbanContent,
          cost: 0,
          timestamp: "2026-10-07T08:00:00Z",
        }),
      ).toThrow();
    },
  );

  it("keeps reserved proposed task statuses in Intake for normal Kanban view", () => {
    expect(laneForTask({ statusText: "🔵 Proposed", progressPercent: 0 })).toBe("intake");
  });

  it.each(["creating", "finalized", null] as const)(
    "shows durable proposals in Intake with creation state %s",
    (taskCreationState) => {
      const task = makeTaskSummary({
        statusText: "🔵 Proposed",
        taskCreationState,
        progressPercent: 100,
        kanban: testKanbanMetadata({ currentLane: "Coding" }),
      });
      const [card] = deriveKanbanCards([makeEpicSummary({ tasks: [task] })]);
      expect(card.task).toEqual(task);
      expect(card.laneId).toBe("intake");
      expect(card.laneSource).toBe("derived");
      expect(card.nextAction).toContain("cannot be started");
    },
  );

  it("omits unfinalized task-creation stubs from normal Kanban cards", () => {
    const cards = deriveKanbanCards([
      {
        id: "E0007",
        slug: "repohub-gui",
        path: "/ws/epics/E0007-repohub-gui",
        statusText: "🟡 In progress",
        tasks: [
          makeTaskSummary({ id: "T0001", slug: "creating-stub", taskCreationState: "creating" }),
          makeTaskSummary({ id: "T0002", slug: "ready-task", taskCreationState: "finalized" }),
        ],
      },
    ]);

    expect(cards.map((card) => card.task.id)).toEqual(["T0002"]);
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
    expect(card?.laneReason).toContain("overrides stale kanban.json current lane: Delivery");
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
    expect(card?.laneId).toBe("qa");
    expect(card?.overlays.locked).toBe(true);
    expect(card?.overlays.running).toBe(true);
    expect(card?.overlays.blocked).toBe(true);
    expect(card?.overlays.projectionOnly).toBe(true);
  });

  it.each(["T1625", "T1626", "T1627", "T1628", "T0282"])(
    "does not derive QA failure for incident %s from shared policy prose",
    (id) => {
      const task = makeTaskSummary({
        id,
        kanban: makeKanbanMetadata({
          handoffResumePrompt:
            "Missing/unknown/contradictory setup, live contradictions, failed guardrails and real provider/review/protection refusals remain gates.",
        }),
      });
      const [card] = deriveKanbanCards([makeEpicSummary({ tasks: [task] })]);
      expect(card.overlays.qaFailed).toBe(false);
    },
  );

  it.each([
    "QA failed",
    " Validation   failed ",
    "Failed guardrail",
    "Failed guardrail — Needs operator",
  ])("recognizes supported current failure state %s", (substate) => {
    const task = makeTaskSummary({ kanban: makeKanbanMetadata({ substate }) });
    const [card] = deriveKanbanCards([makeEpicSummary({ tasks: [task] })]);
    expect(card.overlays.qaFailed).toBe(true);
  });

  it.each([
    "No QA failed result",
    'Historical "QA failed"',
    "Not a failed guardrail",
    "Validation failed previously",
    "CI failed",
  ])("does not treat descriptive substate %s as current QA failure", (substate) => {
    const task = makeTaskSummary({ kanban: makeKanbanMetadata({ substate }) });
    const [card] = deriveKanbanCards([makeEpicSummary({ tasks: [task] })]);
    expect(card.overlays.qaFailed).toBe(false);
  });

  it.each(["passed", "skipped", "running", "not-required", "needs-operator"] as const)(
    "does not infer failure from descriptive fields with guardrail status %s",
    (status) => {
      const prose = 'No "test failed" or smoke failed; historical failed guardrails.';
      const task = makeTaskSummary({
        kanban: makeKanbanMetadata({
          handoffNextAction: prose,
          handoffResumePrompt: prose,
          handoffEvidence: prose,
          warnings: [prose],
          pushback: {
            failedCheck: prose,
            observed: prose,
            expected: prose,
            repro: prose,
            evidence: prose,
            returnCriteria: prose,
          },
          guardrails: [
            makeKanbanGuardrail({
              status,
              label: prose,
              group: prose,
              evidence: prose,
              reason: prose,
              command: prose,
            }),
          ],
          historicalExecutionEvidence: [{ field: "failure", value: prose, reason: prose }],
        }),
      });
      const [card] = deriveKanbanCards([makeEpicSummary({ tasks: [task] })]);
      expect(card.overlays.qaFailed).toBe(false);
      expect(card.task.kanban?.historicalExecutionEvidence).toHaveLength(1);
    },
  );

  it("keeps missing metadata and actual running failed guardrails distinct", () => {
    const tasks = [
      makeTaskSummary({ id: "T0010", kanban: null }),
      makeTaskSummary({
        id: "T0011",
        kanban: makeKanbanMetadata({
          substate: "Running",
          handoffEvidence: "Everything passed",
          guardrails: [makeKanbanGuardrail({ status: "failed", label: "Passed" })],
        }),
      }),
    ];
    const cards = deriveKanbanCards([makeEpicSummary({ tasks })]);
    expect(cards.find((card) => card.task.id === "T0010")?.overlays.qaFailed).toBe(false);
    expect(cards.find((card) => card.task.id === "T0011")?.overlays.qaFailed).toBe(true);
    expect(cards.find((card) => card.task.id === "T0011")?.overlays.running).toBe(true);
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
    expect(card?.tooltip).toBe("Open task details.");
    expect(card?.tooltip).not.toContain("Next: Complete planning and entry criteria.");
  });

  it.each([0, 1, 2, 3, 4, 5])(
    "shares meaningful source precedence and normalization with the full brief (source %i)",
    (sourceIndex) => {
      const fullText = "Keep every meaningful word in Details. ".repeat(10) + "x".repeat(300);
      const rawText = `Created from operator request:  ${fullText.replace(/ /g, "  ")}`;
      const fields = ["goalText", "notesText", "planGoalText", "planSummaryText"] as const;
      const sources = [
        "checklist Goal",
        "checklist Notes",
        "plan Goal",
        "plan Approach",
        "Kanban next action",
        "task slug",
      ];
      const task = makeTaskSummary({
        slug: "full-brief-fallback",
        goalText: "Define plan and checklist.",
        notesText: null,
        planGoalText: "Phase 1 — planning",
        planSummaryText: "",
        ...(sourceIndex < fields.length ? { [fields[sourceIndex]]: rawText } : {}),
        kanban: makeKanbanMetadata({
          handoffNextAction:
            sourceIndex === 4 ? rawText : "Continue implementation on the task branch.",
        }),
      });
      const [card] = deriveKanbanCards(makePivanWorkspaceWithTasks([task]).epics);
      const expected = sourceIndex === 5 ? "Full Brief Fallback" : fullText;
      expect(deriveTaskBrief(task, card.metadata)).toBe(expected);
      expect(card.summarySource).toBe(sources[sourceIndex]);
      expect(card.summary).toBe(
        sourceIndex === 5 ? expected : `${fullText.slice(0, 165).trimEnd()}…`,
      );
      expect(card.tooltip).toBe("Open task details.");
    },
  );

  it.each(["goalText", "notesText", "planGoalText", "planSummaryText"] as const)(
    "projects full native %s only after the unchanged excerpt selection",
    (field) => {
      const excerpt = "Selected meaningful first paragraph.";
      const fullText = `${excerpt} Second paragraph must remain visible. ${"x".repeat(300)}`;
      const task = makeTaskSummary({
        slug: "unchanged-card-fallback",
        goalText: "Define plan and checklist.",
        notesText: null,
        planGoalText: null,
        planSummaryText: null,
        [field]: excerpt,
        briefSources: {
          goalText: "This full candidate must not override the selected excerpt source.",
          notesText: null,
          planGoalText: null,
          planSummaryText: null,
          [field]: `Created from operator request: ${fullText}`,
        },
      });
      const [card] = deriveKanbanCards(makePivanWorkspaceWithTasks([task]).epics);
      expect(card.summary).toBe(excerpt);
      expect(deriveTaskBrief(task, card.metadata)).toBe(fullText);
      task[field] = null;
      task.kanban = null;
      const [fallback] = deriveKanbanCards(makePivanWorkspaceWithTasks([task]).epics);
      expect(fallback.summarySource).toBe("task slug");
      expect(deriveTaskBrief(task, fallback.metadata)).toBe("Unchanged Card Fallback");
    },
  );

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
    expect(card?.tooltip).toBe("Open task details.");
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

  it("keeps undated and stale unfinished tasks visible for bounded age filters", () => {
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
    expect(isKanbanCardVisibleForTaskAge(recentCard!, "1d", nowMs)).toBe(true);
    expect(isKanbanCardVisibleForTaskAge(recentCard!, "3d", nowMs)).toBe(true);
    expect(isKanbanCardVisibleForTaskAge(recentCard!, "7d", nowMs)).toBe(true);
    expect(isKanbanCardVisibleForTaskAge(oldCard!, "7d", nowMs)).toBe(true);
    expect(isKanbanCardVisibleForTaskAge(undatedCard!, "7d", nowMs)).toBe(true);
    expect(isKanbanCardVisibleForTaskAge(undatedCard!, "all", nowMs)).toBe(true);
  });

  describe("terminal-only task age", () => {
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
      isKanbanCardVisibleForTaskAge(
        { task: makeTaskSummary({ statusText: "✅ Done", ...overrides }) },
        "1d",
        nowMs,
      );

    it.each([1, 2, 3, 7, 14, 30] as const)(
      "uses an inclusive rolling %i-day cutoff for explicit and fallback terminal evidence",
      (days) => {
        const cutoff = nowMs - days * 24 * 60 * 60 * 1000;
        for (const offset of [-1, 0, 1]) {
          const at = new Date(cutoff + offset).toISOString();
          const candidates = ["✅ Done", "❌ Cancelled"].flatMap((statusText) => [
            makeTaskSummary({ statusText, terminalAt: at }),
            makeTaskSummary({
              statusText,
              kanban: testKanbanMetadata({ transitions: [done(at)] }),
            }),
            makeTaskSummary({
              statusText,
              kanban: testKanbanMetadata({ transitions: [{ ...done(at), toLane: "Cancelled" }] }),
            }),
          ]);
          for (const task of candidates) {
            expect(isKanbanCardVisibleForTaskAge({ task }, `${days}d`, nowMs)).toBe(offset >= 0);
          }
        }
      },
    );

    it.each([null, undefined, "", "not-a-date"])(
      "allows terminal evidence independently of creation %s",
      (createdDate) => {
        expect(
          visible({
            createdDate,
            terminalAt: recent,
            kanban: testKanbanMetadata({ implementationStartedAt: old }),
          }),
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
    ])("rejects invalid explicit terminal instants %s but permits trace fallback", (at) => {
      const kanban = testKanbanMetadata({
        implementationStartedAt: at,
        transitions: [done(at ?? null)],
      });
      expect(visible({ createdDate: old, kanban })).toBe(false);
      expect(visible({ createdDate: recent, kanban })).toBe(false);
      expect(visible({ createdDate: old, terminalAt: recent, kanban })).toBe(true);
      expect(visible({ createdDate: old, terminalAt: "invalid", kanban })).toBe(false);
    });

    it("compares explicit offset instants and retains historical trace wall-time semantics", () => {
      expect(
        visible({
          createdDate: null,
          kanban: testKanbanMetadata({ transitions: [done("2026-07-15T14:00:00+02:00")] }),
        }),
      ).toBe(true);
      expect(
        visible({
          createdDate: null,
          kanban: testKanbanMetadata({ transitions: [done("2026-07-15T07:59:59-04:00")] }),
        }),
      ).toBe(false);
      const task = makeTaskSummary({
        statusText: "❌ Cancelled",
        terminalAt: "2026-07-15T00:00:00",
        kanban: null,
      });
      expect(isKanbanCardVisibleForTaskAge({ task }, "1d", Date.parse("2026-07-16T00:00:00"))).toBe(
        true,
      );
      expect(
        isKanbanCardVisibleForTaskAge({ task }, "1d", Date.parse("2026-07-16T00:00:00.001")),
      ).toBe(false);
    });

    it("keeps old explicit evidence authoritative over recent start, creation, trace and worker dates", () => {
      const task = makeTaskSummary({
        statusText: "✅ Done",
        createdDate: recent,
        terminalAt: recent,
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
            { ...done(old), toLane: "Cancelled" },
            { ...done(recent), toLane: "Intake", phase: "done" },
          ],
        }),
      });
      expect(isKanbanCardVisibleForTaskAge({ task }, "1d", nowMs)).toBe(false);
      expect(isKanbanCardVisibleForTaskAge({ task }, "all", nowMs)).toBe(true);
      expect(visible({ createdDate: null, completedAt: recent, kanban: null })).toBe(true);
      expect(visible({ statusText: "❌ Cancelled", completedAt: recent, kanban: null })).toBe(
        false,
      );
    });

    it.each(["🟡 Not started", "🟡 In progress", "🔴 Blocked", null])(
      "bypasses age for nonterminal %s despite terminal lane, progress and history",
      (statusText) => {
        expect(
          visible({
            statusText,
            progressPercent: 100,
            createdDate: old,
            terminalAt: old,
            kanban: testKanbanMetadata({ currentLane: "Done", transitions: [done(old)] }),
          }),
        ).toBe(true);
        expect(visible({ statusText, createdDate: null, kanban: null })).toBe(true);
      },
    );

    it.each(["✅ Done", "❌ Cancelled"])("hides undated %s until Show all", (statusText) => {
      const task = makeTaskSummary({
        statusText,
        createdDate: recent,
        kanban: testKanbanMetadata({ implementationStartedAt: recent }),
      });
      expect(isKanbanCardVisibleForTaskAge({ task }, "7d", nowMs)).toBe(false);
      expect(isKanbanCardVisibleForTaskAge({ task }, "all", nowMs)).toBe(true);
    });

    it("selects the newest valid unsorted terminal event across both forms on reclosure", () => {
      expect(
        visible({
          terminalAt: old,
          kanban: testKanbanMetadata({
            transitions: [
              done("invalid"),
              { ...done(recent), toLane: "Cancelled" },
              done(old),
              done(null),
            ],
          }),
        }),
      ).toBe(true);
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
          makeTaskSummary({ id: "T0002", progressPercent: 70, createdDate: "2026-07-13" }),
          makeTaskSummary({ id: "T0003", progressPercent: 50, createdDate: "2026-07-16" }),
          makeTaskSummary({ id: "T0004", progressPercent: 70, createdDate: "2026-07-15" }),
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
