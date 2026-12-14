import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { UnlistenFn } from "@tauri-apps/api/event";
import type { PiRpcResponsePayload } from "../types/piRpc";

const { listen, invoke } = vi.hoisted(() => ({ listen: vi.fn(), invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
import { getPiRpcListenerCounts, onPiRpcStatus, onPiRpcText } from "../services/piRpcEvents";
import {
  getPiRpcPendingResponseWaitCount,
  piRpcSendRawAndWaitForResponsePayload,
} from "../services/piRpc";
import {
  getPiRpcPendingMutationSessionCount,
  serializeSessionMutation,
} from "../services/piRpcMutations";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
async function flush() {
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
}

beforeEach(() => {
  vi.resetAllMocks();
  invoke.mockResolvedValue(undefined);
  expect(getPiRpcListenerCounts()).toEqual({ sharedListeners: 0, handlerRegistrations: 0 });
  expect(getPiRpcPendingResponseWaitCount()).toBe(0);
  expect(getPiRpcPendingMutationSessionCount()).toBe(0);
});
afterEach(() => vi.useRealTimers());

describe("count-only service ownership observation", () => {
  it("observes shared registrations without causing listen/unlisten/delivery or exposing identifiers", async () => {
    const setup = deferred<UnlistenFn>();
    const remove = vi.fn();
    listen.mockReturnValue(setup.promise);
    const a = onPiRpcStatus(vi.fn(), "SECRET_A");
    const b = onPiRpcStatus(vi.fn(), "SECRET_B");
    const c = onPiRpcText(vi.fn(), "SECRET_A");
    expect(getPiRpcListenerCounts()).toEqual({ sharedListeners: 2, handlerRegistrations: 3 });
    expect(JSON.stringify(getPiRpcListenerCounts())).not.toContain("SECRET");
    expect(listen).toHaveBeenCalledTimes(2);
    expect(remove).not.toHaveBeenCalled();
    setup.resolve(remove);
    const [dropA, dropB, dropC] = await Promise.all([a, b, c]);
    dropA();
    expect(getPiRpcListenerCounts()).toEqual({ sharedListeners: 2, handlerRegistrations: 2 });
    dropB();
    dropC();
    expect(getPiRpcListenerCounts()).toEqual({ sharedListeners: 0, handlerRegistrations: 0 });
    expect(remove).toHaveBeenCalledTimes(2);
  });

  it("drops failed shared-registration counts without retry or uncertain cleanup", async () => {
    const error = new Error("original setup failure");
    listen.mockRejectedValue(error);
    const setup = onPiRpcStatus(vi.fn(), "SECRET");
    expect(getPiRpcListenerCounts().handlerRegistrations).toBe(1);
    await expect(setup).rejects.toBe(error);
    expect(getPiRpcListenerCounts()).toEqual({ sharedListeners: 0, handlerRegistrations: 0 });
    expect(listen).toHaveBeenCalledTimes(1);
  });

  it("counts concurrent helper waits until success/listen rejection, with no request/session data", async () => {
    const a = deferred<UnlistenFn>(),
      b = deferred<UnlistenFn>();
    let receive!: (event: { payload: PiRpcResponsePayload }) => void;
    listen.mockReturnValueOnce(a.promise).mockImplementationOnce((_name, callback) => {
      receive = callback;
      return b.promise;
    });
    const first = piRpcSendRawAndWaitForResponsePayload("SECRET_A", "{}", ["get_state"]);
    const second = piRpcSendRawAndWaitForResponsePayload("SECRET_B", "{}", ["get_state"]);
    expect(getPiRpcPendingResponseWaitCount()).toBe(2);
    const error = new Error("setup failed");
    const failed = expect(first).rejects.toBe(error);
    a.reject(error);
    await failed;
    expect(getPiRpcPendingResponseWaitCount()).toBe(1);
    const remove = vi.fn();
    b.resolve(remove);
    await flush();
    receive({ payload: { sessionId: "SECRET_B", command: "get_state", success: true, data: {} } });
    await second;
    expect(getPiRpcPendingResponseWaitCount()).toBe(0);
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it.each(["sync-listen", "async-listen", "send"])(
    "settles the counter on %s failure and preserves original error",
    async (kind) => {
      const error = new Error("original");
      const remove = vi.fn();
      if (kind === "sync-listen")
        listen.mockImplementation(() => {
          throw error;
        });
      else if (kind === "async-listen") listen.mockRejectedValue(error);
      else {
        listen.mockResolvedValue(remove);
        invoke.mockRejectedValue(error);
      }
      await expect(
        piRpcSendRawAndWaitForResponsePayload("secret", "{}", ["get_state"]),
      ).rejects.toBe(error);
      expect(getPiRpcPendingResponseWaitCount()).toBe(0);
      expect(remove).toHaveBeenCalledTimes(kind === "send" ? 1 : 0);
    },
  );

  it("timeout settles the wait count while late native-listener cleanup remains a distinct fact", async () => {
    vi.useFakeTimers();
    const setup = deferred<UnlistenFn>();
    listen.mockReturnValue(setup.promise);
    const pending = piRpcSendRawAndWaitForResponsePayload("secret", "{}", ["get_state"], 5);
    const failed = expect(pending).rejects.toThrow("Timed out waiting");
    expect(getPiRpcPendingResponseWaitCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(5);
    await failed;
    expect(getPiRpcPendingResponseWaitCount()).toBe(0);
    const remove = vi.fn();
    setup.resolve(remove);
    await flush();
    expect(remove).toHaveBeenCalledTimes(1);
    expect(invoke).not.toHaveBeenCalled();
    expect(getPiRpcPendingResponseWaitCount()).toBe(0);
  });

  it("counts mutation sessions rather than queued operations and releases settled chains", async () => {
    const first = deferred<void>(),
      second = deferred<void>(),
      other = deferred<void>();
    const a = serializeSessionMutation("SECRET", () => first.promise);
    const b = serializeSessionMutation("SECRET", () => second.promise);
    const c = serializeSessionMutation("OTHER", () => other.promise);
    expect(getPiRpcPendingMutationSessionCount()).toBe(2);
    const failed = expect(a).rejects.toThrow("original");
    first.reject(new Error("original"));
    await failed;
    expect(getPiRpcPendingMutationSessionCount()).toBe(2);
    second.resolve();
    other.resolve();
    await Promise.all([b, c]);
    await flush();
    expect(getPiRpcPendingMutationSessionCount()).toBe(0);
  });
});
