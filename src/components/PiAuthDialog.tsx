import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  listenPiAuthEvents,
  piAuthCancelOperation,
  piAuthListProviders,
  piAuthLogin,
  piAuthLogout,
  piAuthRespondPrompt,
  piAuthStartLogin,
  type PiAuthLiveEvent,
  type PiAuthMethodType,
  type PiAuthPromptRequest,
  type PiAuthProviderOption,
} from "../services/piAuth";
import { formatError } from "../lib/format";

type PiAuthDialogProps = {
  mode: "login" | "logout";
  providerRef?: string | null;
  onClose: () => void;
  onComplete: (message: string) => void;
};

type AuthStep = "loading" | "provider" | "method" | "secret" | "running" | "done";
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

type DeviceCodeState = {
  userCode: string;
  verificationUri: string;
  expiresInSeconds?: number | null;
  intervalSeconds?: number | null;
};

function safeEventSummary(event: Record<string, unknown>): string {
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

function methodLabel(method: { type: PiAuthMethodType; label: string; interactive: boolean }) {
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

function isInteractiveLoginMethod(method: PiAuthMethodOption): method is InteractiveLoginMethod {
  return method.interactive && (method.type === "oauth" || method.type === "api_key");
}

function buildLoginMethodGroups(providers: PiAuthProviderOption[]): LoginMethodGroup[] {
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

function methodDescription(methodType: InteractiveLoginMethodType): string {
  return LOGIN_GROUP_COPY[methodType].methodDescription;
}

function matchesProviderRef(provider: PiAuthProviderOption, providerRef: string): boolean {
  const ref = providerRef.trim().toLowerCase();
  return provider.id.toLowerCase() === ref || provider.name.toLowerCase() === ref;
}

function newOperationId(providerId: string): string {
  const random =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `pi-auth-${providerId.replace(/[^a-zA-Z0-9_-]/g, "-")}-${random}`;
}

function promptInputType(prompt: PiAuthPromptRequest): "password" | "text" {
  return prompt.type === "secret" ? "password" : "text";
}

function promptSubmitLabel(prompt: PiAuthPromptRequest): string {
  if (prompt.type === "select") return "Choose";
  if (prompt.type === "manual_code") return "Send code to Pi";
  if (prompt.type === "secret") return "Send secret to Pi";
  return "Send response to Pi";
}

export function PiAuthDialog({ mode, providerRef, onClose, onComplete }: PiAuthDialogProps) {
  const [providers, setProviders] = useState<PiAuthProviderOption[]>([]);
  const [step, setStep] = useState<AuthStep>("loading");
  const [selectedProvider, setSelectedProvider] = useState<PiAuthProviderOption | null>(null);
  const [selectedMethod, setSelectedMethod] = useState<"oauth" | "api_key" | null>(null);
  const [secret, setSecret] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [events, setEvents] = useState<string[]>([]);
  const [currentPrompt, setCurrentPrompt] = useState<PiAuthPromptRequest | null>(null);
  const [promptValue, setPromptValue] = useState("");
  const [authUrl, setAuthUrl] = useState<string | null>(null);
  const [deviceCode, setDeviceCode] = useState<DeviceCodeState | null>(null);
  const operationIdRef = useRef<string | null>(null);
  const unlistenRef = useRef<(() => void) | null>(null);

  const stopAuthListener = () => {
    unlistenRef.current?.();
    unlistenRef.current = null;
  };

  const resetLiveState = () => {
    setCurrentPrompt(null);
    setPromptValue("");
    setAuthUrl(null);
    setDeviceCode(null);
  };

  useEffect(() => {
    let cancelled = false;
    void piAuthListProviders()
      .then((result) => {
        if (cancelled) return;
        setProviders(result.providers);
        if (providerRef?.trim()) {
          const matches = result.providers.filter((provider) =>
            matchesProviderRef(provider, providerRef),
          );
          if (matches.length === 1) {
            setSelectedProvider(matches[0]);
            setStep(mode === "logout" ? "provider" : "method");
            return;
          }
          setMessage(
            matches.length > 1
              ? `Multiple providers match “${providerRef}”. Choose one below.`
              : `No provider matched “${providerRef}”. Choose a provider below.`,
          );
        }
        setStep("provider");
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setMessage(formatError(error, "load Pi auth providers"));
          setStep("provider");
        }
      });
    return () => {
      cancelled = true;
      const operationId = operationIdRef.current;
      if (operationId) void piAuthCancelOperation(operationId).catch(() => undefined);
      operationIdRef.current = null;
      stopAuthListener();
    };
  }, [mode, providerRef]);

  const logoutProviders = useMemo(
    () => providers.filter((provider) => provider.storedCredential),
    [providers],
  );

  const loginMethodGroups = useMemo(
    () => (mode === "login" ? buildLoginMethodGroups(providers) : []),
    [mode, providers],
  );
  const ambientOnlyProviders = useMemo(
    () => providers.filter((provider) => !provider.methods.some(isInteractiveLoginMethod)),
    [providers],
  );
  const loginMethods = selectedProvider?.methods.filter(isInteractiveLoginMethod) ?? [];
  const selectedProviderMethodGroups = useMemo(
    () => (selectedProvider ? buildLoginMethodGroups([selectedProvider]) : []),
    [selectedProvider],
  );

  const finishLiveOperation = () => {
    operationIdRef.current = null;
    stopAuthListener();
    resetLiveState();
  };

  const applyLiveEvent = (event: PiAuthLiveEvent, provider: PiAuthProviderOption) => {
    setEvents((items) => [...items.slice(-8), safeEventSummary(event as Record<string, unknown>)]);
    if (event.type === "prompt") {
      setCurrentPrompt(event.prompt);
      setPromptValue("");
      setMessage(
        event.prompt.message || `Pi needs ${event.prompt.type} input for ${provider.name}.`,
      );
      return;
    }
    if (event.type === "auth_url" || event.type === "auth") {
      setCurrentPrompt(null);
      setAuthUrl(event.url);
      setMessage(
        event.instructions ||
          event.message ||
          "Open the provider sign-in URL, then return here for any Pi prompt.",
      );
      return;
    }
    if (event.type === "device_code" || event.type === "deviceCode") {
      setCurrentPrompt(null);
      setDeviceCode({
        userCode: event.userCode,
        verificationUri: event.verificationUri,
        expiresInSeconds: event.expiresInSeconds,
        intervalSeconds: event.intervalSeconds,
      });
      setMessage(
        event.message || "Enter this device code with the provider, then wait for Pi to finish.",
      );
      return;
    }
    if (event.type === "complete") {
      finishLiveOperation();
      setMessage(event.result.message);
      if (event.result.providers.length) setProviders(event.result.providers);
      setStep("done");
      onComplete(event.result.message);
      return;
    }
    if (event.type === "failed" || event.type === "timeout" || event.type === "cancelled") {
      finishLiveOperation();
      setMessage(
        event.message || (event.type === "cancelled" ? "Login cancelled." : "Pi login failed."),
      );
      setStep(selectedMethod === "api_key" ? "secret" : "method");
      return;
    }
    if (event.message) setMessage(event.message);
  };

  const runLiveLogin = async (provider: PiAuthProviderOption, method: "oauth" | "api_key") => {
    const operationId = newOperationId(provider.id);
    operationIdRef.current = operationId;
    resetLiveState();
    setStep("running");
    setMessage(method === "oauth" ? "Starting provider sign-in…" : "Saving API key through Pi…");
    setEvents([]);
    try {
      const unlisten = await listenPiAuthEvents((envelope) => {
        if (envelope.operationId !== operationIdRef.current) return;
        applyLiveEvent(envelope.event, provider);
      });
      unlistenRef.current = unlisten;
      await piAuthStartLogin({ providerId: provider.id, method, operationId });
    } catch (error) {
      finishLiveOperation();
      setMessage(formatError(error, "start Pi login"));
      setStep(method === "api_key" ? "secret" : "method");
    }
  };

  const runLogin = async (
    provider: PiAuthProviderOption,
    method: "oauth" | "api_key",
    value = "",
  ) => {
    if (method === "oauth") {
      await runLiveLogin(provider, method);
      return;
    }
    setStep("running");
    setMessage("Saving API key through Pi…");
    setEvents([]);
    try {
      const result = await piAuthLogin({ providerId: provider.id, method, secret: value || null });
      setEvents(result.events.map((event) => safeEventSummary(event)));
      setMessage(result.message);
      if (result.providers.length) setProviders(result.providers);
      if (result.ok) {
        setStep("done");
        onComplete(result.message);
      } else {
        setStep("secret");
      }
    } catch (error) {
      setMessage(formatError(error, "run Pi login"));
      setStep("secret");
    } finally {
      setSecret("");
    }
  };

  const runLogout = async (provider: PiAuthProviderOption) => {
    setStep("running");
    setMessage("Removing saved Pi credentials…");
    setEvents([]);
    try {
      const result = await piAuthLogout(provider.id);
      setEvents(result.events.map((event) => safeEventSummary(event)));
      setMessage(result.message);
      if (result.providers.length) setProviders(result.providers);
      if (result.ok) {
        setStep("done");
        onComplete(result.message);
      } else {
        setStep("provider");
      }
    } catch (error) {
      setMessage(formatError(error, "run Pi logout"));
      setStep("provider");
    }
  };

  const submitPromptResponse = async (prompt: PiAuthPromptRequest, value: string) => {
    const operationId = operationIdRef.current;
    if (!operationId) return;
    setMessage("Sending response to Pi…");
    try {
      await piAuthRespondPrompt({ operationId, promptId: prompt.id, value });
      setPromptValue("");
      setCurrentPrompt(null);
      setMessage("Waiting for Pi auth to continue…");
    } catch (error) {
      setMessage(formatError(error, "send Pi auth prompt response"));
    }
  };

  const cancelLiveAuth = () => {
    const operationId = operationIdRef.current;
    if (!operationId) {
      onClose();
      return;
    }
    operationIdRef.current = null;
    void piAuthCancelOperation(operationId).catch(() => undefined);
    stopAuthListener();
    resetLiveState();
    setMessage("Login cancelled.");
    setStep("method");
  };

  const handleClose = () => {
    if (step === "running" && operationIdRef.current) {
      cancelLiveAuth();
      return;
    }
    onClose();
  };

  return (
    <div className="modal-backdrop pi-auth-backdrop" role="presentation">
      <section
        className="modal-card pi-auth-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={mode === "login" ? "Pi login" : "Pi logout"}
      >
        <header className="modal-header">
          <div>
            <div className="modal-eyebrow">Pi auth</div>
            <h3>{mode === "login" ? "Login to a Pi provider" : "Logout saved Pi credentials"}</h3>
            <p>
              {mode === "login"
                ? "Use Pi-owned provider metadata and credential storage from inside Pivan. Secrets are passed only to the Pi auth bridge and are never echoed."
                : "Remove credentials saved by Pi login. Environment variables and models.json configuration are unchanged."}
            </p>
          </div>
          <button
            type="button"
            className="modal-close"
            onClick={handleClose}
            aria-label="Close Pi auth dialog"
          >
            ×
          </button>
        </header>

        {message ? <div className="workspace-setup-message">{message}</div> : null}
        {events.length ? (
          <ul className="pi-auth-events" aria-label="Pi auth events">
            {events.map((event, index) => (
              <li key={`${event}-${index}`}>{event}</li>
            ))}
          </ul>
        ) : null}

        {step === "loading" || step === "running" ? (
          <div className="workspace-setup-message">
            {step === "loading" ? "Loading Pi providers…" : "Pi auth bridge is running…"}
          </div>
        ) : null}

        {authUrl ? (
          <div className="workspace-setup-message">
            <a href={authUrl} target="_blank" rel="noreferrer">
              Open provider sign-in
            </a>
          </div>
        ) : null}

        {deviceCode ? (
          <div className="workspace-setup-message pi-auth-device-code">
            <div>Verification URL: {deviceCode.verificationUri}</div>
            <div>
              Code: <strong>{deviceCode.userCode}</strong>
            </div>
            {deviceCode.expiresInSeconds ? (
              <small>Expires in {deviceCode.expiresInSeconds} seconds.</small>
            ) : null}
          </div>
        ) : null}

        {currentPrompt ? (
          <div className="pi-auth-method-list" aria-label="Pi auth prompt">
            <h4>{currentPrompt.message}</h4>
            {currentPrompt.type === "select" ? (
              (currentPrompt.options ?? []).map((option) => (
                <button
                  key={option.id}
                  type="button"
                  className="pi-auth-provider-option"
                  onClick={() => void submitPromptResponse(currentPrompt, option.id)}
                >
                  <span>{option.label}</span>
                  {option.description ? <small>{option.description}</small> : null}
                </button>
              ))
            ) : (
              <form
                className="pi-auth-secret-form"
                onSubmit={(event: FormEvent) => {
                  event.preventDefault();
                  if (promptValue.trim()) void submitPromptResponse(currentPrompt, promptValue);
                }}
              >
                <label>
                  <span>{currentPrompt.type === "secret" ? "Secret response" : "Response"}</span>
                  <input
                    className="modal-input"
                    type={promptInputType(currentPrompt)}
                    value={promptValue}
                    onChange={(event) => setPromptValue(event.target.value)}
                    autoComplete="off"
                    placeholder={currentPrompt.placeholder ?? "Enter response"}
                  />
                </label>
                <button type="submit" className="primary-button" disabled={!promptValue.trim()}>
                  {promptSubmitLabel(currentPrompt)}
                </button>
              </form>
            )}
          </div>
        ) : null}

        {mode === "logout" && step === "provider" ? (
          <div className="pi-auth-provider-list">
            {logoutProviders.length === 0 ? (
              <div className="workspace-setup-message">
                No saved Pi login credentials were found. Ambient environment credentials and
                models.json provider config are not removed by /logout.
              </div>
            ) : null}
            {logoutProviders.map((provider) => (
              <button
                key={provider.id}
                type="button"
                className="pi-auth-provider-option"
                onClick={() => void runLogout(provider)}
              >
                <span>{provider.name}</span>
                <small>{provider.sourceLabel ?? "stored credential"}</small>
              </button>
            ))}
          </div>
        ) : null}

        {mode === "login" && step === "provider" ? (
          <div className="pi-auth-provider-list">
            {loginMethodGroups.length === 0 && ambientOnlyProviders.length === 0 ? (
              <div className="workspace-setup-message">
                Pi did not report any login providers for this workspace.
              </div>
            ) : null}
            {loginMethodGroups.map((group) => (
              <section
                key={group.type}
                className="pi-auth-method-group"
                aria-labelledby={`pi-auth-provider-group-${group.type}`}
              >
                <h4 id={`pi-auth-provider-group-${group.type}`}>{group.title}</h4>
                <p>{group.description}</p>
                {group.entries.map(({ provider, method, methodIndex }) => (
                  <button
                    key={`${provider.id}-${method.type}-${methodIndex}`}
                    type="button"
                    className="pi-auth-provider-option"
                    onClick={() => {
                      setSelectedProvider(provider);
                      setSelectedMethod(method.type);
                      if (method.type === "api_key") {
                        setStep("secret");
                      } else {
                        void runLogin(provider, "oauth");
                      }
                    }}
                  >
                    <span>{provider.name}</span>
                    <small>
                      {methodLabel(method)} · {methodDescription(method.type)}
                    </small>
                  </button>
                ))}
              </section>
            ))}
            {ambientOnlyProviders.length ? (
              <section className="pi-auth-method-group" aria-labelledby="pi-auth-provider-ambient">
                <h4 id="pi-auth-provider-ambient">Ambient configuration</h4>
                <p>These providers rely on environment variables, local profiles, or config.</p>
                {ambientOnlyProviders.map((provider) => (
                  <button
                    key={provider.id}
                    type="button"
                    className="pi-auth-provider-option"
                    onClick={() => {
                      setSelectedProvider(provider);
                      setStep("method");
                    }}
                  >
                    <span>{provider.name}</span>
                    <small>
                      {provider.methods.map(methodLabel).join(" · ") ||
                        "Ambient configuration only"}
                    </small>
                  </button>
                ))}
              </section>
            ) : null}
          </div>
        ) : null}

        {mode === "login" && step === "method" && selectedProvider ? (
          <div className="pi-auth-method-list">
            <h4>{selectedProvider.name}</h4>
            {loginMethods.length === 0 ? (
              <div className="workspace-setup-message warning">
                This provider is configured through ambient credentials such as environment
                variables, local profiles, or provider config. Pi did not expose an interactive
                login method.
              </div>
            ) : null}
            {selectedProviderMethodGroups.map((group) => (
              <section
                key={group.type}
                className="pi-auth-method-group"
                aria-labelledby={`pi-auth-selected-group-${group.type}`}
              >
                <h5 id={`pi-auth-selected-group-${group.type}`}>{group.title}</h5>
                {group.entries.map(({ method, methodIndex }) => (
                  <button
                    key={`${selectedProvider.id}-${method.type}-${methodIndex}`}
                    type="button"
                    className="pi-auth-provider-option"
                    onClick={() => {
                      setSelectedMethod(method.type);
                      if (method.type === "api_key") {
                        setStep("secret");
                      } else {
                        void runLogin(selectedProvider, "oauth");
                      }
                    }}
                  >
                    <span>{methodLabel(method)}</span>
                    <small>{methodDescription(method.type)}</small>
                  </button>
                ))}
              </section>
            ))}
          </div>
        ) : null}

        {mode === "login" &&
        step === "secret" &&
        selectedProvider &&
        selectedMethod === "api_key" ? (
          <form
            className="pi-auth-secret-form"
            onSubmit={(event) => {
              event.preventDefault();
              if (secret.trim()) void runLogin(selectedProvider, "api_key", secret);
            }}
          >
            <label>
              <span>API key for {selectedProvider.name}</span>
              <input
                className="modal-input"
                type="password"
                value={secret}
                onChange={(event) => setSecret(event.target.value)}
                autoComplete="off"
                placeholder="Paste API key"
              />
            </label>
            <button type="submit" className="primary-button" disabled={!secret.trim()}>
              Save with Pi
            </button>
          </form>
        ) : null}

        <footer className="modal-actions">
          {step === "done" ? (
            <button type="button" className="primary-button" onClick={onClose}>
              Done
            </button>
          ) : null}
          {step === "running" ? (
            <button type="button" className="secondary-button" onClick={cancelLiveAuth}>
              Cancel login
            </button>
          ) : null}
          {step !== "running" ? (
            <button type="button" className="secondary-button" onClick={onClose}>
              Cancel
            </button>
          ) : null}
        </footer>
      </section>
    </div>
  );
}
