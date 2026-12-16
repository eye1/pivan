import type {
  PiAuthListResult,
  PiAuthOperationResult,
  PiAuthProviderOption,
} from "../domain/authTypes";
import { resolveProviderRef, safeEventSummary } from "../domain/piAuthDialogModel";

type Mode = "login" | "logout";
type ProviderLoadOutcome =
  | { status: "failed"; step: "provider"; error: unknown }
  | {
      status: "loaded";
      step: "provider" | "method";
      providers: PiAuthProviderOption[];
      selection: ReturnType<typeof resolveProviderRef>;
    };

export type OneShotOutcome = { clearSecret: boolean } & (
  | { status: "failed"; step: "secret" | "provider"; error: unknown }
  | {
      status: "settled";
      step: "done" | "secret" | "provider";
      message: string;
      events: string[];
      providers: PiAuthProviderOption[] | null;
    }
);

export function createPiAuthDialogOperations(ports: {
  list: () => Promise<PiAuthListResult>;
  login: (request: {
    providerId: string;
    method: "api_key";
    secret: string | null;
  }) => Promise<PiAuthOperationResult>;
  logout: (providerId: string) => Promise<PiAuthOperationResult>;
}) {
  const settle = async (
    mode: Mode,
    run: () => Promise<PiAuthOperationResult>,
  ): Promise<OneShotOutcome> => {
    const clearSecret = mode === "login";
    const retryStep = mode === "login" ? "secret" : "provider";
    try {
      const result = await run();
      return {
        status: "settled",
        step: result.ok ? "done" : retryStep,
        message: result.message,
        events: result.events.map(safeEventSummary),
        providers: result.providers.length ? result.providers : null,
        clearSecret,
      };
    } catch (error) {
      return { status: "failed", step: retryStep, error, clearSecret };
    }
  };

  return {
    loadProviders(
      mode: Mode,
      providerRef: string | null | undefined,
      publish: (outcome: ProviderLoadOutcome) => void,
    ) {
      let retired = false;
      void ports.list().then(
        ({ providers }) => {
          if (retired) return;
          const selection = resolveProviderRef(providers, providerRef);
          publish({
            status: "loaded",
            step: mode === "login" && selection.kind === "match" ? "method" : "provider",
            providers,
            selection,
          });
        },
        (error: unknown) => {
          if (!retired) publish({ status: "failed", step: "provider", error });
        },
      );
      return () => {
        retired = true;
      };
    },
    login(providerId: string, value: string) {
      return settle("login", () =>
        ports.login({ providerId, method: "api_key", secret: value || null }),
      );
    },
    logout(providerId: string) {
      return settle("logout", () => ports.logout(providerId));
    },
  };
}
