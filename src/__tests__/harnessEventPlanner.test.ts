import { describe, it, expect } from "vitest";
import { planHarnessEvent } from "../harness/planner";
import { makeHarnessGuiEvent } from "./factories";

// ---------------------------------------------------------------------------

const LIVE = 1;
const BG = 2;

// ---------------------------------------------------------------------------
// planHarnessEvent — pre-route actions (agent status events)
// ---------------------------------------------------------------------------

describe("planHarnessEvent — agent status events produce preRouteActions", () => {
  const statusCases = [
    {
      eventType: "agent-busy" as const,
      expectedKind: "agent-busy" as const,
      note: "testing 123" as string | null,
    },
    { eventType: "agent-idle" as const, expectedKind: "agent-idle" as const },
    { eventType: "agent-awaiting-input" as const, expectedKind: "agent-awaiting-input" as const },
  ];

  for (const { eventType, expectedKind, note } of statusCases) {
    it(`${eventType} with valid sessionId → preRouteActions + route=skip`, () => {
      const event = makeHarnessGuiEvent({
        eventType,
        guiTerminalSessionId: String(LIVE),
        note: note ?? null,
      });
      const plan = planHarnessEvent(event, LIVE);
      expect(plan.preRouteActions).toHaveLength(1);
      expect(plan.preRouteActions[0].kind).toBe(expectedKind);
      expect(plan.preRouteActions[0].sessionId).toBe(LIVE);
      if (expectedKind === "agent-busy") {
        expect(plan.preRouteActions[0]).toMatchObject({ note });
      }
      expect(plan.route).toBe("skip");
    });

    it(`${eventType} with invalid sessionId (NaN) → no preRouteActions, falls through to router`, () => {
      const event = makeHarnessGuiEvent({ eventType, guiTerminalSessionId: "nope" });
      const plan = planHarnessEvent(event, LIVE);
      expect(plan.preRouteActions).toHaveLength(0);
      // Falls through to router — with no session, it'll skip or route live-task-event
    });
  }

  it("agent-busy with missing sessionId → no preRouteActions", () => {
    const event = makeHarnessGuiEvent({ eventType: "agent-busy", guiTerminalSessionId: null });
    const plan = planHarnessEvent(event, LIVE);
    expect(plan.preRouteActions).toHaveLength(0);
  });

  it("agent-idle with empty string sessionId → no preRouteActions", () => {
    const event = makeHarnessGuiEvent({ eventType: "agent-idle", guiTerminalSessionId: "" });
    const plan = planHarnessEvent(event, LIVE);
    expect(plan.preRouteActions).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// planHarnessEvent — session-ended routing
// ---------------------------------------------------------------------------

describe("planHarnessEvent — session-ended", () => {
  it("routes session-ended from live session", () => {
    const event = makeHarnessGuiEvent({
      eventType: "session-ended",
      guiTerminalSessionId: String(LIVE),
    });
    const plan = planHarnessEvent(event, LIVE);
    expect(plan.preRouteActions).toHaveLength(0);
    expect(plan.route).toBe("session-ended");
  });

  it("routes session-ended from background session too", () => {
    const event = makeHarnessGuiEvent({
      eventType: "session-ended",
      guiTerminalSessionId: String(BG),
    });
    const plan = planHarnessEvent(event, LIVE);
    expect(plan.route).toBe("session-ended");
  });

  it("skips session-ended with no sessionId and no live session", () => {
    const event = makeHarnessGuiEvent({ eventType: "session-ended", guiTerminalSessionId: null });
    const plan = planHarnessEvent(event, null);
    expect(plan.route).toBe("skip");
  });
});

// ---------------------------------------------------------------------------
// planHarnessEvent — file-editing / file-edited routing
// ---------------------------------------------------------------------------

describe("planHarnessEvent — file-editing", () => {
  it("routes file-editing from live session", () => {
    const event = makeHarnessGuiEvent({
      eventType: "file-editing",
      guiTerminalSessionId: String(LIVE),
    });
    const plan = planHarnessEvent(event, LIVE);
    expect(plan.route).toBe("file-editing");
  });

  it("routes file-editing from background session", () => {
    const event = makeHarnessGuiEvent({
      eventType: "file-editing",
      guiTerminalSessionId: String(BG),
    });
    const plan = planHarnessEvent(event, LIVE);
    expect(plan.route).toBe("file-editing");
  });
});

describe("planHarnessEvent — file-edited", () => {
  it("routes file-edited from live session", () => {
    const event = makeHarnessGuiEvent({
      eventType: "file-edited",
      guiTerminalSessionId: String(LIVE),
    });
    const plan = planHarnessEvent(event, LIVE);
    expect(plan.route).toBe("file-edited");
  });

  it("routes file-edited from background session", () => {
    const event = makeHarnessGuiEvent({
      eventType: "file-edited",
      guiTerminalSessionId: String(BG),
    });
    const plan = planHarnessEvent(event, LIVE);
    expect(plan.route).toBe("file-edited");
  });
});

// ---------------------------------------------------------------------------
// planHarnessEvent — task-activated (live-task-event route, any session)
// ---------------------------------------------------------------------------

describe("planHarnessEvent — task-activated", () => {
  it("routes task-activated from live session as live-task-event", () => {
    const event = makeHarnessGuiEvent({
      eventType: "task-activated",
      guiTerminalSessionId: String(LIVE),
    });
    const plan = planHarnessEvent(event, LIVE);
    expect(plan.route).toBe("live-task-event");
  });

  it("routes task-activated from background session as live-task-event (auto-promotion)", () => {
    const event = makeHarnessGuiEvent({
      eventType: "task-activated",
      guiTerminalSessionId: String(BG),
    });
    const plan = planHarnessEvent(event, LIVE);
    expect(plan.route).toBe("live-task-event");
  });

  it("routes task-activated when no live session is set", () => {
    const event = makeHarnessGuiEvent({
      eventType: "task-activated",
      guiTerminalSessionId: String(LIVE),
    });
    const plan = planHarnessEvent(event, null);
    expect(plan.route).toBe("live-task-event");
  });

  it("skips task-activated without a valid session id", () => {
    const event = makeHarnessGuiEvent({ eventType: "task-activated", guiTerminalSessionId: null });
    const plan = planHarnessEvent(event, LIVE);
    expect(plan.route).toBe("skip");
  });
});

// ---------------------------------------------------------------------------
// planHarnessEvent — artifact events (live-task-event, gated on live session)
// ---------------------------------------------------------------------------

describe("planHarnessEvent — artifact events route to live-task-event (session gated)", () => {
  const artifactEventTypes = [
    "files-updated",
    "checkpoint-created",
    "session-updated",
    "phase-updated",
  ] as const;

  for (const eventType of artifactEventTypes) {
    it(`${eventType} from live session → live-task-event`, () => {
      const event = makeHarnessGuiEvent({ eventType, guiTerminalSessionId: String(LIVE) });
      const plan = planHarnessEvent(event, LIVE);
      expect(plan.route).toBe("live-task-event");
    });

    it(`${eventType} from background session → skip`, () => {
      const event = makeHarnessGuiEvent({ eventType, guiTerminalSessionId: String(BG) });
      const plan = planHarnessEvent(event, LIVE);
      expect(plan.route).toBe("skip");
    });
  }
});

// ---------------------------------------------------------------------------
// planHarnessEvent — eventSessionId exposed
// ---------------------------------------------------------------------------

describe("planHarnessEvent — eventSessionId", () => {
  it("parses numeric sessionId", () => {
    const event = makeHarnessGuiEvent({ eventType: "files-updated", guiTerminalSessionId: "42" });
    const plan = planHarnessEvent(event, LIVE);
    expect(plan.eventSessionId).toBe(42);
  });

  it("returns null for missing sessionId", () => {
    const event = makeHarnessGuiEvent({ eventType: "files-updated", guiTerminalSessionId: null });
    const plan = planHarnessEvent(event, LIVE);
    expect(plan.eventSessionId).toBeNull();
  });

  it("returns null for non-numeric sessionId", () => {
    const event = makeHarnessGuiEvent({ eventType: "files-updated", guiTerminalSessionId: "abc" });
    const plan = planHarnessEvent(event, LIVE);
    expect(plan.eventSessionId).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// planHarnessEvent — unknown event types
// ---------------------------------------------------------------------------

describe("planHarnessEvent — unknown event types fall through to live-task-event", () => {
  it("unknown type from live session → live-task-event (router default)", () => {
    // TypeScript would reject unknown types at compile time now that (string & {})
    // is gone, but runtime could still receive them from Rust bridge.
    const event = makeHarnessGuiEvent({
      eventType: "some-future-event" as any,
      guiTerminalSessionId: String(LIVE),
    });
    const plan = planHarnessEvent(event, LIVE);
    expect(plan.route).toBe("live-task-event");
    expect(plan.preRouteActions).toHaveLength(0);
  });
});
