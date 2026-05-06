import { describe, it, expect } from "vitest";
import {
  resolveHarnessEventRoute,
  applyFileEditingActivity,
  applyFileEditedActivity,
  type SessionActivity,
} from "../harnessEvents";
import type { HarnessGuiEvent } from "../types";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeEvent(overrides: Partial<HarnessGuiEvent> = {}): HarnessGuiEvent {
  return {
    version: 1,
    eventType: "files-updated",
    taskPath: null,
    filePaths: [],
    primaryPath: null,
    note: null,
    harnessSessionId: null,
    harnessSessionLabel: null,
    guiTerminalSessionId: null,
    ...overrides,
  };
}

const LIVE = 1;
const BG = 2;

// ---------------------------------------------------------------------------
// resolveHarnessEventRoute
// ---------------------------------------------------------------------------

describe("resolveHarnessEventRoute — followHarness gate", () => {
  it("returns skip when followHarness is false, regardless of event type", () => {
    for (const eventType of ["session-ended", "file-editing", "file-edited", "task-activated", "files-updated"]) {
      const event = makeEvent({ eventType, guiTerminalSessionId: String(LIVE) });
      expect(resolveHarnessEventRoute(event, LIVE, LIVE, false)).toBe("skip");
    }
  });
});

describe("resolveHarnessEventRoute — session-ended", () => {
  it("routes session-ended with valid sessionId", () => {
    const event = makeEvent({ eventType: "session-ended", guiTerminalSessionId: String(LIVE) });
    expect(resolveHarnessEventRoute(event, LIVE, LIVE, true)).toBe("session-ended");
  });

  it("routes session-ended for background session too", () => {
    const event = makeEvent({ eventType: "session-ended", guiTerminalSessionId: String(BG) });
    expect(resolveHarnessEventRoute(event, BG, LIVE, true)).toBe("session-ended");
  });

  it("skips session-ended with no sessionId (falls through live guard — no live session)", () => {
    const event = makeEvent({ eventType: "session-ended", guiTerminalSessionId: null });
    expect(resolveHarnessEventRoute(event, null, null, true)).toBe("skip");
  });
});

describe("resolveHarnessEventRoute — file-editing", () => {
  it("routes file-editing with valid sessionId", () => {
    const event = makeEvent({ eventType: "file-editing", guiTerminalSessionId: String(LIVE) });
    expect(resolveHarnessEventRoute(event, LIVE, LIVE, true)).toBe("file-editing");
  });

  it("routes file-editing for background session", () => {
    const event = makeEvent({ eventType: "file-editing", guiTerminalSessionId: String(BG) });
    expect(resolveHarnessEventRoute(event, BG, LIVE, true)).toBe("file-editing");
  });

  it("skips file-editing with no sessionId when no live terminal", () => {
    const event = makeEvent({ eventType: "file-editing", guiTerminalSessionId: null });
    expect(resolveHarnessEventRoute(event, null, null, true)).toBe("skip");
  });
});

describe("resolveHarnessEventRoute — file-edited", () => {
  it("routes file-edited with valid sessionId", () => {
    const event = makeEvent({ eventType: "file-edited", guiTerminalSessionId: String(LIVE) });
    expect(resolveHarnessEventRoute(event, LIVE, LIVE, true)).toBe("file-edited");
  });

  it("routes file-edited for background session", () => {
    const event = makeEvent({ eventType: "file-edited", guiTerminalSessionId: String(BG) });
    expect(resolveHarnessEventRoute(event, BG, LIVE, true)).toBe("file-edited");
  });
});

describe("resolveHarnessEventRoute — live-task-event guard", () => {
  // task-activated is special: it routes for any active session (not just live).
  // The handler auto-promotes the event session to live on receipt.
  it("routes task-activated from live session", () => {
    const event = makeEvent({ eventType: "task-activated", guiTerminalSessionId: String(LIVE) });
    expect(resolveHarnessEventRoute(event, LIVE, LIVE, true)).toBe("live-task-event");
  });

  it("routes task-activated from non-live session (auto-promotion)", () => {
    const event = makeEvent({ eventType: "task-activated", guiTerminalSessionId: String(BG) });
    expect(resolveHarnessEventRoute(event, BG, LIVE, true)).toBe("live-task-event");
  });

  it("routes task-activated when no live session is set yet", () => {
    const event = makeEvent({ eventType: "task-activated", guiTerminalSessionId: String(LIVE) });
    expect(resolveHarnessEventRoute(event, LIVE, null, true)).toBe("live-task-event");
  });

  it("skips task-activated without a valid session id", () => {
    const event = makeEvent({ eventType: "task-activated", guiTerminalSessionId: null });
    expect(resolveHarnessEventRoute(event, null, LIVE, true)).toBe("skip");
  });

  it("routes files-updated when session matches live", () => {
    const event = makeEvent({ eventType: "files-updated", guiTerminalSessionId: String(LIVE) });
    expect(resolveHarnessEventRoute(event, LIVE, LIVE, true)).toBe("live-task-event");
  });

  it("skips files-updated from background session", () => {
    const event = makeEvent({ eventType: "files-updated", guiTerminalSessionId: String(BG) });
    expect(resolveHarnessEventRoute(event, BG, LIVE, true)).toBe("skip");
  });
});

// ---------------------------------------------------------------------------
// resolveHarnessEventRoute — agent-status events (T027)
// Agent-status events bypass this router (handled before calling it in
// handleHarnessEvent), so they must not accidentally match session-ended /
// file-editing / file-edited. They should reach live-task-event or skip.
// ---------------------------------------------------------------------------

describe("resolveHarnessEventRoute — agent-status events not misrouted", () => {
  const AGENT_STATUS_TYPES = ["agent-busy", "agent-idle", "agent-retrying", "agent-awaiting-input"] as const;

  it("agent-status events do not route as session-ended", () => {
    for (const eventType of AGENT_STATUS_TYPES) {
      const event = makeEvent({ eventType, guiTerminalSessionId: String(LIVE) });
      expect(resolveHarnessEventRoute(event, LIVE, LIVE, true)).not.toBe("session-ended");
    }
  });

  it("agent-status events from live session route as live-task-event", () => {
    for (const eventType of AGENT_STATUS_TYPES) {
      const event = makeEvent({ eventType, guiTerminalSessionId: String(LIVE) });
      expect(resolveHarnessEventRoute(event, LIVE, LIVE, true)).toBe("live-task-event");
    }
  });

  it("agent-status events from background session are skipped by router", () => {
    for (const eventType of AGENT_STATUS_TYPES) {
      const event = makeEvent({ eventType, guiTerminalSessionId: String(BG) });
      expect(resolveHarnessEventRoute(event, BG, LIVE, true)).toBe("skip");
    }
  });
});

// ---------------------------------------------------------------------------
// Diff-refresh event routing (T039)
//
// onFileActivity is invoked at the end of the live-task-event branch in
// handleHarnessEvent. These tests document which event types produce that
// route (and thus trigger a diff refresh) vs which routes bypass it.
// ---------------------------------------------------------------------------

describe("resolveHarnessEventRoute — diff-refresh trigger events route to live-task-event", () => {
  // task-activated routes for any active session (special promotion logic)
  it("task-activated from live session routes to live-task-event", () => {
    const event = makeEvent({ eventType: "task-activated", guiTerminalSessionId: String(LIVE) });
    expect(resolveHarnessEventRoute(event, LIVE, LIVE, true)).toBe("live-task-event");
  });

  it("task-activated from background session also routes to live-task-event (handler auto-promotes)", () => {
    const event = makeEvent({ eventType: "task-activated", guiTerminalSessionId: String(BG) });
    expect(resolveHarnessEventRoute(event, BG, LIVE, true)).toBe("live-task-event");
  });

  const otherDiffRefreshEventTypes = [
    "files-updated",
    "checkpoint-created",
    "phase-updated",
  ] as const;

  for (const eventType of otherDiffRefreshEventTypes) {
    it(`${eventType} from live session routes to live-task-event`, () => {
      const event = makeEvent({ eventType, guiTerminalSessionId: String(LIVE) });
      expect(resolveHarnessEventRoute(event, LIVE, LIVE, true)).toBe("live-task-event");
    });

    it(`${eventType} from background session is skipped (onFileActivity does not fire)`, () => {
      const event = makeEvent({ eventType, guiTerminalSessionId: String(BG) });
      expect(resolveHarnessEventRoute(event, BG, LIVE, true)).toBe("skip");
    });
  }
});

describe("resolveHarnessEventRoute — early-return events do not reach live-task-event branch", () => {
  // These events are routed to their own branches before reaching the
  // live-task-event path, so onFileActivity is never called for them.

  it("session-ended routes to session-ended, not live-task-event", () => {
    const event = makeEvent({ eventType: "session-ended", guiTerminalSessionId: String(LIVE) });
    expect(resolveHarnessEventRoute(event, LIVE, LIVE, true)).toBe("session-ended");
  });

  it("file-editing routes to file-editing, not live-task-event", () => {
    const event = makeEvent({ eventType: "file-editing", guiTerminalSessionId: String(LIVE) });
    expect(resolveHarnessEventRoute(event, LIVE, LIVE, true)).toBe("file-editing");
  });

  it("file-edited routes to file-edited, not live-task-event", () => {
    const event = makeEvent({ eventType: "file-edited", guiTerminalSessionId: String(LIVE) });
    expect(resolveHarnessEventRoute(event, LIVE, LIVE, true)).toBe("file-edited");
  });

  // Agent-status events (agent-busy, agent-idle, agent-retrying, agent-awaiting-input)
  // are handled before resolveHarnessEventRoute is called in handleHarnessEvent,
  // so they never invoke onFileActivity regardless of what the router returns.
  // The router itself routes them to live-task-event if from the live session,
  // confirming that the early-return guard in handleHarnessEvent is what prevents
  // spurious diff refreshes on every agent heartbeat.
  it("agent-status events from live session route to live-task-event in the router (but handleHarnessEvent returns early before calling it)", () => {
    for (const eventType of ["agent-busy", "agent-idle", "agent-retrying", "agent-awaiting-input"] as const) {
      const event = makeEvent({ eventType, guiTerminalSessionId: String(LIVE) });
      expect(resolveHarnessEventRoute(event, LIVE, LIVE, true)).toBe("live-task-event");
    }
  });
});

// ---------------------------------------------------------------------------
// applyFileEditingActivity
// ---------------------------------------------------------------------------

describe("applyFileEditingActivity", () => {
  it("sets editingNowPath for session", () => {
    const result = applyFileEditingActivity({}, LIVE, "/src/App.tsx");
    expect(result[LIVE]!.editingNowPath).toBe("/src/App.tsx");
  });

  it("preserves existing touchedFiles", () => {
    const prev: SessionActivity = { [LIVE]: { editingNowPath: null, touchedFiles: [{ path: "/a.ts", ts: 1, edits: [] }] } };
    const result = applyFileEditingActivity(prev, LIVE, "/b.ts");
    expect(result[LIVE]!.touchedFiles).toEqual([{ path: "/a.ts", ts: 1, edits: [] }]);
  });

  it("creates new session entry with empty touchedFiles", () => {
    const result = applyFileEditingActivity({}, LIVE, "/new.ts");
    expect(result[LIVE]!.touchedFiles).toEqual([]);
  });

  it("does not affect other sessions", () => {
    const prev: SessionActivity = { [BG]: { editingNowPath: "/bg.ts", touchedFiles: [] } };
    const result = applyFileEditingActivity(prev, LIVE, "/live.ts");
    expect(result[BG]!.editingNowPath).toBe("/bg.ts");
  });

  it("accepts null primaryPath", () => {
    const result = applyFileEditingActivity({}, LIVE, null);
    expect(result[LIVE]!.editingNowPath).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// applyFileEditedActivity
// ---------------------------------------------------------------------------

describe("applyFileEditedActivity", () => {
  const TS = 1000;

  it("adds new paths to touchedFiles", () => {
    const result = applyFileEditedActivity({}, LIVE, ["/a.ts"], TS);
    expect(result[LIVE]!.touchedFiles).toEqual([{ path: "/a.ts", ts: TS, edits: [] }]);
  });

  it("deduplicates — incoming replaces existing entry for same path", () => {
    const prev: SessionActivity = {
      [LIVE]: { editingNowPath: null, touchedFiles: [{ path: "/a.ts", ts: 500, edits: [] }] },
    };
    const result = applyFileEditedActivity(prev, LIVE, ["/a.ts"], TS);
    const paths = result[LIVE]!.touchedFiles;
    expect(paths.filter((f) => f.path === "/a.ts")).toHaveLength(1);
    expect(paths.find((f) => f.path === "/a.ts")!.ts).toBe(TS);
  });

  it("incoming paths appear before older entries (recency order)", () => {
    const prev: SessionActivity = {
      [LIVE]: { editingNowPath: null, touchedFiles: [{ path: "/old.ts", ts: 100, edits: [] }] },
    };
    const result = applyFileEditedActivity(prev, LIVE, ["/new.ts"], TS);
    expect(result[LIVE]!.touchedFiles[0]!.path).toBe("/new.ts");
    expect(result[LIVE]!.touchedFiles[1]!.path).toBe("/old.ts");
  });

  it("clears editingNowPath when edited path matches it", () => {
    const prev: SessionActivity = {
      [LIVE]: { editingNowPath: "/a.ts", touchedFiles: [] },
    };
    const result = applyFileEditedActivity(prev, LIVE, ["/a.ts"], TS);
    expect(result[LIVE]!.editingNowPath).toBeNull();
  });

  it("preserves editingNowPath when edited path does not match", () => {
    const prev: SessionActivity = {
      [LIVE]: { editingNowPath: "/other.ts", touchedFiles: [] },
    };
    const result = applyFileEditedActivity(prev, LIVE, ["/a.ts"], TS);
    expect(result[LIVE]!.editingNowPath).toBe("/other.ts");
  });

  it("caps touchedFiles at 50 entries", () => {
    const existing = Array.from({ length: 50 }, (_, i) => ({ path: `/old-${i}.ts`, ts: i, edits: [] as import("../types").EditRecord[] }));
    const prev: SessionActivity = { [LIVE]: { editingNowPath: null, touchedFiles: existing } };
    const result = applyFileEditedActivity(prev, LIVE, ["/new.ts"], TS);
    expect(result[LIVE]!.touchedFiles).toHaveLength(50);
    expect(result[LIVE]!.touchedFiles[0]!.path).toBe("/new.ts");
  });

  it("creates new session entry if session not in map", () => {
    const result = applyFileEditedActivity({}, LIVE, ["/a.ts"], TS);
    expect(result[LIVE]).toBeDefined();
    expect(result[LIVE]!.touchedFiles).toHaveLength(1);
  });

  it("does not affect other sessions", () => {
    const prev: SessionActivity = {
      [BG]: { editingNowPath: "/bg.ts", touchedFiles: [{ path: "/bg.ts", ts: 1, edits: [] }] },
    };
    const result = applyFileEditedActivity(prev, LIVE, ["/live.ts"], TS);
    expect(result[BG]!.editingNowPath).toBe("/bg.ts");
    expect(result[BG]!.touchedFiles).toHaveLength(1);
  });

  it("handles multiple filePaths in one event", () => {
    const result = applyFileEditedActivity({}, LIVE, ["/a.ts", "/b.ts"], TS);
    const paths = result[LIVE]!.touchedFiles.map((f) => f.path);
    expect(paths).toContain("/a.ts");
    expect(paths).toContain("/b.ts");
  });
});
