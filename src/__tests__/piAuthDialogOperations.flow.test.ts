import { describe, expect, it, vi } from "vitest";
import { createLiveAuthWorkflow } from "../features/session-interaction/application/liveAuth";
import { createPiAuthDialogOperations } from "../features/session-interaction/application/piAuthDialogOperations";
import type {
  PiAuthListResult,
  PiAuthProviderOption,
} from "../features/session-interaction/domain/authTypes";

const provider: PiAuthProviderOption = {
  id: "synthetic-provider",
  name: "Synthetic Provider",
  methods: [],
  status: "missing",
  storedCredential: false,
};
const request = { operationId: "first-op", providerId: provider.id, method: "oauth" as const };
const prompt = { id: "prompt", type: "text" as const, message: "First prompt" };
const value = " synthetic-response ";
const writeError = new Error("Synthetic response write failed");

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

async function liveResponse() {
  const pending = deferred<void>();
  const respond = vi
    .fn<() => Promise<void>>()
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValue();
  const workflow = createLiveAuthWorkflow({
    listen: async () => () => {},
    start: async () => {},
    cancel: async () => {},
    respond,
  });
  await workflow.start(request, vi.fn());
  workflow.setPrompt(prompt);
  const publish = vi.fn();
  const sent = workflow.respond(prompt, value, publish);
  return { workflow, respond, publish, sent, pending };
}

describe("live auth prompt correlation", () => {
  it("publishes sending until acknowledgment, then retires the submitted prompt", async () => {
    const { workflow, respond, publish, sent, pending } = await liveResponse();
    expect(publish.mock.calls).toEqual([[{ status: "sending" }]]);
    expect(respond).toHaveBeenCalledExactlyOnceWith({
      operationId: request.operationId,
      promptId: prompt.id,
      value,
    });
    pending.resolve();
    await sent;
    expect(publish.mock.calls).toEqual([[{ status: "sending" }], [{ status: "sent" }]]);
    await workflow.respond(prompt, value, publish);
    expect(respond).toHaveBeenCalledTimes(1);
  });

  it.each(["resolve", "reject"] as const)(
    "preserves a newer prompt after late %s",
    async (settlement) => {
      const { workflow, respond, publish, sent, pending } = await liveResponse();
      const next = { ...prompt, message: "Next prompt with the same ID" };
      workflow.setPrompt(next);
      if (settlement === "resolve") pending.resolve();
      else pending.reject(writeError);
      await sent;
      expect(publish.mock.calls).toEqual([[{ status: "sending" }]]);
      await workflow.respond(prompt, value, publish);
      expect(respond).toHaveBeenCalledTimes(1);
      await workflow.respond(next, "next fixture input", publish);
      expect(publish).toHaveBeenLastCalledWith({ status: "sent" });
    },
  );

  it.each([
    ["complete", "resolve"],
    ["complete", "reject"],
    ["failed", "resolve"],
    ["failed", "reject"],
    ["cancel", "resolve"],
    ["cancel", "reject"],
    ["replacement", "resolve"],
    ["replacement", "reject"],
  ] as const)("ignores response %s / late %s settlement", async (ending, settlement) => {
    const { workflow, respond, publish, sent, pending } = await liveResponse();
    if (ending === "complete" || ending === "failed") workflow.finish();
    else {
      workflow.cancel();
      await workflow.respond(prompt, value, publish);
      expect(respond).toHaveBeenCalledTimes(1);
      if (ending === "replacement") {
        await workflow.start({ ...request, operationId: "replacement-op" }, vi.fn());
        workflow.setPrompt(prompt);
      }
    }
    if (settlement === "resolve") pending.resolve();
    else pending.reject(writeError);
    await sent;
    expect(publish.mock.calls).toEqual([[{ status: "sending" }]]);
    if (ending === "replacement") {
      await workflow.respond(prompt, value, publish);
      expect(respond).toHaveBeenLastCalledWith({
        operationId: "replacement-op",
        promptId: prompt.id,
        value,
      });
      expect(publish).toHaveBeenLastCalledWith({ status: "sent" });
    }
  });

  it("reports current failure and keeps the same prompt retryable", async () => {
    const { workflow, respond, publish, sent, pending } = await liveResponse();
    pending.reject(writeError);
    await sent;
    expect(publish).toHaveBeenLastCalledWith({ status: "failed", error: writeError });
    await workflow.respond(prompt, value, publish);
    expect(respond).toHaveBeenCalledTimes(2);
    expect(publish).toHaveBeenLastCalledWith({ status: "sent" });
  });
});

describe("Pi auth dialog operations", () => {
  it("publishes the matching login and logout steps but ignores a retired provider load", async () => {
    const pending = deferred<PiAuthListResult>();
    const list = vi
      .fn()
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValue({ providers: [provider] });
    const operations = createPiAuthDialogOperations({ list, login: vi.fn(), logout: vi.fn() });
    const obsolete = vi.fn();
    const active = vi.fn();
    operations.loadProviders("login", null, obsolete)();
    operations.loadProviders("login", " SYNTHETIC PROVIDER ", active);
    operations.loadProviders("logout", provider.id, active);
    pending.resolve({ providers: [] });
    await pending.promise;
    expect(obsolete).not.toHaveBeenCalled();
    const loaded = {
      status: "loaded",
      providers: [provider],
      selection: { kind: "match", provider },
    };
    expect(active.mock.calls).toEqual([
      [{ ...loaded, step: "method" }],
      [{ ...loaded, step: "provider" }],
    ]);
  });

  it.each([
    ["login", "success", "done"],
    ["login", "non-ok", "secret"],
    ["login", "rejection", "secret"],
    ["logout", "success", "done"],
    ["logout", "non-ok", "provider"],
    ["logout", "rejection", "provider"],
  ] as const)("settles one-shot %s / %s", async (mode, outcome, step) => {
    const error = new Error("Synthetic request failed");
    const message = "Synthetic result";
    const updatedProviders = outcome === "success" ? [provider] : [];
    const port = vi.fn().mockResolvedValue({
      ok: outcome === "success",
      message,
      events: [{ type: "info", message: "Synthetic event" }],
      providers: updatedProviders,
    });
    if (outcome === "rejection") port.mockRejectedValueOnce(error);
    const operations = createPiAuthDialogOperations({ list: vi.fn(), login: port, logout: port });
    const clearSecret = mode === "login";
    const result = await (clearSecret
      ? operations.login(provider.id, " synthetic key ")
      : operations.logout(provider.id));
    expect(port).toHaveBeenCalledExactlyOnceWith(
      clearSecret
        ? { providerId: provider.id, method: "api_key", secret: " synthetic key " }
        : provider.id,
    );
    expect(result).toEqual(
      outcome === "rejection"
        ? { status: "failed", step, error, clearSecret }
        : {
            status: "settled",
            step,
            message,
            events: ["info: Synthetic event"],
            providers: updatedProviders.length ? updatedProviders : null,
            clearSecret,
          },
    );
  });
});
