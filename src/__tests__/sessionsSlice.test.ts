import { describe, it, expect } from "vitest";
import {
  sessionsSlice,
  sessionCreated,
  sessionEnded,
  taskRemembered,
  cockpitDiffSelected,
  liveDiffToggled,
  reviewCommentAdded,
  reviewCommentUpdated,
  reviewCommentDeleted,
  turnCommentsCleared,
  overallCommentSet,
} from "../store/slices/sessionsSlice";
import type { SessionsState } from "../store/slices/sessionsSlice";

// ---------------------------------------------------------------------------

const emptyState: SessionsState = { byId: {} };

function reduce(
  state: SessionsState,
  ...actions: ReturnType<(typeof sessionsSlice.actions)[keyof typeof sessionsSlice.actions]>[]
): SessionsState {
  return actions.reduce((s, a) => sessionsSlice.reducer(s, a) as SessionsState, state);
}

// Helper to seed a session with comments + diff selection + task path
function seedFullSession(state: SessionsState, sid: number = 1): SessionsState {
  let s = reduce(state, sessionCreated(sid));
  s = reduce(s, taskRemembered({ sessionId: sid, taskPath: "/ws/epics/E0001/T001" }));
  s = reduce(
    s,
    cockpitDiffSelected({ sessionId: sid, selection: { turnId: "t1", path: "/a.ts" } }),
  );
  s = reduce(
    s,
    reviewCommentAdded({
      sessionId: sid,
      turnId: "t1",
      filePath: "/a.ts",
      lineStart: 5,
      lineEnd: 5,
      body: "looks good",
    }),
  );
  s = reduce(s, overallCommentSet({ sessionId: sid, turnId: "t1", body: "LGTM" }));
  s = reduce(s, liveDiffToggled(sid));
  return s;
}

// ---------------------------------------------------------------------------

describe("sessionsSlice — session lifecycle", () => {
  it("sessionCreated creates empty session", () => {
    const s = reduce(emptyState, sessionCreated(1));
    expect(s.byId[1]).toBeDefined();
    expect(s.byId[1].taskPath).toBeNull();
    expect(s.byId[1].reviewComments).toEqual([]);
    expect(s.byId[1].liveDiffEnabled).toBe(true);
  });

  it("sessionCreated is idempotent", () => {
    let s = reduce(emptyState, sessionCreated(1));
    s = reduce(s, taskRemembered({ sessionId: 1, taskPath: "/t" }));
    s = reduce(s, sessionCreated(1)); // second create should not wipe
    expect(s.byId[1].taskPath).toBe("/t");
  });

  it("sessionEnded removes all session state", () => {
    let s = reduce(emptyState, sessionCreated(1));
    s = reduce(s, taskRemembered({ sessionId: 1, taskPath: "/t" }));
    s = reduce(s, sessionEnded(1));
    expect(s.byId[1]).toBeUndefined();
  });
});

describe("sessionsSlice — task remembered", () => {
  it("sets task path", () => {
    const s = reduce(emptyState, taskRemembered({ sessionId: 1, taskPath: "/epics/E0001/T001" }));
    expect(s.byId[1].taskPath).toBe("/epics/E0001/T001");
  });

  it("clears task path", () => {
    let s = reduce(emptyState, taskRemembered({ sessionId: 1, taskPath: "/t" }));
    s = reduce(s, taskRemembered({ sessionId: 1, taskPath: null }));
    expect(s.byId[1].taskPath).toBeNull();
  });
});

describe("sessionsSlice — cockpit diff selection", () => {
  it("sets cockpit diff selection", () => {
    const sel = { turnId: "t1", path: "/a.ts" };
    const s = reduce(emptyState, cockpitDiffSelected({ sessionId: 1, selection: sel }));
    expect(s.byId[1].cockpitDiffSelection).toEqual(sel);
  });

  it("clears cockpit diff selection", () => {
    const sel = { turnId: "t1", path: "/a.ts" };
    let s = reduce(emptyState, cockpitDiffSelected({ sessionId: 1, selection: sel }));
    s = reduce(s, cockpitDiffSelected({ sessionId: 1, selection: null }));
    expect(s.byId[1].cockpitDiffSelection).toBeNull();
  });
});

describe("sessionsSlice — live diff toggle", () => {
  it("defaults to true", () => {
    const s = reduce(emptyState, sessionCreated(1));
    expect(s.byId[1].liveDiffEnabled).toBe(true);
  });

  it("toggles to false then back to true", () => {
    let s = reduce(emptyState, sessionCreated(1));
    s = reduce(s, liveDiffToggled(1));
    expect(s.byId[1].liveDiffEnabled).toBe(false);
    s = reduce(s, liveDiffToggled(1));
    expect(s.byId[1].liveDiffEnabled).toBe(true);
  });
});

describe("sessionsSlice — review comments", () => {
  const params = {
    sessionId: 1,
    turnId: "t1",
    filePath: "/a.ts",
    lineStart: 5,
    lineEnd: 5,
    body: "fix",
  };

  it("adds a comment", () => {
    const s = reduce(emptyState, reviewCommentAdded(params));
    expect(s.byId[1].reviewComments).toHaveLength(1);
    expect(s.byId[1].reviewComments[0].body).toBe("fix");
  });

  it("updates a comment", () => {
    let s = reduce(emptyState, reviewCommentAdded(params));
    const id = s.byId[1].reviewComments[0].id;
    s = reduce(s, reviewCommentUpdated({ sessionId: 1, id, body: "better" }));
    expect(s.byId[1].reviewComments[0].body).toBe("better");
  });

  it("deletes a comment", () => {
    let s = reduce(emptyState, reviewCommentAdded(params));
    const id = s.byId[1].reviewComments[0].id;
    s = reduce(s, reviewCommentDeleted({ sessionId: 1, id }));
    expect(s.byId[1].reviewComments).toHaveLength(0);
  });

  it("clears comments for a turn", () => {
    let s = reduce(emptyState, reviewCommentAdded({ ...params, turnId: "t1" }));
    s = reduce(s, reviewCommentAdded({ ...params, turnId: "t2" }));
    s = reduce(s, turnCommentsCleared({ sessionId: 1, turnId: "t1" }));
    expect(s.byId[1].reviewComments).toHaveLength(1);
    expect(s.byId[1].reviewComments[0].turnId).toBe("t2");
  });

  it("clears overall comment for turn with turnCommentsCleared", () => {
    let s = reduce(emptyState, overallCommentSet({ sessionId: 1, turnId: "t1", body: "LGTM" }));
    s = reduce(s, turnCommentsCleared({ sessionId: 1, turnId: "t1" }));
    expect(s.byId[1].overallByTurn["t1"]).toBeUndefined();
  });
});

describe("sessionsSlice — overall comment", () => {
  it("sets overall comment for a turn", () => {
    const s = reduce(emptyState, overallCommentSet({ sessionId: 1, turnId: "t1", body: "LGTM" }));
    expect(s.byId[1].overallByTurn["t1"]).toBe("LGTM");
  });

  it("clears overall comment when body is empty", () => {
    let s = reduce(emptyState, overallCommentSet({ sessionId: 1, turnId: "t1", body: "LGTM" }));
    s = reduce(s, overallCommentSet({ sessionId: 1, turnId: "t1", body: "" }));
    expect(s.byId[1].overallByTurn["t1"]).toBeUndefined();
  });
});

describe("sessionsSlice — cross-slice cleanup regression (audit §7.3)", () => {
  it("sessionEnded clears ALL per-session state: task path, diff selection, comments, overall, liveDiff", () => {
    let s = seedFullSession(emptyState, 1);
    // Verify everything is set
    expect(s.byId[1].taskPath).toBe("/ws/epics/E0001/T001");
    expect(s.byId[1].cockpitDiffSelection).toBeDefined();
    expect(s.byId[1].reviewComments).toHaveLength(1);
    expect(s.byId[1].overallByTurn["t1"]).toBe("LGTM");
    expect(s.byId[1].liveDiffEnabled).toBe(false);

    // End session — should delete ALL in one dispatch
    s = reduce(s, sessionEnded(1));
    expect(s.byId[1]).toBeUndefined();
    // No leaked state — the entire entry is gone
    expect(Object.keys(s.byId)).toHaveLength(0);
  });

  it("sessionEnded for one session does NOT affect another session", () => {
    let s = seedFullSession(emptyState, 1);
    s = seedFullSession(s, 2);
    s = reduce(s, sessionEnded(1));

    expect(s.byId[1]).toBeUndefined();
    // Session 2 untouched
    expect(s.byId[2].taskPath).toBe("/ws/epics/E0001/T001");
    expect(s.byId[2].reviewComments).toHaveLength(1);
    expect(s.byId[2].overallByTurn["t1"]).toBe("LGTM");
  });
});

describe("sessionsSlice — harnessSlice reacts to sessions/sessionEnded", () => {
  it("sessions/sessionEnded action is exported for cross-slice use", () => {
    // Verify the action creator exists and produces the right type
    const action = sessionEnded(42);
    expect(action.type).toBe("sessions/sessionEnded");
    expect(action.payload).toBe(42);
  });
});
