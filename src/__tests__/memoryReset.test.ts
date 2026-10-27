import { afterEach, describe, expect, it, vi } from "vitest";
import { startMemoryReset } from "../app/memoryReset";
import { store, type RootState } from "../store/store";
import { memorySnapshot, footprintBucket } from "./factories/memorySnapshot";
import { tabsSlice } from "../features/editor/state/tabsSlice";
import { memoryResetObservation } from "../shared/diagnostics/memoryResetPolicy";
import {
  blockFrontendReset,
  frontendResetDomSafe,
  frontendResetOwnersSafe,
  observeFrontendResetSafety,
} from "../lib/frontendResetSafety";
import { publishMemorySample } from "../lib/memorySamples";

const cleanups: Array<() => void> = [];
afterEach(() => {
  cleanups.splice(0).forEach((dispose) => dispose());
  document.body.innerHTML = "";
});
const now = 100_000;
const sample = (overrides = {}) =>
  memorySnapshot({
    sampleId: "fresh",
    measuredAtMs: now,
    footprintAgeMs: 0,
    webContentCount: 1,
    webContentFootprint: footprintBucket(1, 3_100_000_000 / 1024),
    ...overrides,
  });
function setup() {
  let state: RootState = {
    ...store.getState(),
    tabs: { ...store.getState().tabs, byId: {} },
    piRpc: { sessions: {} },
  };
  let scope: { document: number; workspaceEpoch: number } | null = {
    document: 1,
    workspaceEpoch: 1,
  };
  let clock = now;
  const admit = vi.fn().mockResolvedValue(true);
  const replace = vi.fn();
  const safe = vi.fn().mockReturnValue(true);
  const flushForReset = vi.fn().mockResolvedValue(undefined);
  const reset = startMemoryReset(
    { getState: () => state },
    { resetScope: () => scope, resetStartedAt: () => now, flushForReset },
    { admit, replace, safe, now: () => clock, diagnostic: vi.fn() },
  );
  cleanups.push(reset);
  return {
    reset,
    admit,
    replace,
    safe,
    flushForReset,
    clock: (next: number) => {
      clock = next;
    },
    setState: (next: RootState) => {
      state = next;
    },
    state: () => state,
    scope: (next: typeof scope) => {
      scope = next;
    },
  };
}
describe("serialized memory reset coordinator", () => {
  it("acknowledges the latest checkpoint before a single replacement and rejects cached/remounted samples", async () => {
    const ctx = setup();
    let acknowledge!: () => void;
    ctx.flushForReset.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        acknowledge = resolve;
      }),
    );
    const first = ctx.reset.observe(sample());
    await vi.waitFor(() => expect(ctx.flushForReset).toHaveBeenCalledTimes(1));
    expect(ctx.replace).not.toHaveBeenCalled();
    await ctx.reset.observe(sample({ sampleId: "concurrent" }));
    acknowledge();
    await first;
    expect(ctx.replace).toHaveBeenCalledTimes(1);
    await ctx.reset.observe(sample());
    ctx.scope({ document: 2, workspaceEpoch: 1 });
    await ctx.reset.observe(sample());
    expect(ctx.admit).toHaveBeenCalledTimes(1);
  });
  it.each(["input", "owner", "scope", "dirty", "flush-failure", "reload-failure", "stale"])(
    "fails closed at the awaited boundary: %s",
    async (race) => {
      const ctx = setup();
      ctx.flushForReset.mockImplementationOnce(async () => {
        if (race === "input") document.dispatchEvent(new Event("input"));
        if (race === "owner") cleanups.push(blockFrontendReset());
        if (race === "scope") ctx.scope({ document: 1, workspaceEpoch: 3 });
        if (race === "dirty") ctx.safe.mockReturnValue(false);
        if (race === "flush-failure") throw new Error("not saved");
        if (race === "stale") ctx.clock(now + 30_001);
      });
      if (race === "reload-failure")
        ctx.replace.mockImplementation(() => {
          throw new Error("reload");
        });
      await ctx.reset.observe(sample());
      await ctx.reset.observe(sample());
      expect(ctx.replace).toHaveBeenCalledTimes(race === "reload-failure" ? 1 : 0);
      expect(ctx.admit).toHaveBeenCalledTimes(1);
      vi.restoreAllMocks();
    },
  );
  it("uses hidden/current sessions and protects all dirty tabs at both tiers", async () => {
    const ctx = setup();
    const busy = {
      sessionId: "hidden",
      isConnected: true,
      isRunning: true,
      status: "running" as const,
      activeQuestion: null,
      activityLog: [],
      error: null,
    };
    ctx.setState({ ...ctx.state(), piRpc: { sessions: { hidden: busy } } });
    await ctx.reset.observe(
      sample({ webContentFootprint: footprintBucket(1, 2_100_000_000 / 1024) }),
    );
    expect(ctx.admit).not.toHaveBeenCalled();
    await ctx.reset.observe(sample({ sampleId: "new", measuredAtMs: now + 1 })); // future invalid
    expect(ctx.replace).not.toHaveBeenCalled();
  });
  it("refuses hidden read-only dirty recovery buffers at either tier and reconsiders after a save", async () => {
    const ctx = setup();
    const tabs = tabsSlice.reducer(
      undefined,
      tabsSlice.actions.tabOpened({
        id: "dirty",
        kind: "project-file",
        path: "/fixture/dirty.md",
        name: "dirty",
        isImage: false,
        imageUrl: null,
        content: "unsaved",
        savedContent: "saved",
        language: "markdown",
        isMarkdown: true,
        isDirty: true,
        isReadOnly: true,
      }),
    );
    ctx.setState({ ...ctx.state(), tabs });
    await ctx.reset.observe(sample());
    expect(ctx.admit).not.toHaveBeenCalled();
    ctx.clock(now + 1);
    await ctx.reset.observe(
      sample({
        sampleId: "lower",
        measuredAtMs: now + 1,
        webContentFootprint: footprintBucket(1, 2_100_000_000 / 1024),
      }),
    );
    expect(ctx.admit).not.toHaveBeenCalled();
    ctx.setState({ ...ctx.state(), tabs: { ...tabs, byId: {} } });
    ctx.clock(now + 2);
    await ctx.reset.observe(sample({ sampleId: "cleared", measuredAtMs: now + 2 }));
    expect(ctx.replace).toHaveBeenCalledTimes(1);
  });
  it("refuses admission failures, disposal and native denial without a reset", async () => {
    const ctx = setup();
    ctx.admit.mockRejectedValueOnce(new Error("obsolete lease"));
    await ctx.reset.observe(sample());
    ctx.clock(now + 1);
    ctx.admit.mockResolvedValueOnce(false);
    await ctx.reset.observe(sample({ sampleId: "denied", measuredAtMs: now + 1 }));
    ctx.reset();
    await ctx.reset.observe(sample({ sampleId: "disposed", measuredAtMs: now + 1 }));
    expect(ctx.replace).not.toHaveBeenCalled();
    expect(ctx.admit).toHaveBeenCalledTimes(2);
  });
  it("bounds acknowledgement waits and ignores late checkpoint completion", async () => {
    vi.useFakeTimers();
    try {
      const ctx = setup();
      let complete!: () => void;
      ctx.flushForReset.mockReturnValueOnce(
        new Promise<void>((resolve) => {
          complete = resolve;
        }),
      );
      const attempt = ctx.reset.observe(sample());
      await vi.advanceTimersByTimeAsync(5_001);
      await attempt;
      expect(ctx.replace).not.toHaveBeenCalled();
      complete();
      await vi.advanceTimersByTimeAsync(0);
      await ctx.reset.observe(sample());
      expect(ctx.replace).not.toHaveBeenCalled();
      expect(ctx.admit).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
  it("routes shared hidden-indicator observations without another poller", async () => {
    const ctx = setup();
    publishMemorySample(sample());
    await vi.waitFor(() => expect(ctx.replace).toHaveBeenCalledTimes(1));
  });
  it("does not admit unknown/bootstrap safety or unavailable/stale/helper-only data", async () => {
    const ctx = setup();
    ctx.scope(null);
    await ctx.reset.observe(sample());
    expect(ctx.admit).not.toHaveBeenCalled();
    for (const patch of [
      { attributionStatus: "unavailable" },
      { primaryFootprintStatus: "unavailable" },
      { measuredAtMs: now - 30_001 },
      { measuredAtMs: now + 1 },
      { footprintAgeMs: NaN },
      { webContentFootprint: footprintBucket(2, 4_000_000) },
      { webContentFootprint: footprintBucket(1, 1), appFootprintKb: 8_000_000 },
    ]) {
      const observation = memoryResetObservation(sample(patch), now);
      if ("appFootprintKb" in patch) expect(observation?.bytes).toBe(1024);
      else expect(observation).toBe(null);
    }
  });
});

describe("content-free reset safety", () => {
  it("requires a registered provider, blocks any hidden owner, and fails closed on unmount", () => {
    expect(frontendResetOwnersSafe()).toBe(false);
    const release = observeFrontendResetSafety("session-drafts", false);
    expect(frontendResetOwnersSafe()).toBe(true);
    const draft = observeFrontendResetSafety("hidden-draft", true);
    expect(frontendResetOwnersSafe()).toBe(false);
    draft();
    expect(frontendResetOwnersSafe()).toBe(true);
    release();
    expect(frontendResetOwnersSafe()).toBe(false);
  });
  it.each([
    "<textarea>unsent</textarea>",
    '<input value="secret">',
    '<div role="dialog"></div>',
    "<form></form>",
    '<div class="pi-pending-attachments"></div>',
    '<div contenteditable="true"></div>',
  ])("refuses current nonrecoverable DOM state: %s", (html) => {
    document.body.innerHTML = html;
    expect(frontendResetDomSafe()).toBe(false);
    document.body.innerHTML = "<textarea></textarea>";
    expect(frontendResetDomSafe()).toBe(true);
  });
});
