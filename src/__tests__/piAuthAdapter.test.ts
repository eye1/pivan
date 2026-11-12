import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  listenPiAuthEvents,
  piAuthCancelOperation,
  piAuthLogin,
  piAuthLogout,
  piAuthRespondPrompt,
  piAuthStartLogin,
} from "../features/session-interaction/adapters/piAuth";

import { modelChoices } from "../features/session-interaction/adapters/modelChoices";
afterEach(() => vi.restoreAllMocks());

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(invoke).mockResolvedValue(undefined);
});

it("preserves native live-auth start/cancel/prompt command payloads and errors", async () => {
  const request = {
    operationId: "synthetic-operation",
    providerId: "synthetic-provider",
    method: "oauth" as const,
  };
  await piAuthStartLogin(request);
  expect(invoke).toHaveBeenLastCalledWith("pi_auth_start_login", { ...request, secret: null });
  await piAuthRespondPrompt({
    operationId: request.operationId,
    promptId: "p",
    value: "synthetic-response",
  });
  expect(invoke).toHaveBeenLastCalledWith("pi_auth_respond_prompt", {
    operationId: request.operationId,
    promptId: "p",
    value: "synthetic-response",
  });
  const error = new Error("synthetic rejection");
  vi.mocked(invoke).mockRejectedValueOnce(error);
  await expect(piAuthCancelOperation(request.operationId)).rejects.toBe(error);
  expect(invoke).toHaveBeenLastCalledWith("pi_auth_cancel_operation", {
    operationId: request.operationId,
  });
});

it("preserves one-shot credential transport without adding persistence or diagnostics", async () => {
  await piAuthLogin({ providerId: "synthetic", method: "api_key", secret: "synthetic-test-value" });
  expect(invoke).toHaveBeenLastCalledWith("pi_auth_login", {
    providerId: "synthetic",
    method: "api_key",
    secret: "synthetic-test-value",
  });
  await piAuthLogout("synthetic");
  expect(invoke).toHaveBeenLastCalledWith("pi_auth_logout", { providerId: "synthetic" });
});

it("discards access-derived choices on successful or failed mutations and terminal live uncertainty", async () => {
  const invalidate = vi.spyOn(modelChoices, "invalidate");
  await piAuthLogout("synthetic");
  vi.mocked(invoke).mockRejectedValueOnce(new Error("Synthetic failure"));
  await expect(piAuthLogin({ providerId: "synthetic", method: "oauth" })).rejects.toThrow(
    "Synthetic failure",
  );
  expect(invalidate).toHaveBeenCalledTimes(2);
  await listenPiAuthEvents(vi.fn());
  const receive = vi.mocked(listen).mock.calls[0][1];
  for (const type of ["progress", "complete", "failed", "cancelled", "timeout"]) {
    receive({
      event: "pi-auth-event",
      id: 1,
      payload: { operationId: "synthetic", event: { type } },
    });
  }
  expect(invalidate).toHaveBeenCalledTimes(6);
});

it("unwraps native auth event payloads and returns the native listener cleanup", async () => {
  const release = vi.fn();
  vi.mocked(listen).mockResolvedValueOnce(release);
  const receive = vi.fn();
  expect(await listenPiAuthEvents(receive)).toBe(release);
  expect(listen).toHaveBeenCalledWith("pi-auth-event", expect.any(Function));
  const envelope = {
    operationId: "synthetic-operation",
    event: { type: "progress", message: "Waiting" },
  };
  vi.mocked(listen).mock.calls[0][1]({ event: "pi-auth-event", id: 1, payload: envelope });
  expect(receive).toHaveBeenCalledExactlyOnceWith(envelope);
});
