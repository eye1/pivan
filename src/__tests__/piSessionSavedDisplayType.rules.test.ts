import { describe, expect, it } from "vitest";
import {
  attachPiSessionEpic,
  reconcilePiSessionPlacement,
  type PiSessionIdentityFacts,
  type PiSessionPlacementState,
  type PiSessionTabInfo,
} from "../features/session-launch/domain/shellModel";
import type { PiSessionDisplayType } from "../shared/piSessionIdentity";
import {
  planSessionRestore,
  reconcileRememberedSessions,
} from "../features/session-launch/domain/sessionRestore";

const empty: PiSessionPlacementState = { rows: [], pending: false };
const facts: PiSessionIdentityFacts = {
  workspaceRoot: "/ws",
  rpcSessionPaths: { resumed: "/saved" },
  tasks: new Map([["/task", { epicId: "E0005", taskId: "T0321" }]]),
  epicIds: new Set(["E0005", "E0007"]),
  sessionsById: {},
  contextByCockpitId: {},
};
const resumed = (displayType?: PiSessionDisplayType): PiSessionTabInfo => ({
  sessionId: "resumed",
  cockpitSessionId: 7,
  label: "KPI assistant planner",
  resumeSessionPath: "/saved",
  savedGrouping: { workspaceRoot: "/ws", path: "/saved", epicId: "E0007", displayType },
});
const place = (tab = resumed("epic"), changes: Partial<PiSessionIdentityFacts> = {}) =>
  reconcilePiSessionPlacement(empty, [tab], { ...facts, ...changes }, false).rows[0].identity;

describe("saved display types", () => {
  it("restores a reviewer as a task-linked conversation, never as a worker", () => {
    const { entries } = reconcileRememberedSessions({
      facts: [
        {
          sessionId: "reviewer",
          label: "Review",
          path: "/h/review.jsonl",
          role: "reviewer",
          status: "running",
          ended: false,
          taskPath: "/task",
          runId: null,
        },
      ],
      stored: [],
      observed: new Set(),
    });
    expect(entries[0]).not.toHaveProperty("runId");
    expect(planSessionRestore({ enabled: true, entries, openPaths: new Set() })[0].action).toBe(
      "resume",
    );
  });
  it.each(["epic", "creator", "task", "reviewer", "friction", "other"] as const)(
    "recovers %s without creating launch intent",
    (role) => {
      const tab = resumed(role);
      expect(place(tab)).toEqual({ epicId: "E0007", role, taskNumber: null });
      expect(tab.launchIdentity).toBeUndefined();
    },
  );
  it("keeps v1 type unknown and rejects foreign, replaced and removed facts", () => {
    expect(place(resumed()).role).toBe("other");
    expect(place(resumed("epic"), { workspaceRoot: "/foreign" }).role).toBe("other");
    expect(place(resumed("epic"), { rpcSessionPaths: { resumed: "/replacement" } }).role).toBe(
      "other",
    );
    expect(place(resumed("epic"), { epicIds: new Set(["E0005"]) }).role).toBe("other");
    expect(place(resumed("admin" as PiSessionDisplayType)).role).toBe("other");
    expect(place({ ...resumed("epic"), resumeSessionPath: "/different" }).role).toBe("other");
  });
  it("retains current assignment precedence, explicit clearing and fresh launch intent", () => {
    expect(place(resumed("creator"), { sessionsById: { 7: { taskPath: "/task" } } })).toEqual({
      epicId: "E0005",
      role: "creator",
      taskNumber: 321,
    });
    expect(place(resumed("other"), { sessionsById: { 7: { taskPath: "/task" } } }).role).toBe(
      "other",
    );
    expect(place({ ...resumed("epic"), launchIdentity: { role: "other" } }).role).toBe("other");
    const cleared = resumed("epic");
    cleared.savedGrouping!.epicId = null;
    expect(place(cleared).epicId).toBeNull();
  });
  it("uses existing role ranks and delays late type while the list is held", () => {
    const tabs = (["other", "task", "creator", "epic"] as const).map((role, index) => ({
      ...resumed(role),
      sessionId: `role-${role}`,
      cockpitSessionId: index + 1,
    }));
    const ranked = reconcilePiSessionPlacement(empty, tabs, facts, false);
    expect(ranked.rows.map((row) => row.identity.role)).toEqual([
      "epic",
      "creator",
      "task",
      "other",
    ]);
    const initial = [resumed(), { ...resumed("task"), sessionId: "peer", cockpitSessionId: 8 }];
    const base = reconcilePiSessionPlacement(empty, initial, facts, false);
    const changed = [resumed("epic"), initial[1]];
    const held = reconcilePiSessionPlacement(base, changed, facts, true);
    expect(held.rows.map((row) => row.sessionId)).toEqual(["peer", "resumed"]);
    const removed = reconcilePiSessionPlacement(held, changed.slice(0, 1), facts, true);
    expect(removed.rows[0].identity.role).toBe("other");
    const released = reconcilePiSessionPlacement(removed, changed.slice(0, 1), facts, false);
    expect(released.rows[0].identity.role).toBe("epic");
    const switched = reconcilePiSessionPlacement(
      released,
      changed.slice(0, 1),
      {
        ...facts,
        rpcSessionPaths: { resumed: "/different" },
      },
      false,
    );
    expect(switched.rows[0].identity.role).toBe("other");
  });
  it("moves a launched or resumed epic assistant under the epic it attaches", () => {
    const launched: PiSessionTabInfo = {
      sessionId: "launched",
      cockpitSessionId: 8,
      label: "Epic assistant",
      launchIdentity: { role: "epic" },
    };
    const reopened = resumed("epic");
    reopened.savedGrouping!.epicId = null;
    const tabs = attachPiSessionEpic(
      attachPiSessionEpic([launched, reopened], "launched", "E0005"),
      "resumed",
      "E0007",
    );
    expect(
      reconcilePiSessionPlacement(empty, tabs, facts, false).rows.map((row) => row.identity),
    ).toEqual([
      { epicId: "E0005", role: "epic", taskNumber: null },
      { epicId: "E0007", role: "epic", taskNumber: null },
    ]);
    expect(tabs[1].launchIdentity).toBeUndefined();
  });
});
