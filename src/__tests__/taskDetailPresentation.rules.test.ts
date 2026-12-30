import { describe, expect, it } from "vitest";
import { deriveKanbanCards } from "../features/kanban/model/kanbanBoard";
import {
  recordedChangeSizeSummaryParts,
  projectTaskDetails,
  projectTaskSessions,
} from "../features/kanban/model/taskDetailPresentation";
import type { ChangeSize, ChangeSizeCounts } from "../shared/changeSize";
import type { KanbanMetadata, TaskSessionDetails } from "../shared/kanban";
import type { TaskSummary } from "../types";
import {
  makeKanbanGuardrail,
  makeKanbanMetadata,
  makeKanbanScheduler,
  makePivanWorkspaceWithTasks,
  makeTaskSummary,
} from "./factories";

function project(
  kanban: KanbanMetadata | null,
  task: Partial<TaskSummary> = {},
  reason: string | null = null,
  reviewed?: TaskSessionDetails["reviewed"],
) {
  const [card] = deriveKanbanCards(
    makePivanWorkspaceWithTasks([makeTaskSummary({ ...task, kanban })]).epics,
  );
  return projectTaskDetails({ ...card, nextAction: "Card action." }, reason, reviewed);
}

const longStatus = "🟡 In progress — inspecting a particularly long task status description";
const longVersion = "2.7.0-preview+" + "x".repeat(250);
const longAction = "Inspect the long next step without board-card truncation. ".repeat(20);

describe("Task brief fields", () => {
  it.each([
    {
      name: "classified: five fields",
      kanban: makeKanbanMetadata({
        classification: { workType: "Fix · accessibility", area: "Kanban & Cockpit" },
        implementationStartedAt: "2020-01-01T09:00:00Z",
      }),
      task: { statusText: "✅ Done", completedAt: "2020-01-01T09:12:00Z", progressPercent: 75 },
      expected: { status: "✅ Done", progress: "75%", lane: "Done" },
    },
    {
      name: "no metadata: three fields",
      kanban: null,
      task: { statusText: longStatus, progressPercent: undefined },
      expected: { status: longStatus, progress: "0%", lane: "Implementation" },
    },
  ])("orders and populates the fields for $name", ({ kanban, task, expected }) => {
    const { brief } = project(kanban, task);
    expect(brief.fields).toEqual([
      { label: "Status", value: expected.status },
      { label: "Progress", value: expected.progress },
      { label: "Lane", value: expected.lane },
      ...(kanban
        ? [
            { label: "Type", value: "Fix · accessibility", classification: true },
            { label: "Area", value: "Kanban & Cockpit", classification: true },
          ]
        : []),
    ]);
  });

  it.each([
    ["keep verdict", { reviewVerdict: "keep" }, "no", "Keep"],
    ["follow-up verdict", { reviewVerdict: "followUp" }, "yes", "Follow up"],
    ["reconsider verdict", { reviewVerdict: "reconsider" }, "yes", "Reconsider"],
    ["review file", { hasReview: true }, "no", "Reviewed"],
    ["review reply", {}, "yes", "Reviewed"],
    ["review not needed", { statusText: "❌ Cancelled" }, "notNeeded", "Not needed"],
    ["unavailable transcript", {}, "unknown", "Unknown"],
    ["no review", {}, "no", "Not reviewed"],
    ["cancelled, unavailable transcript", { statusText: "❌ Cancelled" }, "unknown", undefined],
    ["cancelled, no review", { statusText: "❌ Cancelled" }, "no", undefined],
    ["sessions loading", {}, undefined, undefined],
  ] satisfies Array<
    [string, Partial<TaskSummary>, TaskSessionDetails["reviewed"] | undefined, string | undefined]
  >)("projects Review for %s", (_name, task, reviewed, expected) => {
    expect(
      project(null, task, null, reviewed).brief.fields.find(({ label }) => label === "Review")
        ?.value,
    ).toBe(expected);
  });

  it.each([
    [3, 1, { label: "Friction", value: "2 of 3 processed", warning: true }],
    [3, 0, { label: "Friction", value: "3 of 3 processed", warning: false }],
    [3, undefined, undefined],
    [0, 0, undefined],
  ] as const)(
    "projects Friction with %s recorded and %s unprocessed",
    (total, pending, expected) => {
      const { brief } = project(null, { frictionCount: total, unprocessedFrictionCount: pending });
      expect(brief.fields.find(({ label }) => label === "Friction")).toEqual(expected);
    },
  );
});

function row(
  kind: TaskSessionDetails["rows"][number]["kind"],
  model: string | null,
  knownCostUsd: number | null,
  incomplete = knownCostUsd === null,
) {
  return {
    kind,
    model,
    knownCostUsd,
    incomplete,
    turns: null,
    workingMs: null,
    timeIncomplete: true,
  };
}

describe("Task sessions", () => {
  const planning = row("planning", "planner/sonnet", 0.804372);
  const build = row("implementation", "worker/sol (explicit Start override)", 2.6498566);
  const review = row("review", "reviewer/sonnet", 0.4058665);
  const fixes = row("followUpFixes", "worker/terra", 0.4108894);

  it.each([
    ["planned and built", [planning, build], "$3.45"],
    ["reviewed", [planning, build, review], "$3.86"],
    ["reviewed and fixed", [planning, build, review, fixes], "$4.27"],
    [
      "incomplete",
      [
        row("planning", null, 0),
        row("implementation", "worker/sol", 1, true),
        row("review", "reviewer/sonnet", null),
      ],
      "$1.00 + unknown",
    ],
    ["no sessions", [], "—"],
  ] as const)("projects totals for %s", (_label, rows, total) => {
    expect(projectTaskSessions({ rows: [...rows], reviewed: "no" })).toMatchObject({
      totalCost: total,
      totalWorkingTime: rows.length ? "Unknown" : "—",
    });
  });

  it.each([
    [[], [], "—"],
    [[null], ["Unknown turns"], "Unknown turns"],
    [[0], ["0 turns"], "0 turns"],
    [[1], ["1 turn"], "1 turn"],
    [[1, 41, 0], ["1 turn", "41 turns", "0 turns"], "42 turns"],
    [[1, 41, null], ["1 turn", "41 turns", "Unknown turns"], "42 turns + unknown"],
    [[0, null], ["0 turns", "Unknown turns"], "0 turns + unknown"],
  ] as const)("projects turns from %j", (counts, expectedRows, totalTurns) => {
    const details = projectTaskSessions({
      rows: counts.map((turns) => ({ ...build, turns })),
      reviewed: "no",
    });
    expect(details.rows.map(({ turns }) => turns)).toEqual(expectedRows);
    expect(details.totalTurns).toBe(totalTurns);
  });

  it("keeps distinct rows, small and zero costs, and unknown amounts", () => {
    expect(
      projectTaskSessions({
        rows: [
          planning,
          build,
          review,
          fixes,
          row("review", "reviewer/sonnet", null),
          row("review", "p/free", 0),
          row("review", "p/small", 0.004321),
        ],
        reviewed: "yes",
      }).rows.map(({ kind, model, cost }) => ({ kind, model, cost })),
    ).toEqual([
      { kind: "Planning", model: "planner/sonnet", cost: "$0.80" },
      { kind: "Implementation", model: "worker/sol", cost: "$2.65" },
      { kind: "Review", model: "reviewer/sonnet", cost: "$0.41" },
      { kind: "Follow-up", model: "worker/terra", cost: "$0.41" },
      { kind: "Review", model: "reviewer/sonnet", cost: "Unknown" },
      { kind: "Review", model: "p/free", cost: "$0.00" },
      { kind: "Review", model: "p/small", cost: "$0.004321" },
    ]);
  });

  it("sums raw working time before rounding and keeps cost and time completeness independent", () => {
    const details = projectTaskSessions({
      rows: [
        { ...row("planning", null, null), workingMs: 29_000, timeIncomplete: false },
        { ...row("implementation", "worker/sol", 1), workingMs: 29_000 },
        row("review", "reviewer/sonnet", 0.1),
      ],
      reviewed: "yes",
    });
    expect(details).toMatchObject({
      totalCost: "$1.10 + unknown",
      totalWorkingTime: "1 min + unknown",
      rows: [
        { workingTime: "0 min", cost: "Unknown" },
        { workingTime: "0 min + unknown", cost: "$1.00" },
        { workingTime: "Unknown", cost: "$0.10" },
      ],
    });
  });

  it.each([
    ["absent", undefined, null, "Unknown", "Unknown"],
    [
      "unresolved",
      null,
      "Pi default/configured model — unresolved (no model)",
      "Unknown",
      "Unknown",
    ],
    [
      "settings suffix",
      "p/model.v2+(preview)/variant:latest",
      "q/model (App Settings default)",
      "p/model.v2+(preview)/variant:latest",
      "q/model",
    ],
    [
      "start suffix",
      "p/" + "long".repeat(80),
      "q/model (explicit Start override)",
      "p/" + "long".repeat(80),
      "q/model",
    ],
    ["Pi suffix", "p/model", "q/model(foo) (Pi current model)", "p/model", "q/model(foo)"],
    ["literal punctuation", "p/model", "q/model(foo)", "p/model", "q/model(foo)"],
    ["unknown suffix", null, "q/model (unrecognized diagnostic)", "Unknown", "Unknown"],
  ])(
    "projects %s model identities without changing recorded facts",
    (_name, plannerModel, executionModel, planner, execution) => {
      const rows = [
        row("planning", plannerModel ?? null, null),
        row("implementation", executionModel, null),
      ];
      expect(projectTaskSessions({ rows, reviewed: "no" }).rows.map(({ model }) => model)).toEqual([
        planner,
        execution,
      ]);
    },
  );
});

describe("General info and Evidence", () => {
  it.each([
    ["missing fields", undefined, undefined],
    ["explicit nulls", null, null],
    ["different versions", "2.7.0", longVersion],
    ["reversed versions", longVersion, "2.7.0"],
    ["empty strings", "", ""],
  ])("orders the run and version fields with %s", (_name, created, implemented) => {
    const { general } = project(
      makeKanbanMetadata({
        createdWithPivanVersion: created,
        firstImplementationPivanVersion: implemented,
        scheduler: makeKanbanScheduler({ runId: "run-1" }),
      }),
    );
    expect(general.runFields).toEqual([
      { label: "Last updated", value: "2026-06-20T09:00:00Z" },
      { label: "Run ID", value: "run-1" },
      ...(created ? [{ label: "Created with Pivan", value: created }] : []),
      ...(implemented ? [{ label: "Implemented with Pivan", value: implemented }] : []),
    ]);
  });

  it.each([
    ["absence of metadata", null, "found history", null, { value: "found history" }],
    ["missing scheduler", makeKanbanMetadata(), null, null, null],
    [
      "recorded session and outcome",
      makeKanbanMetadata({
        scheduler: makeKanbanScheduler({
          piSession: "session cockpit:1",
          lastOutcome: "Finished.",
        }),
      }),
      "found history",
      "Finished.",
      { value: "session cockpit:1" },
    ],
    [
      "blank session and outcome",
      makeKanbanMetadata({ scheduler: makeKanbanScheduler({ piSession: "", lastOutcome: "" }) }),
      "found history",
      null,
      { value: "found history" },
    ],
  ] as const)(
    "displays session and outcome for %s",
    (_name, metadata, reason, lastOutcome, aiSession) => {
      expect(project(metadata, {}, reason).general).toMatchObject({ lastOutcome, aiSession });
    },
  );

  it.each([
    [
      "explicit metadata",
      "Inspect the task evidence.",
      "🟡 In progress",
      "Inspect the task evidence.",
    ],
    ["explicit empty string", "", "🟡 In progress", ""],
    ["null handoff", null, "🟡 In progress", "Card action."],
    ["absent metadata", undefined, "🟡 Not started", "Card action."],
    ["long action on active task", longAction, "🟡 In progress", longAction],
    ["long action on Done task", longAction, "✅ Done", longAction],
    ["close evidence on Done task", "Review close evidence.", "✅ Done", "Review close evidence."],
  ])("selects a next action for %s", (_name, handoffNextAction, statusText, expected) => {
    const metadata =
      handoffNextAction === undefined ? null : makeKanbanMetadata({ handoffNextAction });
    expect(project(metadata, { statusText }).general.nextAction).toBe(expected);
  });

  it.each([
    [
      "explicit failure with context",
      { checked: true, status: "failed", reason: "Fix tests", evidence: "log" },
      "Tests: failed — Fix tests (log)",
    ],
    ["legacy checked", { checked: true }, "Tests: passed"],
    ["legacy unchecked", { checked: false }, "Tests: not-started"],
  ] as const)("projects engineering observations for %s", (_name, guardrail, text) => {
    const { general } = project(
      makeKanbanMetadata({ guardrails: [makeKanbanGuardrail({ label: "Tests", ...guardrail })] }),
    );
    expect(general.observations.map((observation) => observation.text)).toEqual([text]);
  });

  it.each([
    [
      "line and semicolon separators",
      "A.; B\nC; D",
      "Ignored outcome",
      ["A.", "B", "C", "D"],
      false,
    ],
    [
      "whitespace and empty items",
      "; first;  \n\n second ;\r\nthird\n",
      null,
      ["first", "second", "third"],
      false,
    ],
    [
      "trailing separator",
      "One note without a separator; ",
      null,
      ["One note without a separator"],
      false,
    ],
    [
      "literal semicolon",
      "Version 1.7.0;no space keeps one row",
      null,
      ["Version 1.7.0;no space keeps one row"],
      false,
    ],
    [
      "outcome fallback",
      null,
      " Session finished: needs operator review. ",
      ["Session finished: needs operator review."],
      true,
    ],
    ["empty metadata evidence", null, null, ["No explicit evidence recorded yet."], true],
  ])("projects one row per item: %s", (_name, handoffEvidence, lastOutcome, items, muted) => {
    const metadata = Object.freeze(
      makeKanbanMetadata({ handoffEvidence, scheduler: makeKanbanScheduler({ lastOutcome }) }),
    );
    expect(project(metadata).evidence).toEqual({ items, muted });
    expect(metadata.handoffEvidence).toBe(handoffEvidence);
  });

  it("shows truthful defaults without a Kanban record", () => {
    const { evidence, general, brief } = project(null, { statusText: "" });
    expect(brief.fields[0]).toEqual({ label: "Status", value: "unknown" });
    expect(general.runFields).toEqual([]);
    expect(general.lastOutcome).toBeNull();
    expect(general.aiSession).toBeNull();
    expect(evidence).toEqual({ items: ["No explicit evidence recorded yet."], muted: true });
  });
});

it.each([
  [
    "plural with grouped lines and compact characters",
    { files: 3, linesAdded: 1200, linesRemoved: 40, charsAdded: 12000, charsRemoved: 400 },
    ["3", "files", "+1,200 / −40", "+12.0k / −400"],
  ],
  [
    "singular with no removals",
    { files: 1, linesAdded: 20, linesRemoved: 0, charsAdded: 99, charsRemoved: 0 },
    ["1", "file", "+20 / −0", "+99 / −0"],
  ],
] satisfies Array<[string, ChangeSizeCounts, [string, string, string, string]]>)(
  "summarizes headline change size only: %s",
  (_name, headline, [files, fileUnit, lines, characters]) => {
    const size: ChangeSize = {
      schemaVersion: 1,
      baseCommit: "a".repeat(40),
      mergeCommit: "b".repeat(40),
      rulesSource: "default",
      rulesVersion: "1",
      fallback: { used: false, reason: null },
      truncated: false,
      totals: { headline, all: { ...headline, files: 9, linesAdded: 9888 } },
      categories: [],
      renameCount: 0,
      binaryFiles: 0,
    };
    expect(recordedChangeSizeSummaryParts(size, "lines")).toEqual({
      files,
      fileUnit,
      delta: lines,
      unit: "lines",
    });
    expect(recordedChangeSizeSummaryParts(size, "characters")).toEqual({
      files,
      fileUnit,
      delta: characters,
      unit: "chars",
    });
  },
);
