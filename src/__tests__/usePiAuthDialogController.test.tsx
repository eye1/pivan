import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  usePiAuthDialogController,
  type PiAuthDialogProps,
} from "../features/session-interaction/hooks/usePiAuthDialogController";
import * as auth from "../features/session-interaction/adapters/piAuth";

vi.mock("../features/session-interaction/adapters/piAuth", () => ({
  piAuthListProviders: vi.fn(),
  piAuthLogin: vi.fn(),
  piAuthLogout: vi.fn(),
  piAuthStartLogin: vi.fn(),
  piAuthCancelOperation: vi.fn(),
  piAuthRespondPrompt: vi.fn(),
  listenPiAuthEvents: vi.fn(),
}));

const provider: auth.PiAuthProviderOption = {
  id: "synthetic-provider",
  name: "Synthetic Provider",
  status: "missing",
  storedCredential: false,
  methods: [
    { type: "oauth", label: "Account", interactive: true },
    { type: "api_key", label: "Key", interactive: true },
  ],
};
const operationResult: auth.PiAuthOperationResult = {
  ok: true,
  message: "Synthetic completion",
  providers: [],
  events: [],
};
let listener: (envelope: auth.PiAuthEventEnvelope) => void;
const unlisten = vi.fn();

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function setup(overrides: Partial<PiAuthDialogProps> = {}) {
  const props: PiAuthDialogProps = {
    mode: "login",
    onClose: vi.fn(),
    onComplete: vi.fn(),
    ...overrides,
  };
  return {
    ...renderHook((inputs) => usePiAuthDialogController(inputs), { initialProps: props }),
    props,
  };
}

async function start(result: ReturnType<typeof setup>["result"]) {
  await waitFor(() => expect(result.current.state.step).toBe("provider"));
  act(() => result.current.actions.selectMethod(provider, "oauth"));
  await waitFor(() => expect(auth.piAuthStartLogin).toHaveBeenCalled());
  return vi.mocked(auth.piAuthStartLogin).mock.calls[0][0].operationId;
}

function emit(operationId: string, event: auth.PiAuthLiveEvent) {
  act(() => listener({ operationId, event }));
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(auth.piAuthListProviders).mockResolvedValue({ providers: [provider] });
  vi.mocked(auth.listenPiAuthEvents).mockImplementation(async (handler) => {
    listener = handler;
    return unlisten;
  });
  vi.mocked(auth.piAuthStartLogin).mockResolvedValue({ operationId: "service-result" });
  vi.mocked(auth.piAuthCancelOperation).mockResolvedValue();
  vi.mocked(auth.piAuthRespondPrompt).mockResolvedValue();
});

describe("Pi auth dialog controller lifecycle", () => {
  it("waits for subscription before starting and keeps waiting through a delayed start", async () => {
    const subscription = deferred<() => void>();
    const started = deferred<auth.PiAuthStartResult>();
    vi.mocked(auth.listenPiAuthEvents).mockReturnValueOnce(subscription.promise);
    vi.mocked(auth.piAuthStartLogin).mockReturnValueOnce(started.promise);
    const { result } = setup();
    await waitFor(() => expect(result.current.state.step).toBe("provider"));
    act(() => result.current.actions.selectMethod(provider, "oauth"));
    expect(result.current.state.step).toBe("running");
    expect(auth.piAuthStartLogin).not.toHaveBeenCalled();
    await act(async () => subscription.resolve(unlisten));
    expect(auth.piAuthStartLogin).toHaveBeenCalledWith(
      expect.objectContaining({ providerId: provider.id, method: "oauth" }),
    );
    await act(async () => started.resolve({ operationId: "ignored-service-id" }));
    expect(result.current.state.step).toBe("running");
  });

  it.each(["cancel", "unmount"] as const)(
    "does not start login when %s happens before listener registration resolves",
    async (ending) => {
      const subscription = deferred<() => void>();
      vi.mocked(auth.listenPiAuthEvents).mockReturnValueOnce(subscription.promise);
      const { result, props, unmount } = setup();
      await waitFor(() => expect(result.current.state.step).toBe("provider"));
      act(() => result.current.actions.selectMethod(provider, "oauth"));
      expect(result.current.state.step).toBe("running");
      expect(auth.piAuthStartLogin).not.toHaveBeenCalled();

      if (ending === "cancel") act(() => result.current.actions.close());
      else unmount();
      expect(auth.piAuthCancelOperation).toHaveBeenCalledTimes(1);
      if (ending === "cancel") expect(result.current.state.step).toBe("method");

      await act(async () => subscription.resolve(unlisten));
      expect.soft(auth.piAuthStartLogin).not.toHaveBeenCalled();
      expect.soft(unlisten).toHaveBeenCalledTimes(1);
      expect(props.onComplete).not.toHaveBeenCalled();
      expect(auth.piAuthLogin).not.toHaveBeenCalled();
      expect(auth.piAuthLogout).not.toHaveBeenCalled();
      expect(auth.piAuthRespondPrompt).not.toHaveBeenCalled();
    },
  );

  it("returns to methods when subscribing fails without starting transport", async () => {
    vi.mocked(auth.listenPiAuthEvents).mockRejectedValueOnce(
      new Error("Synthetic listener failure"),
    );
    const { result } = setup();
    await waitFor(() => expect(result.current.state.step).toBe("provider"));
    act(() => result.current.actions.selectMethod(provider, "oauth"));
    await waitFor(() => expect(result.current.state.step).toBe("method"));
    expect(result.current.state.message).toContain("Synthetic listener failure");
    expect(auth.piAuthStartLogin).not.toHaveBeenCalled();
  });

  it("ignores a delayed provider load after inputs change", async () => {
    const initial = deferred<auth.PiAuthListResult>();
    vi.mocked(auth.piAuthListProviders).mockReturnValueOnce(initial.promise);
    const { result, rerender, props } = setup();
    rerender({ ...props, providerRef: " SYNTHETIC PROVIDER " });
    await waitFor(() => expect(result.current.state.step).toBe("method"));
    await act(async () => initial.resolve({ providers: [] }));
    expect(result.current.state.selectedProvider).toEqual(provider);
    expect(result.current.state.loginMethodGroups).toHaveLength(2);
    expect(auth.piAuthStartLogin).not.toHaveBeenCalled();
  });

  it.each(["unknown", "   ", "ambiguous"])(
    "keeps the chooser for %j provider references",
    async (providerRef) => {
      if (providerRef === "ambiguous")
        vi.mocked(auth.piAuthListProviders).mockResolvedValueOnce({
          providers: [
            { ...provider, name: "ambiguous" },
            { ...provider, id: "second", name: "ambiguous" },
          ],
        });
      const { result } = setup({ providerRef });
      await waitFor(() => expect(result.current.state.step).toBe("provider"));
      expect(result.current.state.selectedProvider).toBeNull();
      expect(result.current.state.message).toBe(
        providerRef === "   "
          ? null
          : providerRef === "unknown"
            ? "No provider matched “unknown”. Choose a provider below."
            : "Multiple providers match “ambiguous”. Choose one below.",
      );
    },
  );

  it("preserves auth/device aliases, prompt fallback, nine-entry history and complete semantics", async () => {
    const { result, props, unmount } = setup();
    const operationId = await start(result);
    emit("foreign", { type: "failed" });
    expect(result.current.state.step).toBe("running");
    const url = "https://example.test/authorize?state=synthetic%2Bvalue&challenge=unchanged";
    emit(operationId, { type: "auth", url });
    expect(result.current.state.authUrl).toBe(url);
    emit(operationId, {
      type: "deviceCode",
      userCode: "SYNTHETIC",
      verificationUri: "https://example.test/device",
      expiresInSeconds: 123,
      intervalSeconds: 5,
    });
    expect(result.current.state.deviceCode).toEqual({
      userCode: "SYNTHETIC",
      verificationUri: "https://example.test/device",
      expiresInSeconds: 123,
      intervalSeconds: 5,
    });
    emit(operationId, { type: "prompt", prompt: { id: "p", type: "secret", message: "" } });
    expect(result.current.state.message).toBe("Pi needs secret input for Synthetic Provider.");
    act(() => result.current.actions.changePromptValue("synthetic-value"));
    for (let index = 0; index < 12; index++)
      emit(operationId, { type: "progress", message: `Progress ${index}` });
    expect(result.current.state.events).toEqual(
      Array.from({ length: 9 }, (_, index) => `progress: Progress ${index + 3}`),
    );
    emit(operationId, { type: "complete", result: { ...operationResult, ok: false } });
    expect(result.current.state.step).toBe("done");
    expect(props.onComplete).toHaveBeenCalledExactlyOnceWith("Synthetic completion");
    expect(result.current.state.loginMethodGroups).toHaveLength(2);
    expect(result.current.state.currentPrompt).toBeNull();
    expect(result.current.state.promptValue).toBe("");
    expect(result.current.state.authUrl).toBeNull();
    expect(result.current.state.deviceCode).toBeNull();
    emit(operationId, { type: "complete", result: operationResult });
    expect(props.onComplete).toHaveBeenCalledTimes(1);
    unmount();
    expect(unlisten).toHaveBeenCalledTimes(1);
    expect(auth.piAuthCancelOperation).not.toHaveBeenCalled();
  });

  it("replaces provider facts on a nonempty complete result", async () => {
    const { result } = setup();
    const operationId = await start(result);
    const stored = { ...provider, storedCredential: true };
    emit(operationId, { type: "complete", result: { ...operationResult, providers: [stored] } });
    expect(result.current.state.logoutProviders).toEqual([stored]);
  });

  it("cleans up on input changes and ignores cancellation rejection", async () => {
    vi.mocked(auth.piAuthCancelOperation).mockRejectedValueOnce(
      new Error("Synthetic cancellation failure"),
    );
    const { result, props, rerender } = setup();
    const operationId = await start(result);
    rerender({ ...props, mode: "logout" });
    await waitFor(() => expect(result.current.state.step).toBe("provider"));
    expect(auth.piAuthCancelOperation).toHaveBeenCalledWith(operationId);
    expect(unlisten).toHaveBeenCalledTimes(1);
    emit(operationId, { type: "complete", result: operationResult });
    expect(props.onComplete).not.toHaveBeenCalled();
  });

  it("close cancels a live operation first, then closes the dialog on the next gesture", async () => {
    const { result, props } = setup();
    const operationId = await start(result);
    emit(operationId, {
      type: "prompt",
      prompt: {
        id: "p",
        type: "select",
        message: "Pick",
        options: [{ id: "option", label: "Option" }],
      },
    });
    const staleChoose = result.current.actions.choosePromptOption;
    act(() => result.current.actions.close());
    expect(auth.piAuthCancelOperation).toHaveBeenCalledWith(operationId);
    expect(props.onClose).not.toHaveBeenCalled();
    expect(result.current.state.step).toBe("method");
    act(() => staleChoose("option"));
    expect(auth.piAuthRespondPrompt).not.toHaveBeenCalled();
    act(() => result.current.actions.close());
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it("retains prompt input until delayed submission settles and resets on the next prompt", async () => {
    const response = deferred<void>();
    vi.mocked(auth.piAuthRespondPrompt).mockReturnValueOnce(response.promise);
    const { result } = setup();
    const operationId = await start(result);
    emit(operationId, { type: "prompt", prompt: { id: "p", type: "text", message: "Input" } });
    act(() => result.current.actions.changePromptValue("synthetic-value"));
    act(() => result.current.actions.submitPrompt());
    expect(result.current.state.promptValue).toBe("synthetic-value");
    expect(result.current.state.message).toBe("Sending response to Pi…");
    await act(async () => response.resolve());
    expect(result.current.state.promptValue).toBe("");
    expect(result.current.state.currentPrompt).toBeNull();
    emit(operationId, { type: "prompt", prompt: { id: "next", type: "text", message: "Next" } });
    expect(result.current.state.promptValue).toBe("");
  });

  it.each(["resolve", "reject"] as const)(
    "preserves a newer prompt and its input when an earlier response %ss",
    async (settlement) => {
      const response = deferred<void>();
      vi.mocked(auth.piAuthRespondPrompt).mockReturnValueOnce(response.promise);
      const { result } = setup();
      const operationId = await start(result);
      emit(operationId, {
        type: "prompt",
        prompt: { id: "first", type: "manual_code", message: "First code" },
      });
      act(() => result.current.actions.changePromptValue("fixture-code"));
      const staleSubmit = result.current.actions.submitPrompt;
      act(() => result.current.actions.submitPrompt());
      const next = { id: "next", type: "secret" as const, message: "Next secret" };
      emit(operationId, { type: "prompt", prompt: next });
      act(() => result.current.actions.changePromptValue("next-fixture-value"));
      await act(async () => {
        if (settlement === "resolve") response.resolve();
        else response.reject(new Error("Late fixture write failure"));
      });
      expect(result.current.state.currentPrompt).toEqual(next);
      expect(result.current.state.promptValue).toBe("next-fixture-value");
      expect(result.current.state.message).toBe("Next secret");
      act(() => staleSubmit());
      expect(auth.piAuthRespondPrompt).toHaveBeenCalledTimes(1);
      expect(auth.piAuthRespondPrompt).toHaveBeenCalledWith({
        operationId,
        promptId: "first",
        value: "fixture-code",
      });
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
    const response = deferred<void>();
    vi.mocked(auth.piAuthRespondPrompt).mockReturnValueOnce(response.promise);
    const { result, props } = setup();
    const operationId = await start(result);
    const prompt = { id: "prompt-1", type: "text" as const, message: "Original" };
    emit(operationId, { type: "prompt", prompt });
    act(() => result.current.actions.changePromptValue("fixture-response"));
    act(() => result.current.actions.submitPrompt());
    if (ending === "complete") emit(operationId, { type: "complete", result: operationResult });
    else if (ending === "failed") emit(operationId, { type: "failed", message: "Provider failed" });
    else {
      act(() => result.current.actions.close());
      if (ending === "replacement") {
        act(() => result.current.actions.selectMethod(provider, "oauth"));
        await waitFor(() => expect(auth.piAuthStartLogin).toHaveBeenCalledTimes(2));
        const replacementId = vi.mocked(auth.piAuthStartLogin).mock.calls[1][0].operationId;
        expect(replacementId).not.toBe(operationId);
        // Same prompt ID/object is not permission to settle an earlier operation.
        emit(replacementId, { type: "prompt", prompt });
        act(() => result.current.actions.changePromptValue("replacement-input"));
      }
    }
    const expected = result.current.state;
    await act(async () => {
      if (settlement === "resolve") response.resolve();
      else response.reject(new Error("Late fixture write failure"));
    });
    expect(result.current.state).toEqual(expected);
    expect(props.onComplete).toHaveBeenCalledTimes(ending === "complete" ? 1 : 0);
  });

  it("keeps the current prompt retryable when its response fails", async () => {
    const response = deferred<void>();
    vi.mocked(auth.piAuthRespondPrompt).mockReturnValueOnce(response.promise);
    const { result } = setup();
    const operationId = await start(result);
    const prompt = { id: "current", type: "secret" as const, message: "Secret" };
    emit(operationId, { type: "prompt", prompt });
    act(() => result.current.actions.changePromptValue("fixture-secret"));
    act(() => result.current.actions.submitPrompt());
    await act(async () => response.reject(new Error("Fixture write failed")));
    expect(result.current.state.currentPrompt).toEqual(prompt);
    expect(result.current.state.promptValue).toBe("fixture-secret");
    expect(result.current.state.message).toContain("Fixture write failed");
  });

  it("clears the API key on successful settlement and closes one-shot work without a live cancel", async () => {
    const login = deferred<auth.PiAuthOperationResult>();
    vi.mocked(auth.piAuthLogin).mockReturnValueOnce(login.promise);
    const storage = vi.spyOn(Storage.prototype, "setItem");
    const { result, props } = setup();
    await waitFor(() => expect(result.current.state.step).toBe("provider"));
    act(() => result.current.actions.selectMethod(provider, "api_key"));
    act(() => result.current.actions.changeSecret("synthetic-key"));
    act(() => result.current.actions.submitApiKey());
    expect(result.current.state.step).toBe("running");
    act(() => result.current.actions.close());
    expect(props.onClose).toHaveBeenCalledTimes(1);
    expect(auth.piAuthCancelOperation).not.toHaveBeenCalled();
    await act(async () => login.resolve(operationResult));
    expect(result.current.state.secret).toBe("");
    expect(result.current.state.step).toBe("done");
    expect(props.onComplete).toHaveBeenCalledExactlyOnceWith(operationResult.message);
    expect(storage).not.toHaveBeenCalled();
    storage.mockRestore();
  });
});
