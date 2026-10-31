import { describe, expect, it } from "vitest";
import {
  buildPiSessionTabViews,
  findLiveRegisteredPiTab,
  mergePiSessionTabs,
  movePiSessionId,
  reconcilePiSessionOrder,
  piSessionStatusClass,
  planPiSessionClose,
  shouldAutoFocusRegisteredPiSession,
  type PiSessionTabInfo,
  type RegisteredPiSessionTab,
} from "../features/session-launch/domain/shellModel";

const registeredTabs: RegisteredPiSessionTab[] = [
  {
    sessionId: "kanban-task-workflow-1",
    cockpitSessionId: 11,
    label: "  T0626 refactor  ",
    context: { taskPath: "/workspace/epics/E0007/T0626" },
  },
  {
    sessionId: "guided-create-task-2",
    cockpitSessionId: 12,
    label: null,
    context: null,
  },
];

const localTabs: PiSessionTabInfo[] = [
  { sessionId: "kanban-task-workflow-1", cockpitSessionId: null, label: "Local rename" },
  { sessionId: "pi-session-manual", cockpitSessionId: null, label: "Pi manual" },
];

describe("piSessionShellModel", () => {
  it("reconciles unique survivors and appends arrivals without retaining stale IDs", () => {
    const order = ["c", "a", "b"];
    expect(reconcilePiSessionOrder(order, ["a", "b", "c"])).toBe(order);
    expect(reconcilePiSessionOrder(["c", "c", "gone", "a"], ["a", "b", "c", "d", "d"])).toEqual([
      "c",
      "a",
      "b",
      "d",
    ]);
    expect(reconcilePiSessionOrder(order, [])).toEqual([]);
    expect(reconcilePiSessionOrder([], ["a"])).toEqual(["a"]);
  });

  it.each([
    ["a", "c", "after", ["b", "c", "a"]],
    ["c", "a", "before", ["c", "a", "b"]],
    ["a", "b", "after", ["b", "a", "c"]],
    ["b", "a", "before", ["b", "a", "c"]],
    ["a", "c", "before", ["b", "a", "c"]],
    ["c", "a", "after", ["a", "c", "b"]],
  ] as const)("moves %s %s %s by identity", (source, target, edge, expected) => {
    const order = ["a", "b", "c"];
    expect(movePiSessionId(order, source, target, edge)).toEqual(expected);
    expect(order).toEqual(["a", "b", "c"]);
  });

  it("keeps empty, single, foreign, self and identical moves inert", () => {
    for (const order of [[], ["a"], ["a", "b", "c"]]) {
      expect(movePiSessionId(order, "a", "a", "before")).toBe(order);
      expect(movePiSessionId(order, "foreign", "a", "before")).toBe(order);
      expect(movePiSessionId(order, "a", "gone", "after")).toBe(order);
    }
    const order = ["a", "b", "c"];
    expect(movePiSessionId(order, "a", "b", "before")).toBe(order);
    expect(movePiSessionId(order, "c", "b", "after")).toBe(order);
  });

  it("projects mixed registered and local tabs without changing ordering or registration identity", () => {
    expect(mergePiSessionTabs(registeredTabs, localTabs)).toEqual([
      { sessionId: "kanban-task-workflow-1", cockpitSessionId: 11, label: "T0626 refactor" },
      { sessionId: "guided-create-task-2", cockpitSessionId: 12, label: "Pi 12" },
      { sessionId: "pi-session-manual", cockpitSessionId: null, label: "Pi manual" },
    ]);
  });

  it("derives registered labels and autofocus policy for manual, Kanban start/resume, and guided Create sessions", () => {
    expect(
      mergePiSessionTabs(
        [
          { sessionId: "kanban-task-1", cockpitSessionId: 3, label: " " },
          { sessionId: "plain", cockpitSessionId: 4 },
        ],
        [],
      ).map((tab) => tab.label),
    ).toEqual(["Kanban task", "Pi 4"]);

    expect(shouldAutoFocusRegisteredPiSession("guided-create-task-1")).toBe(true);
    expect(
      shouldAutoFocusRegisteredPiSession("kanban-task-workflow-1", { taskPath: "/task" }),
    ).toBe(true);
    expect(
      shouldAutoFocusRegisteredPiSession("kanban-task-workflow-resume-1", {
        taskPath: "/task",
      }),
    ).toBe(false);
    expect(shouldAutoFocusRegisteredPiSession("kanban-task-workflow-1", null)).toBe(false);
    expect(shouldAutoFocusRegisteredPiSession("pi-session-manual", { taskPath: "/task" })).toBe(
      false,
    );
  });

  it("derives live, active, status, and status-presentation facts", () => {
    expect(findLiveRegisteredPiTab(registeredTabs, 12)?.sessionId).toBe("guided-create-task-2");
    expect(findLiveRegisteredPiTab(registeredTabs, 99)).toBeNull();

    const displayed = mergePiSessionTabs(registeredTabs, localTabs);
    expect(
      buildPiSessionTabViews(displayed, "pi-session-manual", { "pi-session-manual": "running" }),
    ).toEqual([
      expect.objectContaining({
        sessionId: "kanban-task-workflow-1",
        status: "disconnected",
        isActive: false,
      }),
      expect.objectContaining({
        sessionId: "guided-create-task-2",
        status: "disconnected",
        isActive: false,
      }),
      expect.objectContaining({
        sessionId: "pi-session-manual",
        status: "running",
        isActive: true,
      }),
    ]);
    expect(piSessionStatusClass("running")).toBe("pi-session-tab-status-busy");
    expect(piSessionStatusClass("connecting")).toBe("pi-session-tab-status-busy");
    expect(piSessionStatusClass("idle")).toBe("pi-session-tab-status-idle");
    expect(piSessionStatusClass("connected")).toBe("pi-session-tab-status-idle");
    expect(piSessionStatusClass("disconnected")).toBe("pi-session-tab-status-unknown");
  });

  it.each([0, 37, 100, -10, 120, null, NaN, Infinity])(
    "projects canonical progress %s independently of runtime status and bounds finite values",
    (progress) => {
      const tabs = ["running", "idle", "blocked", "disconnected", "finished"].map(
        (status, index) => ({ sessionId: status, cockpitSessionId: index, label: status }),
      );
      const views = buildPiSessionTabViews(
        tabs,
        "running",
        Object.fromEntries(tabs.map((tab) => [tab.sessionId, tab.sessionId])),
        {
          byTaskPath: new Map([["/ws/task", progress]]),
          creationSessionIds: new Set(),
          sessionsById: {},
          contextByCockpitId: Object.fromEntries(
            tabs.map((tab) => [tab.cockpitSessionId, { taskPath: "/ws/task" }]),
          ),
        },
      );
      const expected =
        progress !== null && Number.isFinite(progress)
          ? Math.min(100, Math.max(0, progress))
          : null;
      expect(views.map((tab) => tab.taskProgressPercent)).toEqual(tabs.map(() => expected));
      expect(views.map((tab) => tab.status)).toEqual(tabs.map((tab) => tab.sessionId));
      expect(views.map((tab) => tab.isActive)).toEqual([true, false, false, false, false]);
    },
  );

  it("uses each current association before launch context, without label or foreign-ID guesses", () => {
    const tabs: PiSessionTabInfo[] = [
      { sessionId: "resumed", cockpitSessionId: 1, label: "Resumed" },
      { sessionId: "same-task", cockpitSessionId: 2, label: "Same task" },
      { sessionId: "other-task", cockpitSessionId: 3, label: "Other task" },
      { sessionId: "foreign", cockpitSessionId: 4, label: "Foreign" },
      { sessionId: "unknown", cockpitSessionId: 5, label: "Unknown" },
      { sessionId: "chat", cockpitSessionId: 6, label: "T0001 looks like a task" },
      { sessionId: "guided-create-task-7", cockpitSessionId: 7, label: "Renamed" },
      { sessionId: "resumed-guided", cockpitSessionId: 8, label: "Create task · new" },
      { sessionId: "local", cockpitSessionId: null, label: "T0001" },
    ];
    const views = buildPiSessionTabViews(
      tabs,
      "chat",
      {},
      {
        byTaskPath: new Map([
          ["/ws/T0001", 25],
          ["/ws/T0002", 75],
        ]),
        creationSessionIds: new Set(["guided-create-task-7", "resumed-guided"]),
        sessionsById: { 1: { taskPath: "/ws/T0002" }, 5: { taskPath: "/ws/deleted" } },
        contextByCockpitId: {
          1: { taskPath: "/ws/T0001" },
          2: { taskPath: "/ws/T0002" },
          3: { taskPath: "/ws/T0001" },
          4: { taskPath: "/other/T0001" },
          5: { taskPath: "/ws/T0001" },
          7: { taskPath: "/ws/T0001" },
          8: { taskPath: "/ws/T0001" },
        },
      },
    );
    expect(views.map((tab) => tab.taskProgressPercent)).toEqual([
      75,
      75,
      25,
      null,
      null,
      null,
      null,
      null,
      null,
    ]);
    expect(
      buildPiSessionTabViews(tabs, null, {}).every((tab) => tab.taskProgressPercent === null),
    ).toBe(true);
  });

  it("plans active and inactive close selection without mutating inputs", () => {
    const displayed = mergePiSessionTabs(registeredTabs, localTabs);
    expect(
      planPiSessionClose("pi-session-manual", localTabs, displayed, "pi-session-manual"),
    ).toEqual({
      closingTab: displayed[2],
      remainingLocalTabs: [localTabs[0]],
      wasActive: true,
      nextActiveTab: displayed[1],
    });
    expect(
      planPiSessionClose("kanban-task-workflow-1", localTabs, displayed, "pi-session-manual"),
    ).toEqual({
      closingTab: displayed[0],
      remainingLocalTabs: [localTabs[1]],
      wasActive: false,
      nextActiveTab: null,
    });
    expect(localTabs).toHaveLength(2);
    expect(displayed).toHaveLength(3);
  });
});
