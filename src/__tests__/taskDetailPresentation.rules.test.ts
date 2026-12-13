import { describe, expect, it } from "vitest";
import { deriveKanbanCards } from "../features/kanban/model/kanbanBoard";
import {
  formatRecordedChangeSizeSummary,
  projectTaskDetails,
} from "../features/kanban/model/taskDetailPresentation";
import type { ChangeSize, ChangeSizeCounts } from "../shared/changeSize";
import type { KanbanMetadata } from "../shared/kanban";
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
) {
  const [card] = deriveKanbanCards(
    makePivanWorkspaceWithTasks([makeTaskSummary({ ...task, kanban })]).epics,
  );
  return projectTaskDetails({ ...card, nextAction: "Card action." }, reason);
}

const longStatus = "🟡 In progress — inspecting a particularly long task status description";
const longVersion = "2.7.0-preview+" + "x".repeat(250);
const longAction = "Inspect the long next step without board-card truncation. ".repeat(20);

const cost = (planning: string, implementation: string, execution: string | null) => [
  { label: "Planning cost", value: planning },
  { label: "Impl. Cost", value: implementation },
  { label: "Execution", value: execution },
];

describe("Task brief fields", () => {
  it.each([
    {
      name: "classified: five fields per row",
      kanban: makeKanbanMetadata({
        classification: { workType: "Fix · accessibility", area: "Kanban & Cockpit" },
        planningSessionCostUsd: 0.004321,
        plannerModel: "planner/model",
        scheduler: makeKanbanScheduler({ sessionCostUsd: 1.25, executionModel: "worker/model" }),
        implementationStartedAt: "2020-01-01T09:00:00Z",
      }),
      task: { statusText: "✅ Done", completedAt: "2020-01-01T09:12:00Z", progressPercent: 75 },
      expected: { status: "✅ Done", progress: "75%", lane: "Done", start: "Execution" },
    },
    {
      name: "no metadata: four fields per row",
      kanban: null,
      task: { statusText: longStatus, progressPercent: undefined },
      expected: { status: longStatus, progress: "0%", lane: "Implementation", start: "Impl. Cost" },
    },
  ])("orders and populates the fields for $name", ({ kanban, task, expected }) => {
    const { brief } = project(kanban, task);
    expect(brief).toMatchObject({ classified: Boolean(kanban), secondRowStart: expected.start });
    expect(brief.fields).toEqual([
      { label: "Status", value: expected.status },
      { label: "Progress", value: expected.progress },
      { label: "Lane", value: expected.lane },
      ...(kanban
        ? cost("$0.004321", "$1.25", "12 min")
        : cost("not recorded", "not recorded", null)),
      { label: "Planner model", value: kanban ? "planner/model" : "Unknown" },
      { label: "Execution model", value: kanban ? "worker/model" : "Unknown" },
      ...(kanban
        ? [
            { label: "Type", value: "Fix · accessibility" },
            { label: "Area", value: "Kanban & Cockpit" },
          ]
        : []),
    ]);
    expect(kanban?.scheduler?.runState).toBe(kanban ? "running" : undefined);
  });

  it.each([
    [
      "running without completion",
      "🟡 In progress",
      "running",
      0.004321,
      "2020-01-01T09:00:00Z",
      null,
      "$0.004321",
      null,
    ],
    [
      "long completion",
      "✅ Done",
      "succeeded",
      1.25,
      "2020-01-01T09:00:00Z",
      "2020-01-02T01:31:00Z",
      "$1.25",
      "16 h 31 min",
    ],
    [
      "interrupted without a start",
      "🟡 In progress",
      "timeout",
      null,
      null,
      "2020-01-01T09:12:00Z",
      "not recorded",
      null,
    ],
  ] as const)(
    "keeps truthful costs and duration when %s",
    (_name, statusText, runState, amount, start, completedAt, label, duration) => {
      const scheduler = Object.freeze(makeKanbanScheduler({ runState, sessionCostUsd: amount }));
      const { brief } = project(
        makeKanbanMetadata({
          scheduler,
          planningSessionCostUsd: amount,
          implementationStartedAt: start,
        }),
        { statusText, completedAt },
      );
      expect(brief.fields.slice(3, 6)).toEqual(cost(label, label, duration));
      expect(scheduler.runState).toBe(runState);
    },
  );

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
      const scheduler = Object.freeze(makeKanbanScheduler({ executionModel }));
      const metadata = Object.freeze(makeKanbanMetadata({ plannerModel, scheduler }));
      expect(project(metadata).brief.fields.slice(6, 8)).toEqual([
        { label: "Planner model", value: planner },
        { label: "Execution model", value: execution },
      ]);
      expect(scheduler.executionModel).toBe(executionModel);
      expect(metadata.plannerModel).toBe(plannerModel);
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
      { label: "Created with Pivan", value: created || "Unknown" },
      { label: "Implemented with Pivan", value: implemented || "Unknown" },
    ]);
  });

  it.each([
    ["absence of metadata", null, "found history", "—", "found history"],
    ["missing scheduler", makeKanbanMetadata(), null, "—", "—"],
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
      "session cockpit:1",
    ],
    [
      "blank session and outcome",
      makeKanbanMetadata({ scheduler: makeKanbanScheduler({ piSession: "", lastOutcome: "" }) }),
      "found history",
      "—",
      "—",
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
    expect(general.runFields.map(({ value }) => value)).toEqual(["—", "—", "Unknown", "Unknown"]);
    expect(evidence).toEqual({ items: ["No explicit evidence recorded yet."], muted: true });
  });
});

it.each([
  [
    "plural with grouped lines and compact characters",
    { files: 3, linesAdded: 1200, linesRemoved: 40, charsAdded: 12000, charsRemoved: 400 },
    "3 files · +1,200 / −40 lines · +12.0k / −400 chars",
  ],
  [
    "singular with no removals",
    { files: 1, linesAdded: 20, linesRemoved: 0, charsAdded: 99, charsRemoved: 0 },
    "1 file · +20 / −0 lines · +99 / −0 chars",
  ],
] satisfies Array<[string, ChangeSizeCounts, string]>)(
  "summarizes headline change size only: %s",
  (_name, headline, expected) => {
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
    expect(formatRecordedChangeSizeSummary(size)).toBe(`Change size · ${expected}`);
  },
);
