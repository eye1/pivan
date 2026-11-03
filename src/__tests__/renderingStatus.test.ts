import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { observeRenderingStatus, type RenderingEnvironment } from "../lib/renderingStatus";

const identity = {
  pid: 42,
  workspaceRoot: "/fixture",
  buildMode: "development",
  devInstanceId: "t1520",
  devPort: "15200",
  devBridgePort: "18200",
  commitSha: "abc",
};
let frames: Map<number, FrameRequestCallback>;
let env: RenderingEnvironment;
let signal: AbortController;
let nextFrame: number;
const flush = async () => {
  await Promise.resolve();
  await Promise.resolve();
};

beforeEach(() => {
  vi.useFakeTimers();
  frames = new Map();
  nextFrame = 0;
  signal = new AbortController();
  env = {
    getIdentity: vi.fn(async () => identity),
    now: () => performance.now(),
    documentState: () => ({ visibility: "hidden", focused: false }),
    requestFrame: vi.fn((callback) => {
      frames.set(++nextFrame, callback);
      return nextFrame;
    }),
    cancelFrame: vi.fn((id) => {
      frames.delete(id);
    }),
    setTimer: (callback, ms) => window.setTimeout(callback, ms),
    clearTimer: (id) => window.clearTimeout(id),
  };
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});
const run = (extra = {}) =>
  observeRenderingStatus(
    { expectedIdentity: identity, sampleMs: 100, ...extra },
    env,
    signal.signal,
  );
function frame() {
  const [id, callback] = [...frames][0];
  frames.delete(id);
  callback(performance.now());
}

describe("bounded read-only rendering observation (mock clocks, not native rendering)", () => {
  it("observes hidden/unfocused progress, rechecks identity and cleans queued work", async () => {
    const result = run();
    await flush();
    frame();
    frame();
    await vi.advanceTimersByTimeAsync(100);
    expect(await result).toMatchObject({
      ok: true,
      status: "progress",
      callbackCount: 2,
      elapsedMs: 100,
      before: { visibility: "hidden", focused: false },
      expectedIdentity: identity,
      observedIdentity: identity,
      finalIdentity: identity,
    });
    expect(env.getIdentity).toHaveBeenCalledTimes(2);
    expect(frames.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });
  it("settles visible/focused zero-frame stalls with an independent timer and ignores late frames", async () => {
    env.documentState = () => ({ visibility: "visible", focused: true });
    const result = run();
    await flush();
    const late = [...frames.values()][0];
    await vi.advanceTimersByTimeAsync(100);
    expect(await result).toMatchObject({ ok: true, status: "stalled", callbackCount: 0 });
    late(999);
    expect(frames.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });
  it.each([null, -1, 0, 1001, 0.5, NaN, Infinity, "100", true])(
    "rejects sampleMs %j before native reads",
    async (sampleMs) => {
      expect(await run({ sampleMs })).toMatchObject({ ok: false, status: "invalid-input" });
      expect(env.getIdentity).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
    },
  );
  it.each([
    undefined,
    null,
    {},
    { ...identity, pid: 0 },
    { ...identity, devPort: "bad" },
    { ...identity, workspaceRoot: "relative" },
  ])("rejects incomplete expected identity %j", async (expectedIdentity) => {
    expect(await run({ expectedIdentity })).toMatchObject({ ok: false, status: "invalid-input" });
    expect(env.requestFrame).not.toHaveBeenCalled();
  });
  it("rejects too-short transport deadlines", async () => {
    expect(await run({ responseTimeoutMs: 500 })).toMatchObject({
      ok: false,
      status: "invalid-input",
    });
  });
  it("reports unsupported rAF, not zero-frame success", async () => {
    env.requestFrame = undefined;
    const result = await run();
    expect(result).toMatchObject({ ok: false, status: "unsupported", callbackCount: 0 });
    expect(vi.getTimerCount()).toBe(0);
  });
  it("refuses wrong instance before sampling", async () => {
    env.getIdentity = vi.fn(async () => ({ ...identity, pid: 43 }));
    expect(await run()).toMatchObject({
      ok: false,
      status: "identity-mismatch",
      observedIdentity: { pid: 43 },
    });
    expect(env.requestFrame).not.toHaveBeenCalled();
  });
  it("refuses a mixed identity after sampling", async () => {
    env.getIdentity = vi
      .fn()
      .mockResolvedValueOnce(identity)
      .mockResolvedValueOnce({ ...identity, devInstanceId: "other" });
    const result = run();
    await flush();
    frame();
    await vi.advanceTimersByTimeAsync(100);
    expect(await result).toMatchObject({
      ok: false,
      status: "identity-mismatch",
      callbackCount: 1,
    });
  });
  it("refuses production full-smoke mode", async () => {
    env.getIdentity = vi.fn(async () => ({ ...identity, buildMode: "production" }));
    expect(await run()).toMatchObject({ ok: false, status: "unsupported" });
    expect(env.requestFrame).not.toHaveBeenCalled();
  });
  it("preserves unavailable identity fields", async () => {
    env.getIdentity = vi.fn(async () => ({ ...identity, workspaceRoot: null }));
    expect(await run()).toMatchObject({
      ok: false,
      status: "identity-unavailable",
      observedIdentity: { workspaceRoot: null },
    });
  });
  it.each(["before", "after"])(
    "bounds a missing %s identity response and ignores late resolution",
    async (phase) => {
      let resolve!: (value: typeof identity) => void;
      const pending = new Promise<typeof identity>((done) => {
        resolve = done;
      });
      env.getIdentity =
        phase === "before"
          ? vi.fn(() => pending)
          : vi.fn().mockResolvedValueOnce(identity).mockReturnValueOnce(pending);
      const result = run();
      await flush();
      await vi.advanceTimersByTimeAsync(5100);
      expect(await result).toMatchObject({ ok: false, status: "timeout" });
      resolve(identity);
      await flush();
      expect(frames.size).toBe(0);
      expect(vi.getTimerCount()).toBe(0);
    },
  );
  it.each([NaN, -1])(
    "does not claim progress for unavailable/backward clocks (%j)",
    async (end) => {
      let reading = 0;
      env.now = () => reading;
      const result = run();
      await flush();
      frame();
      reading = end;
      await vi.advanceTimersByTimeAsync(100);
      expect(await result).toMatchObject({ ok: false, status: "unavailable", elapsedMs: null });
      expect(vi.getTimerCount()).toBe(0);
    },
  );
  it("cleans timers/frames on cancellation and ignores late callback", async () => {
    const result = run();
    await flush();
    const late = [...frames.values()][0];
    signal.abort();
    expect(await result).toMatchObject({ ok: false, status: "cancelled" });
    late(1);
    expect(frames.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });
  it("settles pre-aborted requests without reads", async () => {
    signal.abort();
    expect(await run()).toMatchObject({ ok: false, status: "cancelled" });
    expect(env.getIdentity).not.toHaveBeenCalled();
  });
  it("cleans up when scheduling or native identity throws", async () => {
    env.requestFrame = () => {
      throw new Error("frame unavailable");
    };
    expect(await run()).toMatchObject({ ok: false, status: "unavailable" });
    expect(vi.getTimerCount()).toBe(0);
    env.getIdentity = async () => {
      throw new Error("native unavailable");
    };
    expect(await run()).toMatchObject({ ok: false, status: "identity-unavailable" });
    expect(vi.getTimerCount()).toBe(0);
  });
});
