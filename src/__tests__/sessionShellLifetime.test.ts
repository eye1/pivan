import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

beforeEach(() => vi.resetModules());
afterEach(() => vi.unstubAllGlobals());
async function freshTracker() {
  return (await import("../lib/sessionShellLifetime")).sessionShellLifetime;
}
import { SESSION_SHELL_LIFETIME_CAPACITY } from "../shared/diagnostics/memoryDiagnosticExport";

// Deterministic accounting controls, not a claim that any engine ran GC.
async function controlledTracker() {
  // Vitest 5 itself weakly tracks vi.fn mocks. Plain counters keep this global
  // WeakRef control independent of the runner's mock registry (and avoid recursion).
  const cells: { deref: () => object | undefined; derefCalls: number; clear: () => void }[] = [];
  vi.stubGlobal("WeakRef", function ControlledWeakRef(target: object) {
    let value: object | undefined = target;
    const cell = {
      derefCalls: 0,
      deref: () => {
        cell.derefCalls += 1;
        return value;
      },
      clear: () => {
        value = undefined;
      },
    };
    cells.push(cell);
    return cell;
  });
  return { tracker: await freshTracker(), cells };
}

describe("bounded passive session-shell lifetime observations", () => {
  it("samples real weak cells without inspecting target content or forcing collection", async () => {
    const tracker = await freshTracker();
    const target = new Proxy(
      {},
      {
        get() {
          throw new Error("target content must not be read");
        },
        ownKeys() {
          throw new Error("target keys must not be read");
        },
      },
    );
    tracker.observe("workspaceSummary", target);
    expect(tracker.sample()).toMatchObject({
      supported: true,
      counts: {
        workspaceSummary: {
          observations: 1,
          tracked: 1,
          collected: 0,
          notCollected: 1,
          evicted: 0,
        },
      },
    });
    expect(() => JSON.stringify(tracker.sample())).not.toThrow();
  });

  it("deduplicates consecutive targets/nulls but counts nonconsecutive observations honestly", async () => {
    const { tracker } = await controlledTracker();
    const a = {},
      b = {};
    tracker.observe("workspaceSummary", a);
    tracker.observe("workspaceSummary", a);
    tracker.observe("workspaceSummary", null);
    tracker.observe("workspaceSummary", a);
    expect(tracker.sample().counts!.workspaceSummary.observations).toBe(1);
    tracker.observe("workspaceSummary", b);
    tracker.observe("workspaceSummary", a);
    expect(tracker.sample().counts!.workspaceSummary.observations).toBe(3);
  });

  it("keeps roles independent and treats uncleared cells as inconclusive, not collected", async () => {
    const { tracker, cells } = await controlledTracker();
    tracker.observe("workspaceSummary", {});
    tracker.observe("renamePiSession", () => undefined);
    tracker.observe("openPiSession", () => undefined);
    cells[0].clear();
    expect(tracker.sample().counts).toEqual({
      workspaceSummary: { observations: 1, tracked: 1, collected: 1, notCollected: 0, evicted: 0 },
      renamePiSession: { observations: 1, tracked: 1, collected: 0, notCollected: 1, evicted: 0 },
      openPiSession: { observations: 1, tracked: 1, collected: 0, notCollected: 1, evicted: 0 },
    });
  });

  it("never dereferences historical cells during registration", async () => {
    const { tracker, cells } = await controlledTracker();
    tracker.observe("workspaceSummary", {});
    tracker.observe("workspaceSummary", {});
    cells.forEach((cell) => (cell.derefCalls = 0));
    tracker.observe("workspaceSummary", {});
    expect(cells[0].derefCalls).toBe(0);
    expect(cells[1].derefCalls).toBe(1);
    expect(cells[2].derefCalls).toBe(0);
  });

  it("caps the window and reports evictions as unknown, never collection", async () => {
    const { tracker, cells } = await controlledTracker();
    for (let i = 0; i < 100; i += 1) tracker.observe("workspaceSummary", { privatePayload: i });
    cells.forEach((cell) => (cell.derefCalls = 0));
    cells[0].clear(); // Already evicted: no evidence about its eventual lifetime is reported.
    cells[99].clear();
    const sample = tracker.sample();
    expect(sample.counts!.workspaceSummary).toEqual({
      observations: 100,
      tracked: SESSION_SHELL_LIFETIME_CAPACITY,
      collected: 1,
      notCollected: 63,
      evicted: 36,
    });
    expect(cells.reduce((n, cell) => n + cell.derefCalls, 0)).toBe(64);
    expect(JSON.stringify(sample)).not.toContain("privatePayload");
    sample.counts!.workspaceSummary.observations = 0;
    expect(tracker.sample().counts!.workspaceSummary.observations).toBe(100);
  });

  it("reports unsupported explicitly and creates no strong fallback", async () => {
    vi.stubGlobal("WeakRef", undefined);
    const tracker = await freshTracker();
    tracker.observe("workspaceSummary", { secret: "not recorded" });
    expect(tracker.sample()).toEqual({
      trackingStartedAtMs: expect.any(Number),
      supported: false,
      counts: null,
    });
  });
});
