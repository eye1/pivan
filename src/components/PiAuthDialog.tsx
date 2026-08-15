import { useEffect, useMemo, useState } from "react";
import {
  piAuthListProviders,
  piAuthLogin,
  piAuthLogout,
  type PiAuthMethodType,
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

function safeEventSummary(event: Record<string, unknown>): string {
  const type = typeof event.type === "string" ? event.type : "auth";
  const message = typeof event.message === "string" ? event.message : null;
  if (message) return `${type}: ${message}`;
  if (type === "auth_url" && typeof event.url === "string")
    return "auth_url: browser sign-in opened";
  if (type === "device_code") return "device_code: provider verification code shown";
  if (type === "prompt") return `prompt: ${String(event.promptType ?? "input")}`;
  return type;
}

function methodLabel(method: { type: PiAuthMethodType; label: string; interactive: boolean }) {
  if (method.type === "oauth") return method.label || "OAuth / subscription";
  if (method.type === "api_key") return method.label || "API key";
  return method.label || "Ambient configuration";
}

function matchesProviderRef(provider: PiAuthProviderOption, providerRef: string): boolean {
  const ref = providerRef.trim().toLowerCase();
  return provider.id.toLowerCase() === ref || provider.name.toLowerCase() === ref;
}

export function PiAuthDialog({ mode, providerRef, onClose, onComplete }: PiAuthDialogProps) {
  const [providers, setProviders] = useState<PiAuthProviderOption[]>([]);
  const [step, setStep] = useState<AuthStep>("loading");
  const [selectedProvider, setSelectedProvider] = useState<PiAuthProviderOption | null>(null);
  const [selectedMethod, setSelectedMethod] = useState<"oauth" | "api_key" | null>(null);
  const [secret, setSecret] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [events, setEvents] = useState<string[]>([]);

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
    };
  }, [mode, providerRef]);

  const logoutProviders = useMemo(
    () => providers.filter((provider) => provider.storedCredential),
    [providers],
  );

  const loginMethods = selectedProvider?.methods.filter((method) => method.interactive) ?? [];

  const runLogin = async (
    provider: PiAuthProviderOption,
    method: "oauth" | "api_key",
    value = "",
  ) => {
    setStep("running");
    setMessage(method === "oauth" ? "Starting provider sign-in…" : "Saving API key through Pi…");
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
        setStep(method === "api_key" ? "secret" : "method");
      }
    } catch (error) {
      setMessage(formatError(error, "run Pi login"));
      setStep(method === "api_key" ? "secret" : "method");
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
            onClick={onClose}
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
            {providers.map((provider) => (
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
                  {provider.methods.map(methodLabel).join(" · ") || "Ambient configuration only"}
                </small>
              </button>
            ))}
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
            {loginMethods.map((method) => (
              <button
                key={`${selectedProvider.id}-${method.type}`}
                type="button"
                className="pi-auth-provider-option"
                onClick={() => {
                  if (method.type === "api_key") {
                    setSelectedMethod("api_key");
                    setStep("secret");
                  } else if (method.type === "oauth") {
                    setSelectedMethod("oauth");
                    void runLogin(selectedProvider, "oauth");
                  }
                }}
              >
                <span>{methodLabel(method)}</span>
                <small>
                  {method.type === "oauth"
                    ? "Browser/device sign-in through Pi"
                    : "Masked API key entry"}
                </small>
              </button>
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
