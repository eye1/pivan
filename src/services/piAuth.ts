import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

const PI_AUTH_EVENT_NAME = "pi-auth-event";

export type PiAuthMethodType = "oauth" | "api_key" | "ambient";

export type PiAuthProviderOption = {
  id: string;
  name: string;
  methods: Array<{ type: PiAuthMethodType; label: string; interactive: boolean }>;
  status: "configured" | "missing" | "ambient" | "unknown";
  sourceLabel?: string | null;
  storedCredential: boolean;
};

export type PiAuthListResult = {
  providers: PiAuthProviderOption[];
};

export type PiAuthOperationResult = {
  ok: boolean;
  providerId?: string | null;
  providerName?: string | null;
  message: string;
  events: Array<Record<string, unknown>>;
  providers: PiAuthProviderOption[];
};

export type PiAuthPromptRequest = {
  id: string;
  type: "select" | "text" | "manual_code" | "secret";
  message: string;
  options?: Array<{ id: string; label: string; description?: string | null }>;
  placeholder?: string | null;
};

export type PiAuthLiveEvent =
  | { type: "info" | "progress"; message?: string }
  | { type: "auth_url" | "auth"; url: string; instructions?: string | null; message?: string }
  | {
      type: "device_code" | "deviceCode";
      userCode: string;
      verificationUri: string;
      expiresInSeconds?: number | null;
      intervalSeconds?: number | null;
      message?: string;
    }
  | { type: "prompt"; prompt: PiAuthPromptRequest }
  | { type: "complete"; result: PiAuthOperationResult }
  | { type: "failed" | "cancelled" | "timeout"; message?: string };

export type PiAuthEventEnvelope = {
  operationId: string;
  event: PiAuthLiveEvent;
};

export type PiAuthStartResult = {
  operationId: string;
};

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
  });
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
  return listen<PiAuthEventEnvelope>(PI_AUTH_EVENT_NAME, (event) => handler(event.payload));
}

export function piAuthLogout(providerId: string): Promise<PiAuthOperationResult> {
  return invoke<PiAuthOperationResult>("pi_auth_logout", { providerId });
}
