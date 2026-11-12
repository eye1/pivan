import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

import { modelChoices } from "./modelChoices";

const PI_AUTH_EVENT_NAME = "pi-auth-event";

import type {
  PiAuthListResult,
  PiAuthOperationResult,
  PiAuthEventEnvelope,
  PiAuthStartResult,
} from "../domain/authTypes";
export type {
  PiAuthProviderOption,
  PiAuthListResult,
  PiAuthOperationResult,
  PiAuthPromptRequest,
  PiAuthLiveEvent,
  PiAuthEventEnvelope,
  PiAuthStartResult,
} from "../domain/authTypes";

export function piAuthListProviders(): Promise<PiAuthListResult> {
  return invoke<PiAuthListResult>("pi_auth_list_providers");
}

export function piAuthLogin(options: {
  providerId: string;
  method: "oauth" | "api_key";
  secret?: string | null;
}): Promise<PiAuthOperationResult> {
  return invoke<PiAuthOperationResult>("pi_auth_login", {
    providerId: options.providerId,
    method: options.method,
    secret: options.secret ?? null,
  }).finally(() => modelChoices.invalidate());
}

export function piAuthStartLogin(options: {
  operationId: string;
  providerId: string;
  method: "oauth" | "api_key";
  secret?: string | null;
}): Promise<PiAuthStartResult> {
  return invoke<PiAuthStartResult>("pi_auth_start_login", {
    operationId: options.operationId,
    providerId: options.providerId,
    method: options.method,
    secret: options.secret ?? null,
  });
}

export function piAuthRespondPrompt(options: {
  operationId: string;
  promptId: string;
  value: string;
}): Promise<void> {
  return invoke<void>("pi_auth_respond_prompt", {
    operationId: options.operationId,
    promptId: options.promptId,
    value: options.value,
  });
}

export function piAuthCancelOperation(operationId: string): Promise<void> {
  return invoke<void>("pi_auth_cancel_operation", { operationId });
}

export function listenPiAuthEvents(
  handler: (event: PiAuthEventEnvelope) => void,
): Promise<UnlistenFn> {
  return listen<PiAuthEventEnvelope>(PI_AUTH_EVENT_NAME, (event) => {
    if (["complete", "failed", "cancelled", "timeout"].includes(event.payload.event.type))
      modelChoices.invalidate();
    handler(event.payload);
  });
}

export function piAuthLogout(providerId: string): Promise<PiAuthOperationResult> {
  return invoke<PiAuthOperationResult>("pi_auth_logout", { providerId }).finally(() =>
    modelChoices.invalidate(),
  );
}
