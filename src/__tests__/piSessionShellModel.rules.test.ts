import { describe, expect, it } from "vitest";
import {
  buildPiSessionTabViews,
  findLiveRegisteredPiTab,
  mergePiSessionTabs,
  reconcilePiSessionPlacement,
  type PiSessionIdentityFacts,
  type PiSessionPlacementState,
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
  it("keeps creator identity with a short slug name without guessing an epic", () => {
    const tab = {
      sessionId: "guided-create-task-2",
      cockpitSessionId: 12,
      label: "Create · e0007",
    };
    const plain = { ...tab, sessionId: "pi-session-manual" };
    const empty = { rows: [], pending: false };
    const facts = {
      epicIds: new Set(["E0007"]),
      tasks: new Map(),
      sessionsById: {},
      contextByCockpitId: {},
    };
    const { rows } = reconcilePiSessionPlacement(empty, [plain, tab], facts, false);
    expect(
      rows.map(({ sessionId, identity }) => [sessionId, identity.role, identity.epicId]),
    ).toEqual([
      [tab.sessionId, "creator", null],
      [plain.sessionId, "other", null],
    ]);
  });
  it("confines saved display grouping to exact history/workspace and retains current task precedence and holds", () => {
    const tab: PiSessionTabInfo = {
      sessionId: "rpc",
      cockpitSessionId: 7,
      label: "CI widget",
      savedGrouping: { path: "/saved", workspaceRoot: "/ws", epicId: "E0007" },
    };
    const facts: PiSessionIdentityFacts = {
      workspaceRoot: "/ws",
      rpcSessionPaths: { rpc: "/saved" },
      tasks: new Map([["/task", { epicId: "E0005", taskId: "T0001" }]]),
      epicIds: new Set(["E0005", "E0007"]),
      sessionsById: {},
      contextByCockpitId: {},
    };
    const empty: PiSessionPlacementState = {
      rows: [],
      pending: false,
    };
    const place = (changes: Partial<PiSessionIdentityFacts> = {}) =>
      reconcilePiSessionPlacement(empty, [tab], { ...facts, ...changes }, false).rows[0].identity
        .epicId;
    expect(place()).toBe("E0007");
    expect(place({ workspaceRoot: "/foreign" })).toBeNull();
    expect(place({ rpcSessionPaths: { rpc: "/new" } })).toBeNull();
    expect(place({ epicIds: new Set(["E0005"]) })).toBeNull();
    expect(place({ sessionsById: { 7: { taskPath: "/task" } } })).toBe("E0005");
    expect(place({ sessionsById: { 7: { taskPath: "/invalid" } } })).toBeNull();
    const cleared = {
      ...tab,
      label: "Epic assistant E0007 seven",
      launchIdentity: { role: "epic" as const, epicId: "E0007" },
      savedGrouping: { ...tab.savedGrouping!, epicId: null },
    };
    expect(
      reconcilePiSessionPlacement(empty, [cleared], facts, false).rows[0].identity.epicId,
    ).toBeNull();
    const held = reconcilePiSessionPlacement(empty, [tab], facts, true);
    expect(held.rows[0].identity.epicId).toBe("E0007");
    const released = reconcilePiSessionPlacement(held, [tab], facts, false);
    const heldAgain = reconcilePiSessionPlacement(
      released,
      [tab],
      { ...facts, sessionsById: { 7: { taskPath: "/task" } } },
      true,
    );
    expect(heldAgain.rows[0].identity.epicId).toBe("E0007");
  });
  it("uses current identity only for arrivals during the hold, without moving any rows", () => {
    const tabs: PiSessionTabInfo[] = [
      { sessionId: "existing", cockpitSessionId: 1, label: "Existing plain session" },
      {
        sessionId: "duty",
        cockpitSessionId: 2,
        label: "Duty",
        launchIdentity: { role: "duty", epicId: "E0005" },
      },
      { sessionId: "late", cockpitSessionId: 3, label: "Late task" },
      { sessionId: "plain", cockpitSessionId: 4, label: "New plain session" },
    ];
    const facts: PiSessionIdentityFacts = {
      tasks: new Map([["/task", { epicId: "E0005", taskId: "T0007" }]]),
      epicIds: new Set(["E0005"]),
      sessionsById: {},
      contextByCockpitId: {},
    };
    const base = reconcilePiSessionPlacement(
      { rows: [], pending: false },
      tabs.slice(0, 1),
      facts,
      false,
    );
    const held = reconcilePiSessionPlacement(base, tabs, facts, true);
    const placement = ({ rows }: PiSessionPlacementState) =>
      rows.map(({ sessionId, identity }) => [
        sessionId,
        identity.epicId,
        identity.role,
        identity.taskNumber,
      ]);
    expect(placement(held)).toEqual([
      ["existing", null, "other", null],
      ["duty", "E0005", "duty", null],
      ["late", null, "other", null],
      ["plain", null, "other", null],
    ]);
    const assigned = {
      ...facts,
      sessionsById: { 1: { taskPath: "/task" }, 3: { taskPath: "/task" } },
    };
    const updated = reconcilePiSessionPlacement(held, tabs, assigned, true);
    expect(placement(updated)).toEqual([
      ["existing", null, "other", null],
      ["duty", "E0005", "duty", null],
      ["late", "E0005", "task", 7],
      ["plain", null, "other", null],
    ]);
    const released = reconcilePiSessionPlacement(updated, tabs, assigned, false);
    expect(placement(released)).toEqual([
      ["duty", "E0005", "duty", null],
      ["existing", "E0005", "task", 7],
      ["late", "E0005", "task", 7],
      ["plain", null, "other", null],
    ]);
  });
  it.each(["epic", "other"] as const)(
    "keeps the resumed epic and %s role on a confirmed copy only",
    (displayType) => {
      const tab: PiSessionTabInfo = {
        sessionId: "rpc",
        cockpitSessionId: 7,
        label: "Resumed conversation",
        resumeSessionPath: "/saved",
        savedGrouping: { path: "/saved", workspaceRoot: "/ws", epicId: "E0007", displayType },
      };
      const facts: PiSessionIdentityFacts = {
        workspaceRoot: "/ws",
        rpcSessionPaths: { rpc: "/copy" },
        forkGroupingSourcePaths: { rpc: "/saved" },
        epicIds: new Set(["E0007"]),
        tasks: new Map(),
        sessionsById: {},
        contextByCockpitId: {},
      };
      const place = (changes: Partial<PiSessionIdentityFacts> = {}, candidate = tab) =>
        reconcilePiSessionPlacement(
          { rows: [], pending: false },
          [candidate],
          { ...facts, ...changes },
          false,
        ).rows[0].identity;
      expect(place()).toMatchObject({ epicId: "E0007", role: displayType });
      expect(
        place({ rpcSessionPaths: { rpc: "/switched" }, forkGroupingSourcePaths: {} }),
      ).toMatchObject({ epicId: null, role: "other" });
      expect(place({ workspaceRoot: "/foreign" }).epicId).toBeNull();
      expect(place({ epicIds: new Set() }).epicId).toBeNull();
      expect(
        place({}, { ...tab, savedGrouping: { ...tab.savedGrouping!, epicId: null } }),
      ).toMatchObject({ epicId: null, role: displayType });
    },
  );
  it("carries selected identity across late catalog facts, holds, cosmetic names and disposal", () => {
    const facts: PiSessionIdentityFacts = {
      tasks: new Map([["/task", { epicId: "E0005", taskId: "T0001" }]]),
      epicIds: new Set(["E0005"]),
      sessionsById: {},
      contextByCockpitId: {},
    };
    const tabs: PiSessionTabInfo[] = ["E0007", "E0005", "E9999"].map((epicId, i) => ({
      sessionId: `resumed-${i}`,
      cockpitSessionId: i,
      label: "Pi pending",
      launchIdentity: { role: "epic", epicId },
    }));
    const initial: PiSessionPlacementState = {
      rows: [],
      pending: false,
    };
    const base = reconcilePiSessionPlacement(initial, tabs, facts, false);
    expect(base.rows.map((row) => row.identity.epicId)).toEqual(["E0005", null, null]);
    const known = { ...facts, epicIds: new Set(["E0005", "E0007"]) };
    const renamed = tabs.map((tab) => ({ ...tab, label: "Epic assistant E0005 cosmetic" }));
    const held = reconcilePiSessionPlacement(base, renamed, known, true);
    expect(held.rows.map((row) => row.identity.epicId)).toEqual(["E0005", null, null]);
    const released = reconcilePiSessionPlacement(held, renamed, known, false);
    expect(released.rows.map((row) => row.identity.epicId)).toEqual(["E0005", "E0007", null]);
    const assigned = reconcilePiSessionPlacement(
      released,
      renamed,
      {
        ...known,
        sessionsById: { 0: { taskPath: "/task" } },
      },
      false,
    );
    expect(assigned.rows.find((row) => row.sessionId === "resumed-0")?.identity.epicId).toBe(
      "E0005",
    );
    expect(reconcilePiSessionPlacement(released, [], known, false).rows).toEqual([]);
  });
  it("reconciles unique survivors, prunes removed identities and appends held arrivals once", () => {
    const tab = (sessionId: string): PiSessionTabInfo => ({
      sessionId,
      cockpitSessionId: null,
      label: sessionId,
    });
    const facts: PiSessionIdentityFacts = {
      tasks: new Map(),
      epicIds: new Set(),
      sessionsById: {},
      contextByCockpitId: {},
    };
    const initial: PiSessionPlacementState = {
      rows: [],
      pending: false,
    };
    const base = reconcilePiSessionPlacement(initial, [tab("c"), tab("a"), tab("b")], facts, false);
    expect(reconcilePiSessionPlacement(base, [tab("a"), tab("b"), tab("c")], facts, false)).toBe(
      base,
    );
    const next = reconcilePiSessionPlacement(
      base,
      [tab("a"), tab("c"), tab("d"), tab("d")],
      facts,
      true,
    );
    expect(next.rows.map((row) => row.sessionId)).toEqual(["c", "a", "d"]);
    expect(reconcilePiSessionPlacement(next, [], facts, false).rows).toEqual([]);
  });
  it("keeps identical compact names separate and never derives missing epic identity from them", () => {
    const facts: PiSessionIdentityFacts = {
      tasks: new Map(),
      epicIds: new Set(["E0002", "E0010"]),
      sessionsById: {},
      contextByCockpitId: {},
    };
    const tabs: PiSessionTabInfo[] = [
      {
        sessionId: "two",
        cockpitSessionId: null,
        label: "Epic assistant",
        launchIdentity: { role: "epic", epicId: "E0002" },
      },
      {
        sessionId: "ten",
        cockpitSessionId: null,
        label: "Epic assistant",
        launchIdentity: { role: "epic", epicId: "E0010" },
      },
      { sessionId: "unknown", cockpitSessionId: 1, label: "Epic assistant" },
      { sessionId: "named", cockpitSessionId: 2, label: "Epic assistant E0002 two" },
    ];
    const initial: PiSessionPlacementState = {
      rows: [],
      pending: false,
    };
    const pending = reconcilePiSessionPlacement(initial, tabs, facts, false);
    expect(pending.rows.map((row) => [row.sessionId, row.identity.epicId])).toEqual([
      ["two", "E0002"],
      ["ten", "E0010"],
      ["unknown", null],
      ["named", null],
    ]);
    const registered = mergePiSessionTabs(
      [{ sessionId: "two", cockpitSessionId: 3, label: "Epic assistant" }],
      tabs,
    );
    const settled = reconcilePiSessionPlacement(pending, registered, facts, false);
    expect(settled.rows.map((row) => [row.sessionId, row.identity.epicId])).toEqual(
      pending.rows.map((row) => [row.sessionId, row.identity.epicId]),
    );
  });

  it("orders numeric epic/role/task keys, keeping ties and missing identities stable", () => {
    const tabs: PiSessionTabInfo[] = [
      { sessionId: "other", cockpitSessionId: null, label: "T0001 E0001 arbitrary title" },
      { sessionId: "ten", cockpitSessionId: 10, label: "task" },
      { sessionId: "large", cockpitSessionId: 2, label: "A" },
      { sessionId: "small", cockpitSessionId: 3, label: "Z" },
      { sessionId: "tie", cockpitSessionId: 4, label: "B" },
      {
        sessionId: "epic",
        cockpitSessionId: null,
        label: "two",
        launchIdentity: { role: "epic", epicId: "E0002" },
      },
      {
        sessionId: "guided-create-task-1",
        cockpitSessionId: null,
        label: "Create task · general · E0002",
      },
    ];
    const facts: PiSessionIdentityFacts = {
      epicIds: new Set(["E0002", "E0010"]),
      tasks: new Map([
        ["/ten", { epicId: "E0010", taskId: "T0003" }],
        ["/large", { epicId: "E0002", taskId: "T1633" }],
        ["/small", { epicId: "E0002", taskId: "T0003" }],
      ]),
      sessionsById: {
        10: { taskPath: "/ten" },
        2: { taskPath: "/large" },
        3: { taskPath: "/small" },
        4: { taskPath: "/small" },
      },
      contextByCockpitId: {},
    };
    const initial: PiSessionPlacementState = {
      rows: [],
      pending: false,
    };
    const sorted = reconcilePiSessionPlacement(initial, tabs, facts, false);
    expect(sorted.rows.map((row) => row.sessionId)).toEqual([
      "epic",
      "guided-create-task-1",
      "small",
      "tie",
      "large",
      "ten",
      "other",
    ]);
    expect(
      reconcilePiSessionPlacement(
        sorted,
        tabs.map((tab) => ({ ...tab, label: "Epic assistant · E0010 · renamed" })),
        facts,
        false,
      ),
    ).toBe(sorted);
    const stale = reconcilePiSessionPlacement(
      sorted,
      tabs,
      {
        ...facts,
        sessionsById: { ...facts.sessionsById, 3: { taskPath: "/missing" } },
        contextByCockpitId: { 3: { taskPath: "/small", epicId: "E0002" } },
      },
      false,
    );
    expect(stale.rows.find((row) => row.sessionId === "small")?.identity.epicId).toBeNull();
  });

  it.each([true, false])(
    "prunes a closed row and only defers sorting if still held (%s)",
    (stillHeld) => {
      const tabs: PiSessionTabInfo[] = ["b", "a", "c"].map((sessionId) => ({
        sessionId,
        cockpitSessionId: null,
        label: sessionId,
      }));
      const facts: PiSessionIdentityFacts = {
        tasks: new Map(),
        epicIds: new Set(["E0002", "E0010"]),
        sessionsById: {},
        contextByCockpitId: {},
      };
      const initial: PiSessionPlacementState = {
        rows: [],
        pending: false,
      };
      const base = reconcilePiSessionPlacement(initial, tabs, facts, false);
      const changed: PiSessionTabInfo[] = tabs.map((tab) => ({
        ...tab,
        launchIdentity: { role: "epic", epicId: tab.sessionId === "a" ? "E0002" : "E0010" },
      }));
      const held = reconcilePiSessionPlacement(base, changed, facts, true);
      expect(held.rows.map((row) => row.sessionId)).toEqual(["b", "a", "c"]);
      expect(held.rows.map((row) => row.identity.epicId)).toEqual([null, null, null]);
      const removed = reconcilePiSessionPlacement(held, changed.slice(0, 2), facts, stillHeld);
      expect(removed.rows.map((row) => row.sessionId)).toEqual(stillHeld ? ["b", "a"] : ["a", "b"]);
      const released = reconcilePiSessionPlacement(removed, changed.slice(0, 2), facts, false);
      expect(released.rows.map((row) => row.sessionId)).toEqual(["a", "b"]);
      expect(released.rows.map((row) => row.identity.epicId)).toEqual(["E0002", "E0010"]);
    },
  );

  it("keeps known repair roles last, unnumbered role peers stable, and does not freeze future arrivals after a neutral removal", () => {
    const facts: PiSessionIdentityFacts = {
      tasks: new Map([["/task", { epicId: "E0002", taskId: "T0284" }]]),
      epicIds: new Set(["E0002"]),
      sessionsById: { 1: { taskPath: "/task" }, 2: { taskPath: "/task" } },
      contextByCockpitId: {},
    };
    const tabs: PiSessionTabInfo[] = [
      {
        sessionId: "repair",
        cockpitSessionId: 1,
        label: "repair",
        launchIdentity: { role: "other", epicId: "E0002" },
      },
      {
        sessionId: "unnumbered-a",
        cockpitSessionId: null,
        label: "z",
        launchIdentity: { role: "task", epicId: "E0002" },
      },
      {
        sessionId: "unnumbered-b",
        cockpitSessionId: null,
        label: "a",
        launchIdentity: { role: "task", epicId: "E0002" },
      },
      { sessionId: "task", cockpitSessionId: 2, label: "task" },
    ];
    const initial: PiSessionPlacementState = {
      rows: [],
      pending: false,
    };
    const sorted = reconcilePiSessionPlacement(initial, tabs, facts, false);
    expect(sorted.rows.map((row) => row.sessionId)).toEqual([
      "task",
      "unnumbered-a",
      "unnumbered-b",
      "repair",
    ]);
    const pruned = reconcilePiSessionPlacement(sorted, tabs.slice(1), facts, false);
    expect(pruned.pending).toBe(false);
    const arrival: PiSessionTabInfo = {
      sessionId: "epic",
      cockpitSessionId: null,
      label: "assistant",
      launchIdentity: { role: "epic", epicId: "E0002" },
    };
    expect(
      reconcilePiSessionPlacement(pruned, [...tabs.slice(1), arrival], facts, false).rows.map(
        (row) => row.sessionId,
      ),
    ).toEqual(["epic", "task", "unnumbered-a", "unnumbered-b"]);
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
    ).toBe(true);
    expect(shouldAutoFocusRegisteredPiSession("kanban-task-workflow-1", null)).toBe(false);
    expect(shouldAutoFocusRegisteredPiSession("pi-session-manual", { taskPath: "/task" })).toBe(
      false,
    );
  });

  it("derives live, status, and status-presentation facts", () => {
    expect(findLiveRegisteredPiTab(registeredTabs, 12)?.sessionId).toBe("guided-create-task-2");
    expect(findLiveRegisteredPiTab(registeredTabs, 99)).toBeNull();

    const displayed = mergePiSessionTabs(registeredTabs, localTabs);
    expect(buildPiSessionTabViews(displayed, { "pi-session-manual": "running" })).toEqual([
      expect.objectContaining({
        sessionId: "kanban-task-workflow-1",
        status: "disconnected",
      }),
      expect.objectContaining({
        sessionId: "guided-create-task-2",
        status: "disconnected",
      }),
      expect.objectContaining({
        sessionId: "pi-session-manual",
        status: "running",
      }),
    ]);
    expect(piSessionStatusClass("running")).toBe("pi-session-tab-status-busy");
    expect(piSessionStatusClass("connecting")).toBe("pi-session-tab-status-busy");
    expect(piSessionStatusClass("idle")).toBe("pi-session-tab-status-idle");
    expect(piSessionStatusClass("connected")).toBe("pi-session-tab-status-idle");
    expect(piSessionStatusClass("disconnected")).toBe("pi-session-tab-status-unknown");
  });

  it("carries the projected display roles alongside independent task progress", () => {
    const roles = ["epic", "creator", "task", "other"] as const;
    const tabs = roles.map((displayRole, index) => ({
      displayRole,
      sessionId: displayRole,
      cockpitSessionId: index,
      label: `Renamed ${index}`,
      groupId: "E0005",
    }));
    const views = buildPiSessionTabViews(
      tabs,
      { task: "running" },
      {
        byTaskPath: new Map([["/task", 43]]),
        creationSessionIds: new Set(["creator"]),
        sessionsById: { 1: { taskPath: "/task" }, 2: { taskPath: "/task" } },
        contextByCockpitId: {},
      },
    );
    expect(
      views.map(({ displayRole, taskProgressPercent }) => [displayRole, taskProgressPercent]),
    ).toEqual([
      ["epic", null],
      ["creator", null],
      ["task", 43],
      ["other", null],
    ]);
    expect(views[2]).toMatchObject({ status: "running" });
  });

  it.each([0, 37, 100, -10, 120, null, NaN, Infinity])(
    "projects canonical progress %s independently of runtime status and bounds finite values",
    (progress) => {
      const tabs = ["running", "idle", "blocked", "disconnected", "finished"].map(
        (status, index) => ({ sessionId: status, cockpitSessionId: index, label: status }),
      );
      const views = buildPiSessionTabViews(
        tabs,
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
    expect(buildPiSessionTabViews(tabs, {}).every((tab) => tab.taskProgressPercent === null)).toBe(
      true,
    );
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

  it("activates the row below a closed active row in displayed order, then the row above at the bottom", () => {
    const tab = (
      sessionId: string,
      groupId: string | null,
    ): PiSessionTabInfo & { groupId: string | null } => ({
      sessionId,
      cockpitSessionId: null,
      label: sessionId,
      groupId,
    });
    const rows = [
      tab("top", "E0001"),
      tab("middle", "E0001"),
      tab("bottom", "E0002"),
      tab("other", null),
    ];
    const plan = (sessionId: string, active: string | null, list = rows) =>
      planPiSessionClose(sessionId, list, list, active);

    expect(plan("middle", "middle").nextActiveTab?.sessionId).toBe("bottom");
    expect(plan("middle", "other").nextActiveTab).toBeNull();
    expect(plan("bottom", "bottom").nextActiveTab?.sessionId).toBe("other");
    expect(plan("other", "other").nextActiveTab?.sessionId).toBe("bottom");
    expect(plan("top", "top").nextActiveTab?.sessionId).toBe("middle");
    expect(plan("top", "other").nextActiveTab).toBeNull();
    expect(plan("top", "top", [rows[0]]).nextActiveTab).toBeNull();
    expect(plan("missing", "top").closingTab).toBeNull();
    expect(rows).toHaveLength(4);
  });
});

describe("follow-up worker rows", () => {
  const workspaceRoot = "/workspace";
  const epic = "E0007-epic";
  const taskFolder = `T0626-${"long-slug-".repeat(15)}end`;
  const task = `${workspaceRoot}/epics/${epic}/${taskFolder}`;
  const directory = "/pi/sessions/--workspace--";
  const worker = (stamp: string, attempt: number, folder = taskFolder) => {
    const stem = `kanban__workflow-${stamp}-T0626-deadbeef__attempt-${attempt}__${epic}__epic.md__${folder}`;
    return `${directory}/${stem.slice(0, 180)}.jsonl`;
  };
  const original = { id: "original", path: worker("20261225-090000", 1) };
  const followUp = { id: "fresh", path: worker("20261226-102801", 2) };
  const setAside = { ...followUp, historyOnly: true };
  const later = { id: "later", path: worker("20261227-114300", 3) };

  function marked(
    rows: {
      id: string;
      path: string;
      historyOnly?: boolean;
      role?: "task" | "creator" | "reviewer";
    }[],
    reopenedAt: string | null = "2026-12-26T10:28:01-08:00",
  ) {
    const tabs = rows.map(({ id, path, historyOnly, role }, index) => ({
      sessionId: id,
      cockpitSessionId: index + 1,
      label: "T0626",
      displayRole: role ?? ("task" as const),
      ...(historyOnly ? { resumeSessionPath: path } : {}),
    }));
    return buildPiSessionTabViews(
      tabs,
      {},
      {
        byTaskPath: new Map([[task, 50]]),
        firstReopenedAtByTaskPath: new Map(reopenedAt ? [[task, reopenedAt]] : []),
        workspaceRoot,
        rpcSessionPaths: Object.fromEntries(
          rows.map(({ id, path, historyOnly }) => [id, historyOnly ? null : path]),
        ),
        creationSessionIds: new Set(),
        sessionsById: {},
        contextByCockpitId: Object.fromEntries(
          rows.map(({ historyOnly }, index) => [
            index + 1,
            { taskPath: historyOnly ? null : task },
          ]),
        ),
      },
    )
      .filter((tab) => tab.followUpWorker)
      .map((tab) => tab.sessionId);
  }

  it("tags only the fresh worker, including when the original tab is closed", () => {
    expect(marked([original, followUp])).toEqual(["fresh"]);
    expect(marked([followUp])).toEqual(["fresh"]);
  });

  it("tags both follow-ups, including the detached history with a truncated name after restart", () => {
    expect(marked([original, setAside, later])).toEqual(["fresh", "later"]);
  });

  it("does not tag a restarted worker when the task was never reopened", () => {
    expect(marked([followUp], null)).toEqual([]);
  });

  it.each([
    [
      "pre-reopening worker resumed on attempt two",
      { id: "resumed", path: worker("20261226-102800", 2) },
    ],
    [
      "first attempt with a later wall-clock stamp",
      { ...original, path: worker("20261226-102900", 1) },
    ],
    ["planner", { ...followUp, role: "creator" } as const],
    ["reviewer", { ...followUp, role: "reviewer" } as const],
    ["review transcript", { ...followUp, path: followUp.path.replace("workflow-", "review-") }],
    [
      "different task transcript",
      { ...followUp, path: worker("20261226-102801", 2, "T0627-unrelated") },
    ],
    [
      "detached transcript from another workspace",
      { ...setAside, path: setAside.path.replace("--workspace--", "--other--") },
    ],
  ] as const)("does not tag a %s", (_, tab) => {
    expect(marked([tab])).toEqual([]);
  });
});
