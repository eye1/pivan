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
