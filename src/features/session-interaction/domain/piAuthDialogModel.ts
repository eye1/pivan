import type { PiAuthMethodType, PiAuthPromptRequest, PiAuthProviderOption } from "./authTypes";

type InteractiveLoginMethodType = Extract<PiAuthMethodType, "oauth" | "api_key">;
type PiAuthMethodOption = PiAuthProviderOption["methods"][number];
type InteractiveLoginMethod = PiAuthMethodOption & { type: InteractiveLoginMethodType };
type LoginMethodGroup = {
  type: InteractiveLoginMethodType;
  title: string;
  description: string;
  entries: Array<{
    provider: PiAuthProviderOption;
    method: InteractiveLoginMethod;
    methodIndex: number;
  }>;
};

export function safeEventSummary(event: Record<string, unknown>): string {
  const type = typeof event.type === "string" ? event.type : "auth";
  const message = typeof event.message === "string" ? event.message : null;
  if (message) return `${type}: ${message}`;
  if ((type === "auth_url" || type === "auth") && typeof event.url === "string")
    return "auth_url: browser sign-in is ready";
  if (type === "device_code" || type === "deviceCode")
    return "device_code: provider verification code shown";
  if (type === "prompt") {
    const prompt = event.prompt as { type?: string } | undefined;
    return `prompt: ${String(prompt?.type ?? event.promptType ?? "input")}`;
  }
  return type;
}

export function methodLabel(method: PiAuthMethodOption) {
  if (method.type === "oauth") return method.label || "OAuth / subscription";
  if (method.type === "api_key") return method.label || "API key";
  return method.label || "Ambient configuration";
}

const LOGIN_GROUP_COPY: Record<
  InteractiveLoginMethodType,
  { title: string; description: string; methodDescription: string }
> = {
  oauth: {
    title: "Subscription / account sign-in",
    description: "Use a browser or device-code flow owned by Pi.",
    methodDescription: "Browser/device sign-in through Pi",
  },
  api_key: {
    title: "API key login",
    description: "Paste a provider API key into Pi's masked credential flow.",
    methodDescription: "Masked API key entry",
  },
};

export function isInteractiveLoginMethod(
  method: PiAuthMethodOption,
): method is InteractiveLoginMethod {
  return method.interactive && (method.type === "oauth" || method.type === "api_key");
}

export function buildLoginMethodGroups(providers: PiAuthProviderOption[]): LoginMethodGroup[] {
  const entriesByType: Record<InteractiveLoginMethodType, LoginMethodGroup["entries"]> = {
    oauth: [],
    api_key: [],
  };

  providers.forEach((provider) => {
    provider.methods.forEach((method, methodIndex) => {
      if (!isInteractiveLoginMethod(method)) return;
      entriesByType[method.type].push({ provider, method, methodIndex });
    });
  });

  return (["oauth", "api_key"] as const)
    .map((type) => ({
      type,
      title: LOGIN_GROUP_COPY[type].title,
      description: LOGIN_GROUP_COPY[type].description,
      entries: entriesByType[type],
    }))
    .filter((group) => group.entries.length > 0);
}

export function methodDescription(methodType: InteractiveLoginMethodType): string {
  return LOGIN_GROUP_COPY[methodType].methodDescription;
}

export function resolveProviderRef(
  providers: PiAuthProviderOption[],
  providerRef?: string | null,
): { kind: "match"; provider: PiAuthProviderOption } | { kind: "chooser"; message: string | null } {
  const ref = providerRef?.trim().toLowerCase();
  if (!ref) return { kind: "chooser", message: null };
  const matches = providers.filter(
    (provider) => provider.id.toLowerCase() === ref || provider.name.toLowerCase() === ref,
  );
  if (matches.length === 1) return { kind: "match", provider: matches[0] };
  return {
    kind: "chooser",
    message:
      matches.length > 1
        ? `Multiple providers match “${providerRef}”. Choose one below.`
        : `No provider matched “${providerRef}”. Choose a provider below.`,
  };
}

export function promptInputType(prompt: PiAuthPromptRequest): "password" | "text" {
  return prompt.type === "secret" ? "password" : "text";
}

export function promptSubmitLabel(prompt: PiAuthPromptRequest): string {
  if (prompt.type === "select") return "Choose";
  if (prompt.type === "manual_code") return "Send code to Pi";
  if (prompt.type === "secret") return "Send secret to Pi";
  return "Send response to Pi";
}
