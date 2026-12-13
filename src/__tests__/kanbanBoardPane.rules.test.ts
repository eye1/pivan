import { afterEach, describe, expect, it, vi } from "vitest";
import { deriveKanbanCards } from "../features/kanban/model/kanbanBoard";
import {
  ALL_LANE_IDS,
  contextualKanbanEpicId,
  deriveKanbanBoardFilterView,
  initialKanbanFilters,
  normalizePersistedTaskAgeFilter,
  type KanbanFilterPrefs,
} from "../features/kanban/model/kanbanBoardFilters";
import { canShowKanbanCardStart } from "../features/kanban/model/kanbanCardEligibility";
import {
  boardResumeLookups,
  currentBoardResumePaths,
} from "../features/kanban/model/kanbanBoardResume";
import {
  makeEpicSummary,
  makeKanbanMetadata,
  makeKanbanScheduler,
  makePivanWorkspaceWithTasks,
  makeTaskSummary,
} from "./factories/index";
import type { TaskSummary } from "../types";

function task(slug: string, fields: Partial<TaskSummary> = {}) {
  return makeTaskSummary({ slug, path: `/ws/${slug}`, ...fields });
}

describe("board filters", () => {
  afterEach(() => vi.useRealTimers());

  const own = { name: " Board Operator ", error: null };
  const recent = "2026-07-16T10:00:00Z";
  const workspace = makePivanWorkspaceWithTasks(
    [
      task("mine by lock", {
        lock: { owner: "Board Operator", started: recent },
        createdBy: "Someone else",
      }),
      task("mine by author", { createdBy: "board operator", createdDate: null }),
      task("recent done", {
        statusText: "✅ Done",
        createdBy: "Someone else",
        kanban: makeKanbanMetadata({
          transitions: [{ at: recent, fromLane: "QA", toLane: "Done", reason: null }],
        }),
      }),
      task("old done", {
        statusText: "✅ Done",
        createdBy: "Board Operator",
        terminalAt: "2000-01-01T00:00:00Z",
      }),
      task("undated cancelled", {
        statusText: "❌ Cancelled",
        createdBy: "Board Operator",
        terminalAt: null,
        createdDate: null,
      }),
    ],
    {
      extraEpics: [
        makeEpicSummary({
          id: "E0008",
          tasks: [task("other epic", { createdBy: "Board Operator" })],
        }),
      ],
      workspaceOverrides: { currentUser: own },
    },
  );
  const cards = deriveKanbanCards(workspace.epics);
  const defaults = initialKanbanFilters({});
  const mainEpic = workspace.epics[0].id;

  it("initializes the age and lanes while discarding obsolete status preferences", () => {
    const saved = {
      selectedStatuses: ["todo"],
      taskAgeFilter: "2d" as const,
      selectedLaneIds: ["done" as const],
    };
    expect(defaults).toEqual({
      selectedEpicIds: [],
      selectedLaneIds: ALL_LANE_IDS,
      epicFilterTouched: false,
      myTasksOnly: false,
      taskAgeFilter: "7d",
    });
    expect(initialKanbanFilters(saved)).toEqual({
      ...defaults,
      selectedLaneIds: ["done"],
      taskAgeFilter: "2d",
    });
    expect(normalizePersistedTaskAgeFilter("bad")).toBeNull();
    expect(contextualKanbanEpicId(workspace, "/ws/other epic")).toBe("E0008");
    expect(contextualKanbanEpicId(workspace, "/ws/missing")).toBeNull();
  });

  it.each([1, 2, 3, 7, 14, 30] as const)("describes the %i-day terminal-only filter", (days) => {
    const view = deriveKanbanBoardFilterView(cards, workspace, {
      ...defaults,
      taskAgeFilter: `${days}d`,
    });
    const unit = days === 1 ? "day" : "days";
    expect(view.selectedAgeFilterOption).toMatchObject({
      label: `Last ${days} ${unit}`,
      description: `Limit completed/cancelled tasks to the last ${days} ${unit}; use trace date as fallback. Unfinished tasks are unaffected`,
    });
  });

  it("composes epic, lane, assignee and terminal age without removing undated unfinished tasks", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-07-16T12:00:00Z"));
    const view = (overrides: Partial<KanbanFilterPrefs> = {}, currentUser = own) =>
      deriveKanbanBoardFilterView(
        cards,
        { ...workspace, currentUser },
        { ...defaults, ...overrides },
      );
    const slugs = (board: ReturnType<typeof view>) =>
      board.filteredCards.map(({ task }) => task.slug);
    expect(slugs(view())).toEqual(["mine by lock", "mine by author", "recent done", "other epic"]);
    const filters = {
      selectedEpicIds: [mainEpic],
      selectedLaneIds: ["coding", "done"] satisfies KanbanFilterPrefs["selectedLaneIds"],
      myTasksOnly: true,
    };
    expect(slugs(view(filters))).toEqual(["mine by lock", "mine by author"]);
    expect(slugs(view({ ...filters, taskAgeFilter: "all" }))).toEqual([
      "mine by lock",
      "mine by author",
      "old done",
      "undated cancelled",
    ]);
    expect(slugs(view(filters, { ...own, name: " " }))).toEqual([
      "mine by lock",
      "mine by author",
      "recent done",
    ]);
    expect(slugs(view({ epicFilterTouched: true, selectedEpicIds: [] }))).toEqual([]);
    expect(view({ selectedLaneIds: [] }).visibleLanes).toEqual([]);
  });

  it.each([
    {
      name: "general",
      filters: { selectedLaneIds: [] },
      message: "No Kanban cards match the current filters. Clear filters to bring cards back.",
    },
    {
      name: "assignee",
      filters: { selectedLaneIds: [], myTasksOnly: true },
      message: "No Kanban cards match My tasks and the current Epic/Lane filters.",
    },
    {
      name: "terminal age",
      filters: { selectedLaneIds: ["done"] },
      message:
        "No completed/cancelled cards match the current filters. Terminal age is limited to Last 7 days; choose Show all to include older or undated completed/cancelled tasks.",
    },
    {
      name: "assignee and age",
      filters: { selectedLaneIds: ["done"], myTasksOnly: true },
      message:
        "No completed/cancelled cards match My tasks, the current Epic/Lane filters, and Last 7 days. Choose Show all to include older or undated completed/cancelled tasks.",
    },
  ] as const)("explains an empty board caused by $name", ({ filters, message }) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-07-26T12:00:00Z"));
    const view = deriveKanbanBoardFilterView(cards, workspace, {
      ...defaults,
      ...filters,
      selectedLaneIds: [...filters.selectedLaneIds],
    });
    expect(view.filteredCards).toEqual([]);
    expect(view.emptyBoardMessage).toBe(message);
  });
});

describe("board execution visibility", () => {
  const ready = makeKanbanMetadata({ currentLane: "Intake", substate: "Ready" });
  const recorded = makeKanbanScheduler({
    piSession: "recorded-rpc cockpit:7",
    piSessionPath: "/fixture/run.jsonl",
  });
  it.each([
    { name: "legacy without metadata", fields: { kanban: null }, allowed: true },
    {
      name: "historical Proposed",
      fields: { statusText: "🔵 Proposed", taskCreationState: "creating" },
      allowed: false,
    },
    { name: "unfinalized creation", fields: { taskCreationState: "creating" }, allowed: false },
    {
      name: "planning cost only",
      fields: { kanban: { ...ready, planningSessionCostUsd: 1.207881 } },
      allowed: true,
    },
    {
      name: "initialized workflow",
      fields: {
        kanban: {
          ...ready,
          autonomyLevel: "A1",
          scheduler: { ...recorded, runState: "idle", runId: null, attempt: 0 },
        },
      },
      allowed: true,
    },
    { name: "dispatcher-managed Blocked", fields: { statusText: "🔴 Blocked" }, allowed: true },
    {
      name: "non-dispatcher mode",
      fields: { kanban: { ...ready, modeType: "Hybrid" } },
      allowed: false,
    },
    { name: "live worker", fields: {}, live: true, allowed: false },
    { name: "resumable worker even without callback", fields: {}, resume: true, allowed: false },
  ] satisfies Array<{
    name: string;
    fields: Partial<TaskSummary>;
    allowed: boolean;
    live?: boolean;
    resume?: boolean;
  }>)("Start: $name", ({ fields, allowed, ...link }) => {
    expect(
      canShowKanbanCardStart(task("candidate", { kanban: ready, ...fields }), {
        liveLinkedSession: "live" in link && link.live === true,
        resumeAvailable: "resume" in link && link.resume === true,
      }),
    ).toBe(allowed);
  });

  it.each<{
    name: string;
    lookup: boolean;
    runState?: typeof recorded.runState;
    statusText?: string;
    live?: number[];
    rpc?: string | null;
    sessionPath?: string | null;
    piSession?: string | null;
  }>([
    { name: "cold succeeded unfinished", runState: "succeeded", lookup: true },
    { name: "blocked QA", runState: "blocked", statusText: "🔴 Blocked", lookup: true },
    { name: "closed review", runState: "needs-operator", lookup: true },
    { name: "running with ended tab", runState: "running", lookup: true },
    { name: "reused cockpit ID", rpc: "foreign", live: [7], lookup: true },
    { name: "exact live worker", live: [7], lookup: false },
    { name: "legacy live cockpit without a registered RPC", live: [7], rpc: null, lookup: false },
    { name: "done lifecycle", statusText: "✅ Done", lookup: false },
    { name: "cancelled lifecycle", statusText: "❌ Cancelled", lookup: false },
    { name: "cancelled run", runState: "cancelled", lookup: false },
    { name: "proposed", statusText: "🔵 Proposed", lookup: false },
    { name: "no recorded file", sessionPath: null, lookup: false },
    { name: "no linkage", piSession: null, lookup: false },
  ])(
    "lookup: $name",
    ({
      lookup,
      runState = "blocked",
      statusText = "🟡 In progress",
      live = [],
      rpc = "recorded-rpc",
      sessionPath = recorded.piSessionPath,
      piSession = recorded.piSession,
    }) => {
      const candidate = task("resume", {
        statusText,
        kanban: {
          ...ready,
          scheduler: { ...recorded, runState, piSessionPath: sessionPath, piSession },
        },
      });
      const cards = deriveKanbanCards(makePivanWorkspaceWithTasks([candidate]).epics);
      const lookups = boardResumeLookups(cards, live, rpc === null ? {} : { 7: rpc }, {});
      expect(lookups.map(({ taskPath, sessionPath }) => [taskPath, sessionPath])).toEqual(
        lookup ? [[candidate.path, recorded.piSessionPath]] : [],
      );
    },
  );

  it("invalidates already completed results when the path or live identity facts change", () => {
    const lookups = (path: string, rpc: string, livePath: string) =>
      boardResumeLookups(
        deriveKanbanCards(
          makePivanWorkspaceWithTasks([
            task("resume", {
              kanban: { ...ready, scheduler: { ...recorded, piSessionPath: path } },
            }),
          ]).epics,
        ),
        [7],
        { 7: rpc },
        { [rpc]: livePath },
      );
    const original = lookups("/old", "other", "/fork");
    const result = { "/ws/resume": { lookupKey: original[0].lookupKey, path: "/local" } };
    expect(currentBoardResumePaths(original, result)).toEqual({ "/ws/resume": "/local" });
    for (const changed of [
      lookups("/new", "other", "/fork"),
      lookups("/old", "new-rpc", "/fork"),
      lookups("/old", "other", "/another-fork"),
    ]) {
      expect(currentBoardResumePaths(changed, result)).toEqual({ "/ws/resume": null });
    }
    expect(currentBoardResumePaths(lookups("/old", "other", "/old"), result)).toEqual({});
  });
});
