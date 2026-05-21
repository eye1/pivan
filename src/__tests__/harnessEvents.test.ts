import { describe, it, expect } from "vitest";
import { resolveHarnessEventRoute } from "../harness/events";
import { makeHarnessGuiEvent } from "./factories";

// ---------------------------------------------------------------------------

const LIVE = 1;
const BG = 2;

// ---------------------------------------------------------------------------
// resolveHarnessEventRoute
// ---------------------------------------------------------------------------

describe("resolveHarnessEventRoute — session-ended", () => {
  it("routes session-ended with valid sessionId", () => {
    const event = makeHarnessGuiEvent({
      eventType: "session-ended",
      guiTerminalSessionId: String(LIVE),
    });
    expect(resolveHarnessEventRoute(event, LIVE, LIVE)).toBe("session-ended");
  });

  it("routes session-ended for background session too", () => {
    const event = makeHarnessGuiEvent({
      eventType: "session-ended",
      guiTerminalSessionId: String(BG),
    });
    expect(resolveHarnessEventRoute(event, BG, LIVE)).toBe("session-ended");
  });

  it("skips session-ended with no sessionId (falls through live guard — no live session)", () => {
    const event = makeHarnessGuiEvent({ eventType: "session-ended", guiTerminalSessionId: null });
    expect(resolveHarnessEventRoute(event, null, null)).toBe("skip");
  });
});

describe("resolveHarnessEventRoute — file-editing", () => {
  it("routes file-editing with valid sessionId", () => {
    const event = makeHarnessGuiEvent({
      eventType: "file-editing",
      guiTerminalSessionId: String(LIVE),
    });
    expect(resolveHarnessEventRoute(event, LIVE, LIVE)).toBe("file-editing");
  });

  it("routes file-editing for background session", () => {
    const event = makeHarnessGuiEvent({
      eventType: "file-editing",
      guiTerminalSessionId: String(BG),
    });
    expect(resolveHarnessEventRoute(event, BG, LIVE)).toBe("file-editing");
  });

  it("skips file-editing with no sessionId when no live terminal", () => {
    const event = makeHarnessGuiEvent({ eventType: "file-editing", guiTerminalSessionId: null });
    expect(resolveHarnessEventRoute(event, null, null)).toBe("skip");
  });
});

describe("resolveHarnessEventRoute — file-edited", () => {
  it("routes file-edited with valid sessionId", () => {
    const event = makeHarnessGuiEvent({
      eventType: "file-edited",
      guiTerminalSessionId: String(LIVE),
    });
    expect(resolveHarnessEventRoute(event, LIVE, LIVE)).toBe("file-edited");
  });

  it("routes file-edited for background session", () => {
    const event = makeHarnessGuiEvent({
      eventType: "file-edited",
      guiTerminalSessionId: String(BG),
    });
    expect(resolveHarnessEventRoute(event, BG, LIVE)).toBe("file-edited");
  });
});

describe("resolveHarnessEventRoute — live-task-event guard", () => {
  // task-activated is special: it routes for any active session (not just live).
  // The handler auto-promotes the event session to live on receipt.
  it("routes task-activated from live session", () => {
    const event = makeHarnessGuiEvent({
      eventType: "task-activated",
      guiTerminalSessionId: String(LIVE),
    });
    expect(resolveHarnessEventRoute(event, LIVE, LIVE)).toBe("live-task-event");
  });

  it("routes task-activated from non-live session (auto-promotion)", () => {
    const event = makeHarnessGuiEvent({
      eventType: "task-activated",
      guiTerminalSessionId: String(BG),
    });
    expect(resolveHarnessEventRoute(event, BG, LIVE)).toBe("live-task-event");
  });

  it("routes task-activated when no live session is set yet", () => {
    const event = makeHarnessGuiEvent({
      eventType: "task-activated",
      guiTerminalSessionId: String(LIVE),
    });
    expect(resolveHarnessEventRoute(event, LIVE, null)).toBe("live-task-event");
  });

  it("skips task-activated without a valid session id", () => {
    const event = makeHarnessGuiEvent({ eventType: "task-activated", guiTerminalSessionId: null });
    expect(resolveHarnessEventRoute(event, null, LIVE)).toBe("skip");
  });

  it("routes files-updated when session matches live", () => {
    const event = makeHarnessGuiEvent({
      eventType: "files-updated",
      guiTerminalSessionId: String(LIVE),
    });
    expect(resolveHarnessEventRoute(event, LIVE, LIVE)).toBe("live-task-event");
  });

  it("skips files-updated from background session", () => {
    const event = makeHarnessGuiEvent({
      eventType: "files-updated",
      guiTerminalSessionId: String(BG),
    });
    expect(resolveHarnessEventRoute(event, BG, LIVE)).toBe("skip");
  });
});

// ---------------------------------------------------------------------------
// resolveHarnessEventRoute — agent-status events (T027)
// Agent-status events bypass this router (handled before calling it in
// handleHarnessEvent), so they must not accidentally match session-ended /
// file-editing / file-edited. They should reach live-task-event or skip.
// ---------------------------------------------------------------------------

describe("resolveHarnessEventRoute — agent-status events not misrouted", () => {
  const AGENT_STATUS_TYPES = ["agent-busy", "agent-idle", "agent-awaiting-input"] as const;

  it("agent-status events do not route as session-ended", () => {
    for (const eventType of AGENT_STATUS_TYPES) {
      const event = makeHarnessGuiEvent({ eventType, guiTerminalSessionId: String(LIVE) });
      expect(resolveHarnessEventRoute(event, LIVE, LIVE)).not.toBe("session-ended");
    }
  });

  it("agent-status events from live session route as live-task-event", () => {
    for (const eventType of AGENT_STATUS_TYPES) {
      const event = makeHarnessGuiEvent({ eventType, guiTerminalSessionId: String(LIVE) });
      expect(resolveHarnessEventRoute(event, LIVE, LIVE)).toBe("live-task-event");
    }
  });

  it("agent-status events from background session are skipped by router", () => {
    for (const eventType of AGENT_STATUS_TYPES) {
      const event = makeHarnessGuiEvent({ eventType, guiTerminalSessionId: String(BG) });
      expect(resolveHarnessEventRoute(event, BG, LIVE)).toBe("skip");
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
    const event = makeHarnessGuiEvent({
      eventType: "task-activated",
      guiTerminalSessionId: String(LIVE),
    });
    expect(resolveHarnessEventRoute(event, LIVE, LIVE)).toBe("live-task-event");
  });

  it("task-activated from background session also routes to live-task-event (handler auto-promotes)", () => {
    const event = makeHarnessGuiEvent({
      eventType: "task-activated",
      guiTerminalSessionId: String(BG),
    });
    expect(resolveHarnessEventRoute(event, BG, LIVE)).toBe("live-task-event");
  });

  const otherDiffRefreshEventTypes = [
    "files-updated",
    "checkpoint-created",
    "phase-updated",
  ] as const;

  for (const eventType of otherDiffRefreshEventTypes) {
    it(`${eventType} from live session routes to live-task-event`, () => {
      const event = makeHarnessGuiEvent({ eventType, guiTerminalSessionId: String(LIVE) });
      expect(resolveHarnessEventRoute(event, LIVE, LIVE)).toBe("live-task-event");
    });

    it(`${eventType} from background session is skipped (onFileActivity does not fire)`, () => {
      const event = makeHarnessGuiEvent({ eventType, guiTerminalSessionId: String(BG) });
      expect(resolveHarnessEventRoute(event, BG, LIVE)).toBe("skip");
    });
  }
});

describe("resolveHarnessEventRoute — early-return events do not reach live-task-event branch", () => {
  // These events are routed to their own branches before reaching the
  // live-task-event path, so onFileActivity is never called for them.

  it("session-ended routes to session-ended, not live-task-event", () => {
    const event = makeHarnessGuiEvent({
      eventType: "session-ended",
      guiTerminalSessionId: String(LIVE),
    });
    expect(resolveHarnessEventRoute(event, LIVE, LIVE)).toBe("session-ended");
  });

  it("file-editing routes to file-editing, not live-task-event", () => {
    const event = makeHarnessGuiEvent({
      eventType: "file-editing",
      guiTerminalSessionId: String(LIVE),
    });
    expect(resolveHarnessEventRoute(event, LIVE, LIVE)).toBe("file-editing");
  });

  it("file-edited routes to file-edited, not live-task-event", () => {
    const event = makeHarnessGuiEvent({
      eventType: "file-edited",
      guiTerminalSessionId: String(LIVE),
    });
    expect(resolveHarnessEventRoute(event, LIVE, LIVE)).toBe("file-edited");
  });

  // Agent-status events (agent-busy, agent-idle, agent-awaiting-input)
  // are handled before resolveHarnessEventRoute is called in handleHarnessEvent,
  // so they never invoke onFileActivity regardless of what the router returns.
  // The router itself routes them to live-task-event if from the live session,
  // confirming that the early-return guard in handleHarnessEvent is what prevents
  // spurious diff refreshes on every agent heartbeat.
  it("agent-status events from live session route to live-task-event in the router (but handleHarnessEvent returns early before calling it)", () => {
    for (const eventType of ["agent-busy", "agent-idle", "agent-awaiting-input"] as const) {
      const event = makeHarnessGuiEvent({ eventType, guiTerminalSessionId: String(LIVE) });
      expect(resolveHarnessEventRoute(event, LIVE, LIVE)).toBe("live-task-event");
    }
  });

  it("auto-commit-error routes unconditionally regardless of session", () => {
    const event = makeHarnessGuiEvent({
      eventType: "auto-commit-error",
      guiTerminalSessionId: "99",
    });
    expect(resolveHarnessEventRoute(event, 99, null)).toBe("auto-commit-error");
    expect(resolveHarnessEventRoute(event, 99, 1)).toBe("auto-commit-error");
    expect(resolveHarnessEventRoute(event, null, null)).toBe("auto-commit-error");
  });
});
