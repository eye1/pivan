import { describe, expect, it, vi } from "vitest";
import { chooseDefaultThinking } from "../features/preferences/application/chooseDefaultThinking";
import type { ThinkingChoicesSnapshot } from "../features/preferences/domain/defaultThinking";

const model = { provider: "example", id: "model" };
const context = { model, modelLabel: "example/model" };
const prepared = { models: [{ ...model, thinkingLevels: ["off", "high"] }], warning: null };

function thinkingPorts() {
  const settle = vi.fn();
  const whenReady = vi.fn<() => Promise<ThinkingChoicesSnapshot>>();
  const isCurrent = vi.fn(() => true);
  return { settle, whenReady, isCurrent };
}

function deferredCatalog() {
  let resolve!: (value: ThinkingChoicesSnapshot) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<ThinkingChoicesSnapshot>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

describe("choose default thinking", () => {
  it("opens from exact prepared levels in the gesture turn without waiting for another provider", async () => {
    const ports = thinkingPorts();
    const completion = chooseDefaultThinking(context, prepared.models, ports);
    expect(ports.settle).toHaveBeenCalledExactlyOnceWith({ kind: "open", levels: ["off", "high"] });
    expect(ports.whenReady).not.toHaveBeenCalled();
    await completion;
  });

  it("waits for exact levels and accepts them when another source warns", async () => {
    const ports = thinkingPorts();
    const reply = deferredCatalog();
    ports.whenReady.mockReturnValue(reply.promise);
    const completion = chooseDefaultThinking(context, [model], ports);
    expect(ports.whenReady).toHaveBeenCalledTimes(1);
    expect(ports.settle).not.toHaveBeenCalled();
    reply.resolve({ ...prepared, warning: "Another provider failed" });
    await completion;
    expect(ports.settle).toHaveBeenCalledExactlyOnceWith({ kind: "open", levels: ["off", "high"] });
  });

  it.each([
    {
      name: "capabilities missing",
      selected: context,
      models: [model],
      message: "Thinking choices are unavailable for example/model",
    },
    {
      name: "model unset",
      selected: { model: null, modelLabel: "Use Pi default" },
      models: prepared.models,
      message: "Choose a default Pi model before selecting",
    },
  ])("does not invent choices when $name", async ({ selected, models, message }) => {
    const ports = thinkingPorts();
    ports.whenReady.mockResolvedValue({ models, warning: null });
    await chooseDefaultThinking(selected, [], ports);
    expect(ports.settle).toHaveBeenCalledExactlyOnceWith({
      kind: "unavailable",
      message: expect.stringContaining(message),
    });
  });

  it("reports an empty failed catalog without inventing levels", async () => {
    const ports = thinkingPorts();
    ports.whenReady.mockResolvedValue({ models: [], warning: "No Pi" });
    await chooseDefaultThinking(context, [], ports);
    expect(ports.settle).toHaveBeenCalledExactlyOnceWith({
      kind: "failed",
      message: "Pi thinking capabilities unavailable; using Pi default when needed. No Pi",
    });
  });

  it.each([
    {
      name: "abort",
      error: new DOMException("Disposed", "AbortError"),
      outcome: { kind: "aborted" },
    },
    {
      name: "rejection",
      error: "Connection lost",
      outcome: {
        kind: "failed",
        message:
          "Pi thinking capabilities unavailable; using Pi default when needed. Connection lost",
      },
    },
  ])("settles current $name correctly", async ({ error, outcome }) => {
    const ports = thinkingPorts();
    ports.whenReady.mockRejectedValue(error);
    await chooseDefaultThinking(context, [], ports);
    expect(ports.settle).toHaveBeenCalledExactlyOnceWith(outcome);
  });

  it.each(["success", "failure"])(
    "does not publish late %s after its intent is retired",
    async (result) => {
      const ports = thinkingPorts();
      const reply = deferredCatalog();
      ports.whenReady.mockReturnValue(reply.promise);
      const completion = chooseDefaultThinking(context, [], ports);
      ports.isCurrent.mockReturnValue(false);
      if (result === "success") reply.resolve(prepared);
      else reply.reject(new Error("Obsolete failure"));
      await completion;
      expect(ports.settle).not.toHaveBeenCalled();
    },
  );

  it("only settles the new intent when the operator comes back to the same model", async () => {
    const old = thinkingPorts();
    const reply = deferredCatalog();
    old.whenReady.mockReturnValue(reply.promise);
    const pending = chooseDefaultThinking(context, [], old);
    old.isCurrent.mockReturnValue(false);
    const current = thinkingPorts();
    await chooseDefaultThinking(context, prepared.models, current);
    reply.resolve({ models: [{ ...model, thinkingLevels: ["low"] }], warning: null });
    await pending;
    expect(old.settle).not.toHaveBeenCalled();
    expect(current.settle).toHaveBeenCalledExactlyOnceWith({
      kind: "open",
      levels: ["off", "high"],
    });
  });
});
