import { invoke } from "@tauri-apps/api/core";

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

export function piAuthLogout(providerId: string): Promise<PiAuthOperationResult> {
  return invoke<PiAuthOperationResult>("pi_auth_logout", { providerId });
}
