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
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function setup() {
  const props: PiAuthDialogProps = { mode: "login", onClose: vi.fn(), onComplete: vi.fn() };
  return {
    ...renderHook((inputs) => usePiAuthDialogController(inputs), {
      initialProps: props,
      reactStrictMode: true,
    }),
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

describe("Pi auth dialog controller wiring", () => {
  it("cleans up a pending registration on StrictMode unmount", async () => {
    const subscription = deferred<() => void>();
    vi.mocked(auth.listenPiAuthEvents).mockReturnValueOnce(subscription.promise);
    const { result, props, unmount } = setup();
    await waitFor(() => expect(result.current.state.step).toBe("provider"));
    act(() => result.current.actions.selectMethod(provider, "oauth"));
    expect(result.current.state.step).toBe("running");
    expect(result.current.state.message).toBe("Starting provider sign-in…");
    unmount();
    expect(auth.piAuthCancelOperation).toHaveBeenCalledTimes(1);
    await act(async () => subscription.resolve(unlisten));
    expect(auth.piAuthStartLogin).not.toHaveBeenCalled();
    expect(unlisten).toHaveBeenCalledTimes(1);
    expect(props.onComplete).not.toHaveBeenCalled();
    expect(auth.piAuthLogin).not.toHaveBeenCalled();
    expect(auth.piAuthLogout).not.toHaveBeenCalled();
    expect(auth.piAuthRespondPrompt).not.toHaveBeenCalled();
  });

  it("returns to methods with the formatted start error", async () => {
    vi.mocked(auth.piAuthStartLogin).mockRejectedValueOnce(new Error("Synthetic start failure"));
    const { result } = setup();
    await start(result);
    await waitFor(() => expect(result.current.state.step).toBe("method"));
    expect(result.current.state.message).toContain("Synthetic start failure");
    expect(unlisten).toHaveBeenCalledTimes(1);
  });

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
      new Error("Synthetic cancel failure"),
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
    act(() => result.current.actions.close());
    expect(auth.piAuthCancelOperation).toHaveBeenCalledWith(operationId);
    expect(props.onClose).not.toHaveBeenCalled();
    expect(result.current.state.step).toBe("method");
    act(() => result.current.actions.close());
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it("closes one-shot work without live cancellation and clears the settled input", async () => {
    const login = deferred<auth.PiAuthOperationResult>();
    vi.mocked(auth.piAuthLogin).mockReturnValueOnce(login.promise);
    const storage = vi.spyOn(Storage.prototype, "setItem");
    try {
      const { result, props } = setup();
      await waitFor(() => expect(result.current.state.step).toBe("provider"));
      act(() => result.current.actions.selectMethod(provider, "api_key"));
      act(() => result.current.actions.changeSecret("synthetic key"));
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
    } finally {
      storage.mockRestore();
    }
  });
});
