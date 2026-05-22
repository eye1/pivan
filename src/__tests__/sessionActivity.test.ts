import { describe, expect, it } from "vitest";
import { applySessionActivityEvent } from "../harness/activity";
import type { SessionActivity } from "../types";

type SessionActivityBySession = Record<number, SessionActivity>;

const SESSION_ID = 7;
const TS1 = 1_000;
const TS2 = 2_000;

function emptyMap(): SessionActivityBySession {
  return {};
}

function getActivity(map: SessionActivityBySession, sid: number): SessionActivity {
  return map[sid] ?? { editingNowPath: null, currentTurnId: null, turns: [] };
}

// ═══════════════════════════════════════════════════════════════════
// applySessionActivityEvent — exercises reduceSessionActivity internally
// ═══════════════════════════════════════════════════════════════════

describe("applySessionActivityEvent", () => {
  it("groups multiple edits to the same file into one per-turn entry", () => {
    let map = emptyMap();
    map = applySessionActivityEvent(map, SESSION_ID, {
      type: "agent-busy",
      now: TS1,
      note: "fix login",
    });
    map = applySessionActivityEvent(map, SESSION_ID, {
      type: "file-edited",
      filePaths: ["/src/App.tsx"],
      now: TS1 + 1,
    });
    map = applySessionActivityEvent(map, SESSION_ID, {
      type: "file-edited",
      filePaths: ["/src/App.tsx"],
      now: TS1 + 2,
    });
    map = applySessionActivityEvent(map, SESSION_ID, { type: "agent-idle", now: TS1 + 3 });

    const activity = getActivity(map, SESSION_ID);
    expect(activity.turns).toHaveLength(1);
    expect(activity.turns[0]!.status).toBe("complete");
  });

  it("separates edits into different turns across agent-busy boundaries", () => {
    let map = emptyMap();
    map = applySessionActivityEvent(map, SESSION_ID, {
      type: "agent-busy",
      now: TS1,
      note: "first",
    });
    map = applySessionActivityEvent(map, SESSION_ID, { type: "agent-idle", now: TS1 + 1 });
    map = applySessionActivityEvent(map, SESSION_ID, {
      type: "agent-busy",
      now: TS2,
      note: "second",
    });
    map = applySessionActivityEvent(map, SESSION_ID, { type: "agent-idle", now: TS2 + 1 });

    const activity = getActivity(map, SESSION_ID);
    expect(activity.turns).toHaveLength(2);
  });

  it("tracks editingNowPath during file-editing and clears it on file-edited", () => {
    let map = emptyMap();
    map = applySessionActivityEvent(map, SESSION_ID, { type: "agent-busy", now: TS1, note: null });

    // file-editing sets the current path
    map = applySessionActivityEvent(map, SESSION_ID, { type: "file-editing", path: "/src/lib.ts" });
    expect(getActivity(map, SESSION_ID).editingNowPath).toBe("/src/lib.ts");

    // file-edited clears it
    map = applySessionActivityEvent(map, SESSION_ID, {
      type: "file-edited",
      filePaths: ["/src/lib.ts"],
      now: TS1 + 2,
    });
    expect(getActivity(map, SESSION_ID).editingNowPath).toBeNull();
  });

  it("agent-idle ends the current turn", () => {
    let map = emptyMap();
    map = applySessionActivityEvent(map, SESSION_ID, {
      type: "agent-busy",
      now: TS1,
      note: "test",
    });
    map = applySessionActivityEvent(map, SESSION_ID, { type: "agent-idle", now: TS1 + 10 });

    const activity = getActivity(map, SESSION_ID);
    expect(activity.currentTurnId).toBeNull();
    expect(activity.turns[0]!.status).toBe("complete");
    expect(activity.turns[0]!.endedTs).toBe(TS1 + 10);
  });

  it("task-activated resets to empty activity", () => {
    let map = emptyMap();
    map = applySessionActivityEvent(map, SESSION_ID, {
      type: "agent-busy",
      now: TS1,
      note: "work",
    });
    map = applySessionActivityEvent(map, SESSION_ID, { type: "task-activated" });

    const activity = getActivity(map, SESSION_ID);
    expect(activity.turns).toHaveLength(0);
  });

  it("session-ended removes the session from the map", () => {
    let map = emptyMap();
    map = applySessionActivityEvent(map, SESSION_ID, {
      type: "agent-busy",
      now: TS1,
      note: "work",
    });
    map = applySessionActivityEvent(map, SESSION_ID, { type: "session-ended" });

    expect(map[SESSION_ID]).toBeUndefined();
  });

  it("agent-awaiting-input preserves current activity", () => {
    let map = emptyMap();
    map = applySessionActivityEvent(map, SESSION_ID, {
      type: "agent-busy",
      now: TS1,
      note: "waiting",
    });
    map = applySessionActivityEvent(map, SESSION_ID, { type: "agent-awaiting-input" });

    const activity = getActivity(map, SESSION_ID);
    expect(activity.currentTurnId).not.toBeNull();
    expect(activity.turns).toHaveLength(1);
  });

  it("handles multiple sessions independently", () => {
    let map = emptyMap();
    map = applySessionActivityEvent(map, 1, { type: "agent-busy", now: TS1, note: "s1" });
    map = applySessionActivityEvent(map, 2, { type: "agent-busy", now: TS1, note: "s2" });

    expect(getActivity(map, 1).turns).toHaveLength(1);
    expect(getActivity(map, 2).turns).toHaveLength(1);
    expect(getActivity(map, 1).turns[0]!.promptPreview).toBe("s1");
    expect(getActivity(map, 2).turns[0]!.promptPreview).toBe("s2");
  });

  it("preserves existing session data when another session is updated", () => {
    let map = emptyMap();
    map = applySessionActivityEvent(map, 1, { type: "agent-busy", now: TS1, note: "s1" });
    map = applySessionActivityEvent(map, 1, { type: "agent-idle", now: TS1 + 1 });
    map = applySessionActivityEvent(map, 2, { type: "agent-busy", now: TS2, note: "s2" });

    expect(getActivity(map, 1).turns).toHaveLength(1);
    expect(getActivity(map, 1).turns[0]!.status).toBe("complete");
    expect(getActivity(map, 2).turns).toHaveLength(1);
  });
});
