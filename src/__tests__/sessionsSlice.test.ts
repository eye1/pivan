import { describe, it, expect } from "vitest";
import {
  sessionsSlice,
  taskRemembered,
  sessionCleared,
  sessionRemoved,
  cockpitDiffSelected,
  cockpitFollowLatestSet,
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

// Helper to seed a session with diff selection + task path
function seedFullSession(state: SessionsState, sid: number = 1): SessionsState {
  let s = reduce(state, taskRemembered({ sessionId: sid, taskPath: "/ws/epics/E0001/T0001" }));
  s = reduce(s, cockpitDiffSelected({ sessionId: sid, selection: { path: "/a.ts" } }));
  return s;
}

// ---------------------------------------------------------------------------

describe("sessionsSlice — task remembered", () => {
  it("lazily initializes defaults and preserves existing session facts", () => {
    const initialized = reduce(emptyState, taskRemembered({ sessionId: 1, taskPath: null }));
    expect(initialized.byId[1]).toEqual(reduce(emptyState, sessionCleared(1)).byId[1]);
    const selected = reduce(
      initialized,
      cockpitDiffSelected({ sessionId: 1, selection: { path: "/a.ts" }, source: "user" }),
    );
    const remembered = reduce(selected, taskRemembered({ sessionId: 1, taskPath: "/task" }));
    expect(remembered.byId[1]).toEqual({ ...selected.byId[1], taskPath: "/task" });
    expect(remembered.byId[1].cockpitFollowLatest).toBe(false);
    expect(remembered.byId[2]).toBeUndefined();
  });

  it("sets task path", () => {
    const s = reduce(emptyState, taskRemembered({ sessionId: 1, taskPath: "/epics/E0001/T0001" }));
    expect(s.byId[1].taskPath).toBe("/epics/E0001/T0001");
  });

  it("clears task path", () => {
    let s = reduce(emptyState, taskRemembered({ sessionId: 1, taskPath: "/t" }));
    s = reduce(s, taskRemembered({ sessionId: 1, taskPath: null }));
    expect(s.byId[1].taskPath).toBeNull();
  });
});

describe("sessionsSlice — session cleared", () => {
  it("resets task, cockpit content, and diff selection for one session", () => {
    let s = seedFullSession(emptyState, 1);
    s = reduce(
      s,
      sessionsSlice.actions.cockpitContentLoaded({
        sessionId: 1,
        checklistPath: "/ws/task/checklist.md",
        checklistContent: "# old",
        tracePath: "/ws/task/trace.md",
        traceContent: "# trace",
        frictionPath: "/ws/task/friction.md",
        frictionContent: "# friction",
        planPath: "/ws/task/plan.md",
        planContent: "# plan",
        techSpecPath: "/ws/task/tech-spec.md",
        techSpecContent: "# tech spec",
      }),
    );
    s = seedFullSession(s, 2);

    s = reduce(s, sessionCleared(1));

    expect(s.byId[1]).toEqual({
      taskPath: null,
      cockpitDiffSelection: null,
      cockpitFollowLatest: true,
      cockpitChecklistPath: null,
      cockpitChecklistContent: "",
      cockpitTracePath: null,
      cockpitTraceContent: null,
      cockpitFrictionPath: null,
      cockpitFrictionContent: null,
      cockpitPlanPath: null,
      cockpitPlanContent: null,
      cockpitTechSpecPath: null,
      cockpitTechSpecContent: null,
    });
    expect(s.byId[2].taskPath).toBe("/ws/epics/E0001/T0001");
  });
});

describe("sessionsSlice — cockpit content", () => {
  it("stores optional tech spec path and content", () => {
    const s = reduce(
      emptyState,
      sessionsSlice.actions.cockpitContentLoaded({
        sessionId: 1,
        checklistPath: "/ws/task/checklist.md",
        checklistContent: "# checklist",
        tracePath: "/ws/task/trace.md",
        traceContent: "# trace",
        frictionPath: "/ws/task/friction.md",
        frictionContent: null,
        planPath: "/ws/task/plan.md",
        planContent: "# plan",
        techSpecPath: "/ws/task/tech-spec.md",
        techSpecContent: "# tech spec",
      }),
    );

    expect(s.byId[1].cockpitTechSpecPath).toBe("/ws/task/tech-spec.md");
    expect(s.byId[1].cockpitTechSpecContent).toBe("# tech spec");
  });
});

describe("sessionsSlice — session removed", () => {
  it("deletes closed-session state without affecting other sessions", () => {
    let s = seedFullSession(emptyState, 1);
    s = seedFullSession(s, 2);

    s = reduce(s, sessionRemoved(1));

    expect(s.byId[1]).toBeUndefined();
    expect(s.byId[2].taskPath).toBe("/ws/epics/E0001/T0001");
  });
});

describe("sessionsSlice — cockpit diff selection", () => {
  it("sets cockpit diff selection", () => {
    const sel = { path: "/a.ts" };
    const s = reduce(emptyState, cockpitDiffSelected({ sessionId: 1, selection: sel }));
    expect(s.byId[1].cockpitDiffSelection).toEqual(sel);
  });

  it("clears cockpit diff selection", () => {
    const sel = { path: "/a.ts" };
    let s = reduce(emptyState, cockpitDiffSelected({ sessionId: 1, selection: sel }));
    s = reduce(s, cockpitDiffSelected({ sessionId: 1, selection: null }));
    expect(s.byId[1].cockpitDiffSelection).toBeNull();
  });

  it("disables follow-latest only for explicit user selections", () => {
    const sel = { path: "/a.ts" };
    let s = reduce(
      emptyState,
      cockpitDiffSelected({ sessionId: 1, selection: sel, source: "auto" }),
    );
    expect(s.byId[1].cockpitFollowLatest).toBe(true);

    s = reduce(s, cockpitDiffSelected({ sessionId: 1, selection: sel, source: "user" }));
    expect(s.byId[1].cockpitFollowLatest).toBe(false);
  });

  it("sets follow-latest explicitly", () => {
    let s = reduce(emptyState, cockpitFollowLatestSet({ sessionId: 1, enabled: false }));
    expect(s.byId[1].cockpitFollowLatest).toBe(false);
    s = reduce(s, cockpitFollowLatestSet({ sessionId: 1, enabled: true }));
    expect(s.byId[1].cockpitFollowLatest).toBe(true);
  });
});

describe("sessionsSlice — multi-session isolation", () => {
  it("updates for one session do NOT affect another session", () => {
    let s = seedFullSession(emptyState, 1);
    s = seedFullSession(s, 2);
    s = reduce(s, taskRemembered({ sessionId: 1, taskPath: null }));

    expect(s.byId[1].taskPath).toBeNull();
    expect(s.byId[2].taskPath).toBe("/ws/epics/E0001/T0001");
    expect(s.byId[2].cockpitDiffSelection).toEqual({ path: "/a.ts" });
  });
});
