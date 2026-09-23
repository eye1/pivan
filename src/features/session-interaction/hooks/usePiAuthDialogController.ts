import { useEffect, useMemo, useRef, useState } from "react";
import { createLiveAuthWorkflow } from "../application/liveAuth";
import {
  listenPiAuthEvents,
  piAuthCancelOperation,
  piAuthListProviders,
  piAuthLogin,
  piAuthLogout,
  piAuthRespondPrompt,
  piAuthStartLogin,
  type PiAuthLiveEvent,
  type PiAuthPromptRequest,
  type PiAuthProviderOption,
} from "../adapters/piAuth";
import { formatError } from "../../../lib/format";
import {
  buildLoginMethodGroups,
  isInteractiveLoginMethod,
  matchesProviderRef,
  safeEventSummary,
} from "../domain/piAuthDialogModel";

export type PiAuthDialogProps = {
  mode: "login" | "logout";
  providerRef?: string | null;
  onClose: () => void;
  onComplete: (message: string) => void;
};

type AuthStep = "loading" | "provider" | "method" | "secret" | "running" | "done";
type DeviceCodeState = {
  userCode: string;
  verificationUri: string;
  expiresInSeconds?: number | null;
  intervalSeconds?: number | null;
};

function newOperationId(providerId: string): string {
  const random =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `pi-auth-${providerId.replace(/[^a-zA-Z0-9_-]/g, "-")}-${random}`;
}

// Dialog-local transient state; credentials and prompt values never leave this
// lifecycle except through the existing typed Pi auth service calls.
export function usePiAuthDialogController({
  mode,
  providerRef,
  onClose,
  onComplete,
}: PiAuthDialogProps) {
  const [providers, setProviders] = useState<PiAuthProviderOption[]>([]);
  const [step, setStep] = useState<AuthStep>("loading");
  const [selectedProvider, setSelectedProvider] = useState<PiAuthProviderOption | null>(null);
  const [selectedMethod, setSelectedMethod] = useState<"oauth" | "api_key" | null>(null);
  const [secret, setSecret] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [events, setEvents] = useState<string[]>([]);
  const [currentPrompt, setCurrentPrompt] = useState<PiAuthPromptRequest | null>(null);
  // Event delivery can precede the response invoke acknowledgment (and React render).
  // Track exact prompt identity synchronously; prompt IDs can repeat across operations.
  const activePrompt = useRef<PiAuthPromptRequest | null>(null);
  const publishPrompt = (prompt: PiAuthPromptRequest | null) => {
    activePrompt.current = prompt;
    setCurrentPrompt(prompt);
  };
  const [promptValue, setPromptValue] = useState("");
  const [authUrl, setAuthUrl] = useState<string | null>(null);
  const [deviceCode, setDeviceCode] = useState<DeviceCodeState | null>(null);
  const [liveAuth] = useState(() =>
    createLiveAuthWorkflow({
      listen: listenPiAuthEvents,
      start: piAuthStartLogin,
      cancel: piAuthCancelOperation,
    }),
  );

  const resetLiveState = () => {
    publishPrompt(null);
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
      liveAuth.cancel();
    };
  }, [mode, providerRef, liveAuth]);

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
    liveAuth.finish();
    resetLiveState();
  };

  const applyLiveEvent = (event: PiAuthLiveEvent, provider: PiAuthProviderOption) => {
    setEvents((items) => [...items.slice(-8), safeEventSummary(event as Record<string, unknown>)]);
    if (event.type === "prompt") {
      publishPrompt(event.prompt);
      setPromptValue("");
      setMessage(
        event.prompt.message || `Pi needs ${event.prompt.type} input for ${provider.name}.`,
      );
      return;
    }
    if (event.type === "auth_url" || event.type === "auth") {
      publishPrompt(null);
      setAuthUrl(event.url);
      setMessage(
        event.instructions ||
          event.message ||
          "Open the provider sign-in URL, then return here for any Pi prompt.",
      );
      return;
    }
    if (event.type === "device_code" || event.type === "deviceCode") {
      publishPrompt(null);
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
    resetLiveState();
    setStep("running");
    setMessage(method === "oauth" ? "Starting provider sign-in…" : "Saving API key through Pi…");
    setEvents([]);
    const outcome = await liveAuth.start(
      { providerId: provider.id, method, operationId },
      (event) => applyLiveEvent(event, provider),
    );
    if (outcome.status === "failed") {
      resetLiveState();
      setMessage(formatError(outcome.error, "start Pi login"));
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
    const operationId = liveAuth.operationId;
    if (!operationId || activePrompt.current !== prompt) return;
    const stillCurrent = () =>
      liveAuth.operationId === operationId && activePrompt.current === prompt;
    setMessage("Sending response to Pi…");
    try {
      await piAuthRespondPrompt({ operationId, promptId: prompt.id, value });
      if (!stillCurrent()) return;
      setPromptValue("");
      publishPrompt(null);
      setMessage("Waiting for Pi auth to continue…");
    } catch (error) {
      if (stillCurrent()) setMessage(formatError(error, "send Pi auth prompt response"));
    }
  };

  const cancelLiveAuth = () => {
    if (!liveAuth.cancel()) {
      onClose();
      return;
    }
    resetLiveState();
    setMessage("Login cancelled.");
    setStep("method");
  };

  const close = () => {
    if (step === "running" && liveAuth.operationId) {
      cancelLiveAuth();
      return;
    }
    onClose();
  };

  const selectProvider = (provider: PiAuthProviderOption) => {
    setSelectedProvider(provider);
    setStep("method");
  };

  const selectMethod = (provider: PiAuthProviderOption, method: "oauth" | "api_key") => {
    setSelectedProvider(provider);
    setSelectedMethod(method);
    if (method === "api_key") setStep("secret");
    else void runLogin(provider, "oauth");
  };

  const submitApiKey = () => {
    if (selectedProvider && secret.trim()) void runLogin(selectedProvider, "api_key", secret);
  };

  const submitPrompt = () => {
    if (currentPrompt && promptValue.trim()) void submitPromptResponse(currentPrompt, promptValue);
  };

  const choosePromptOption = (value: string) => {
    if (currentPrompt) void submitPromptResponse(currentPrompt, value);
  };

  return {
    state: {
      step,
      selectedProvider,
      selectedMethod,
      secret,
      message,
      events,
      currentPrompt,
      promptValue,
      authUrl,
      deviceCode,
      logoutProviders,
      loginMethodGroups,
      ambientOnlyProviders,
      loginMethods,
      selectedProviderMethodGroups,
    },
    actions: {
      selectProvider,
      selectMethod,
      changeSecret: (value: string) => setSecret(value),
      changePromptValue: (value: string) => setPromptValue(value),
      submitApiKey,
      submitPrompt,
      choosePromptOption,
      logout: runLogout,
      close,
    },
  };
}
