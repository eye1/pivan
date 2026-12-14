import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bufferPiRecovery, onPiRpcText, getPiRpcListenerCounts } from "../services/piRpcEvents";
const { listen, handlers } = vi.hoisted(() => ({
  listen: vi.fn(),
  handlers: new Map<string, (event: { payload: unknown }) => void>(),
}));
vi.mock("@tauri-apps/api/event", () => ({ listen }));
const cleanup: Array<() => void> = [];
beforeEach(() => {
  listen
    .mockReset()
    .mockImplementation(async (name: string, handler: (event: { payload: unknown }) => void) => {
      handlers.set(name, handler);
      return () => {
        handlers.delete(name);
      };
    });
});
afterEach(() => {
  cleanup.splice(0).forEach((dispose) => dispose());
  expect(getPiRpcListenerCounts()).toEqual({ sharedListeners: 0, handlerRegistrations: 0 });
});
function text(sequence?: number, delta = "delta") {
  handlers.get("pi-rpc:text")?.({
    payload: { sessionId: "survivor", recoverySequence: sequence, delta },
  });
}

describe("bounded native-cut event buffering", () => {
  it("subscribes before panels, omits history-covered events and releases newer live events exactly once", async () => {
    const buffer = await bufferPiRecovery("survivor");
    cleanup.push(buffer.dispose);
    text(20, "covered");
    const receive = vi.fn();
    cleanup.push(await onPiRpcText(receive, "survivor"));
    text(21, "live");
    expect(receive).not.toHaveBeenCalled();
    buffer.release(20);
    expect(receive).toHaveBeenCalledOnce();
    expect(receive.mock.calls[0][0].delta).toBe("live");
    text(22, "next");
    expect(receive).toHaveBeenCalledTimes(2);
  });

  it("validates the entire fence before publishing any partial replay", async () => {
    const buffer = await bufferPiRecovery("survivor");
    cleanup.push(buffer.dispose);
    const receive = vi.fn();
    cleanup.push(await onPiRpcText(receive, "survivor"));
    text(21);
    text(undefined);
    expect(() => buffer.release(20)).toThrow("valid sequence fence");
    expect(receive).not.toHaveBeenCalled();
  });

  it.each(["events", "UTF-8 bytes"])("fails closed on bounded %s overflow", async (bound) => {
    const buffer = await bufferPiRecovery("survivor");
    cleanup.push(buffer.dispose);
    const receive = vi.fn();
    cleanup.push(await onPiRpcText(receive, "survivor"));
    if (bound === "events") for (let i = 0; i < 2049; i += 1) text(i);
    else text(21, "界".repeat(700_000));
    expect(() => buffer.release(20)).toThrow("overflowed");
    expect(receive).not.toHaveBeenCalled();
  });

  it("cannot release or dispose a newer buffer from an obsolete document", async () => {
    const old = await bufferPiRecovery("survivor");
    old.dispose();
    const current = await bufferPiRecovery("survivor");
    cleanup.push(current.dispose);
    const receive = vi.fn();
    cleanup.push(await onPiRpcText(receive, "survivor"));
    text(21);
    expect(() => old.release(20)).toThrow("Obsolete");
    old.dispose();
    expect(receive).not.toHaveBeenCalled();
    current.release(20);
    expect(receive).toHaveBeenCalledOnce();
  });

  it("cleans already-installed listeners when a later registration fails", async () => {
    const original = listen.getMockImplementation()!;
    listen.mockImplementation((name: string, handler: (event: { payload: unknown }) => void) =>
      name === "pi-rpc:question"
        ? Promise.reject(new Error("registration failed"))
        : original(name, handler),
    );
    await expect(bufferPiRecovery("survivor")).rejects.toThrow("registration failed");
    expect(handlers.size).toBe(0);
  });
});
