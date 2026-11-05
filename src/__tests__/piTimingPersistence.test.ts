import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestStore } from "./factories/store";
import { piRpcSlice } from "../features/session-interaction/state/piRpcSlice";
import {
  startSessionTimingPersistence,
  flushSessionTiming,
} from "../features/session-interaction/state/piTimingPersistence";
import { readSessionTiming, writeSessionTiming } from "../services/sessionTiming";
vi.mock("../services/sessionTiming", () => ({
  readSessionTiming: vi.fn(),
  writeSessionTiming: vi.fn(),
}));
const a = piRpcSlice.actions;
const saved = { idle: 10, wait: 20, stream: 30, tool: 40 };
let dispose: (() => void) | undefined;
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1000);
  vi.mocked(readSessionTiming).mockResolvedValue({ lease: "one", revision: 3, totals: saved });
  vi.mocked(writeSessionTiming).mockImplementation(
    async (_id, _path, snapshot) => snapshot.revision + 1,
  );
});
afterEach(() => {
  dispose?.();
  dispose = undefined;
  vi.useRealTimers();
  vi.clearAllMocks();
});
async function settle() {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}
function setup() {
  const store = createTestStore();
  store.dispatch(a.sessionConnecting("a"));
  store.dispatch(a.sessionConnected("a"));
  store.dispatch(a.sessionPathUpdated({ sessionId: "a", sessionPath: "/saved/a" }));
  return store;
}
describe("timing persistence adapter", () => {
  it("merges a delayed restore once and coalesces semantic/token bursts, independently of rendering", async () => {
    const store = setup();
    dispose = startSessionTimingPersistence(store);
    store.dispatch(a.turnRunning("a"));
    store.dispatch(a.responsePhaseChanged({ sessionId: "a", phase: "started" }));
    vi.setSystemTime(2000);
    for (let i = 0; i < 100; i++) store.dispatch(a.textReceived({ sessionId: "a", delta: "x" }));
    await settle();
    expect(store.getState().piRpc.sessions.a.sessionTiming?.totals.wait).toBe(1020);
    expect(readSessionTiming).toHaveBeenCalledTimes(1);
    expect(writeSessionTiming).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2000);
    expect(writeSessionTiming).toHaveBeenCalledTimes(1);
    const checkpoint = vi.mocked(writeSessionTiming).mock.calls[0][2];
    expect(checkpoint.totals).toEqual({
      idle: 10,
      wait: 1020,
      stream: 2030,
      tool: 40,
      split: { thinking: 0, text: 2000, arguments: 0 },
    });
    for (let i = 0; i < 100; i++) store.dispatch(a.textReceived({ sessionId: "a", delta: "y" }));
    await vi.advanceTimersByTimeAsync(5000);
    expect(writeSessionTiming).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(3000);
    expect(writeSessionTiming).toHaveBeenCalledTimes(2);
    expect(vi.mocked(writeSessionTiming).mock.calls[1][2].revision).toBe(4);
  });
  it("does no periodic Idle IO and flushes an observed active departure without completing Idle", async () => {
    const store = setup();
    dispose = startSessionTimingPersistence(store);
    await settle();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(writeSessionTiming).not.toHaveBeenCalled();
    store.dispatch(a.turnRunning("a"));
    store.dispatch(a.responsePhaseChanged({ sessionId: "a", phase: "started" }));
    vi.setSystemTime(33_000);
    const flush = flushSessionTiming("a");
    store.dispatch(a.sessionDisconnected("a"));
    store.dispatch(a.sessionRemoved("a"));
    await flush;
    expect(writeSessionTiming).toHaveBeenCalledTimes(1);
    expect(vi.mocked(writeSessionTiming).mock.calls[0][2].totals.idle).toBe(10);
    expect(vi.mocked(writeSessionTiming).mock.calls[0][2].totals.wait).toBe(2020);
  });
  it("rejects late load publication after a path/connection replacement", async () => {
    let resolve!: (value: Awaited<ReturnType<typeof readSessionTiming>>) => void;
    vi.mocked(readSessionTiming).mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const store = setup();
    dispose = startSessionTimingPersistence(store);
    store.dispatch(a.sessionConnecting("a"));
    store.dispatch(a.sessionConnected("a"));
    store.dispatch(a.sessionPathUpdated({ sessionId: "a", sessionPath: "/saved/b" }));
    resolve({ lease: "old", revision: 3, totals: { ...saved, wait: 9999 } });
    await settle();
    expect(store.getState().piRpc.sessions.a.sessionTiming?.totals.wait).toBe(20);
    await vi.advanceTimersByTimeAsync(2000);
    expect(writeSessionTiming).not.toHaveBeenCalled();
  });
  it("keeps corrupt/unavailable storage nonfatal and never overwrites it", async () => {
    const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.mocked(readSessionTiming).mockRejectedValueOnce(new Error("corrupt"));
    const store = setup();
    dispose = startSessionTimingPersistence(store);
    await settle();
    store.dispatch(a.turnRunning("a"));
    store.dispatch(a.responsePhaseChanged({ sessionId: "a", phase: "started" }));
    await vi.advanceTimersByTimeAsync(30_000);
    await flushSessionTiming("a");
    expect(store.getState().piRpc.sessions.a.isRunning).toBe(true);
    expect(writeSessionTiming).not.toHaveBeenCalled();
    expect(warning).toHaveBeenCalledTimes(1);
    warning.mockRestore();
  });
  it("waits for same-native attachment and uses its captured durable coverage exactly once", async () => {
    const store = setup();
    let recovering = true;
    dispose = startSessionTimingPersistence(store, () => recovering);
    expect(readSessionTiming).not.toHaveBeenCalled();
    recovering = false;
    await vi.advanceTimersByTimeAsync(250);
    await settle();
    expect(readSessionTiming).toHaveBeenCalledTimes(1);
    expect(store.getState().piRpc.sessions.a.sessionTiming?.totals).toEqual(saved);
  });
});
