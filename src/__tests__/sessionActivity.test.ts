import { describe, expect, it } from "vitest";
import { applySessionActivityEvent, reduceSessionActivity } from "../harness/activity";
import type { SessionActivity } from "../types";

const SESSION_ID = 7;
const TS1 = 1_000;
const TS2 = 2_000;
const TS3 = 3_000;

function emptyActivity(): SessionActivity {
  return { editingNowPath: null, currentTurnId: null, turns: [] };
}

describe("sessionActivity reducer", () => {
  it("groups multiple edits to the same file into one per-turn entry and separates turns", () => {
    let state = emptyActivity();
    state = reduceSessionActivity(state, SESSION_ID, {
      type: "agent-busy",
      now: TS1,
      note: "fix login",
    })!;
    state = reduceSessionActivity(state, SESSION_ID, {
      type: "file-edited",
      filePaths: ["/src/App.tsx"],
      now: TS1 + 1,
      diffPayload: { before: "a", after: "b" },
    })!;
    state = reduceSessionActivity(state, SESSION_ID, {
      type: "file-edited",
      filePaths: ["/src/App.tsx"],
      now: TS1 + 2,
      diffPayload: { before: "b", after: "c" },
    })!;
    state = reduceSessionActivity(state, SESSION_ID, { type: "agent-idle", now: TS1 + 3 })!;

    state = reduceSessionActivity(state, SESSION_ID, {
      type: "agent-busy",
      now: TS2,
      note: "add tests",
    })!;
    state = reduceSessionActivity(state, SESSION_ID, {
      type: "file-edited",
      filePaths: ["/src/App.tsx"],
      now: TS2 + 1,
      diffPayload: { before: "c", after: "d" },
    })!;
    state = reduceSessionActivity(state, SESSION_ID, { type: "agent-idle", now: TS2 + 2 })!;

    expect(state.turns).toHaveLength(2);
    expect(Object.keys(state.turns[0]!.files)).toEqual(["/src/App.tsx"]);
    expect(state.turns[0]!.files["/src/App.tsx"]!.edits).toHaveLength(1);
    expect(state.turns[1]!.files["/src/App.tsx"]!.edits).toHaveLength(2);
  });

  it("synthesizes a fallback turn for orphan file-edited events", () => {
    const state = reduceSessionActivity(emptyActivity(), SESSION_ID, {
      type: "file-edited",
      filePaths: ["/src/orphan.ts"],
      now: TS1,
      diffPayload: { before: "", after: "x" },
    })!;

    expect(state.turns).toHaveLength(1);
    expect(state.currentTurnId).toBe(state.turns[0]!.turnId);
    expect(state.turns[0]!.files["/src/orphan.ts"]).toBeDefined();
  });

  it("resets session activity on task-activated", () => {
    const withState = reduceSessionActivity(emptyActivity(), SESSION_ID, {
      type: "agent-busy",
      now: TS1,
      note: "work",
    })!;
    const reset = reduceSessionActivity(withState, SESSION_ID, { type: "task-activated" })!;
    expect(reset).toEqual(emptyActivity());
  });

  it("agent-awaiting-input is status-only — doesn't change activity", () => {
    const busy = reduceSessionActivity(emptyActivity(), SESSION_ID, {
      type: "agent-busy",
      now: TS1,
      note: "work",
    })!;
    const awaiting = reduceSessionActivity(busy, SESSION_ID, { type: "agent-awaiting-input" })!;
    // Activity unchanged — same turn, same files, same editing path.
    expect(awaiting.turns).toEqual(busy.turns);
    expect(awaiting.currentTurnId).toBe(busy.currentTurnId);
    expect(awaiting.editingNowPath).toBe(busy.editingNowPath);
  });

  it("agent-awaiting-input ensures an empty entry exists via applySessionActivityEvent", () => {
    const result = applySessionActivityEvent({}, SESSION_ID, { type: "agent-awaiting-input" });
    expect(result[SESSION_ID]).toEqual(emptyActivity());
  });

  it("removes session entry on session-ended", () => {
    const result = applySessionActivityEvent(
      {
        [SESSION_ID]: { editingNowPath: "/src/App.tsx", currentTurnId: "turn-1", turns: [] },
      },
      SESSION_ID,
      { type: "session-ended" },
    );
    expect(result[SESSION_ID]).toBeUndefined();
  });

  it("tracks file across turns without merging them", () => {
    let state = emptyActivity();
    state = reduceSessionActivity(state, SESSION_ID, { type: "agent-busy", now: TS1, note: null })!;
    state = reduceSessionActivity(state, SESSION_ID, {
      type: "file-edited",
      filePaths: ["/src/shared.ts", "/src/other.ts"],
      now: TS1 + 1,
    })!;
    state = reduceSessionActivity(state, SESSION_ID, { type: "agent-idle", now: TS1 + 2 })!;
    state = reduceSessionActivity(state, SESSION_ID, { type: "agent-busy", now: TS3, note: null })!;
    state = reduceSessionActivity(state, SESSION_ID, {
      type: "file-edited",
      filePaths: ["/src/shared.ts"],
      now: TS3 + 1,
      diffPayload: { before: "1", after: "2" },
    })!;

    expect(state.turns).toHaveLength(2);
    expect(state.turns[0]!.files["/src/shared.ts"]).toBeDefined();
    expect(state.turns[1]!.files["/src/shared.ts"]).toBeDefined();
    expect(state.turns[1]!.files["/src/other.ts"]).toBeDefined();
  });
});
