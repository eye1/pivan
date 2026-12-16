import { describe, it, expect, beforeEach, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PiAuthDialog } from "../features/session-interaction/ui/PiAuthDialog";
import * as auth from "../features/session-interaction/adapters/piAuth";

vi.mock("../features/session-interaction/adapters/piAuth", () => ({
  piAuthCancelOperation: vi.fn(),
  piAuthListProviders: vi.fn(),
  piAuthLogin: vi.fn(),
  piAuthLogout: vi.fn(),
  piAuthRespondPrompt: vi.fn(),
  piAuthStartLogin: vi.fn(),
  listenPiAuthEvents: vi.fn(),
}));

const oauthProvider: auth.PiAuthProviderOption = {
  id: "account-provider",
  name: "Account Provider",
  methods: [{ type: "oauth", label: "Subscription", interactive: true }],
  status: "missing",
  storedCredential: false,
};
const apiKeyProvider: auth.PiAuthProviderOption = {
  id: "key-provider",
  name: "Key Provider",
  methods: [{ type: "api_key", label: "Provider API key", interactive: true }],
  status: "missing",
  storedCredential: false,
};
const release = vi.fn();
let receive: (event: auth.PiAuthEventEnvelope) => void;

function openDialog(props: Partial<React.ComponentProps<typeof PiAuthDialog>> = {}) {
  return render(<PiAuthDialog mode="login" onClose={vi.fn()} onComplete={vi.fn()} {...props} />);
}

async function startOAuth() {
  fireEvent.click(await screen.findByRole("button", { name: /subscription/i }));
  await waitFor(() => expect(auth.piAuthStartLogin).toHaveBeenCalledTimes(1));
  return vi.mocked(auth.piAuthStartLogin).mock.calls[0][0].operationId;
}

function emit(operationId: string, event: auth.PiAuthLiveEvent) {
  act(() => receive({ operationId, event }));
}

describe("Pi auth dialog wiring", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(auth.piAuthListProviders).mockResolvedValue({
      providers: [oauthProvider, apiKeyProvider],
    });
    vi.mocked(auth.listenPiAuthEvents).mockImplementation(async (handler) => {
      receive = handler;
      return release;
    });
    vi.mocked(auth.piAuthStartLogin).mockResolvedValue({ operationId: "fixture-id" });
    vi.mocked(auth.piAuthCancelOperation).mockResolvedValue();
    vi.mocked(auth.piAuthRespondPrompt).mockResolvedValue();
  });

  it("renders mixed login methods under separate auth-type groups", async () => {
    openDialog();
    expect(
      await screen.findByRole("heading", { name: "Subscription / account sign-in" }),
    ).toBeVisible();
    expect(screen.getByRole("heading", { name: "API key login" })).toBeVisible();
    expect(screen.getByRole("button", { name: /account provider/i })).toHaveTextContent(
      "Subscription",
    );
    expect(screen.getByRole("button", { name: /key provider/i })).toHaveTextContent(
      "Provider API key",
    );
  });

  it("answers a select prompt once through the live operation", async () => {
    openDialog();
    const operationId = await startOAuth();
    expect(auth.piAuthStartLogin).toHaveBeenCalledWith({
      providerId: oauthProvider.id,
      method: "oauth",
      operationId,
    });
    expect(auth.piAuthLogin).not.toHaveBeenCalled();
    emit(operationId, {
      type: "prompt",
      prompt: {
        id: "prompt-1",
        type: "select",
        message: "Choose a login method",
        options: [{ id: "browser", label: "Browser OAuth" }],
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "Browser OAuth" }));
    expect(auth.piAuthRespondPrompt).toHaveBeenCalledExactlyOnceWith({
      operationId,
      promptId: "prompt-1",
      value: "browser",
    });
    expect(await screen.findByText("Waiting for Pi auth to continue…")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Browser OAuth" })).not.toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Pi auth events" })).not.toHaveTextContent("browser");
  });

  it("renders the auth URL and device code without changing the URL", async () => {
    openDialog({ providerRef: oauthProvider.id });
    const operationId = await startOAuth();
    const url = "https://example.test/authorize?state=synthetic%2Bstate";
    emit(operationId, { type: "auth_url", url, instructions: "Open browser" });
    emit(operationId, {
      type: "device_code",
      userCode: "FIXTURE-CODE",
      verificationUri: "https://example.test/device",
    });
    expect(screen.getByRole("link", { name: /open provider sign-in/i })).toHaveAttribute(
      "href",
      url,
    );
    expect(screen.getByText(/FIXTURE-CODE/)).toBeVisible();
  });

  it("presents a masked API-key form and clears it when Pi returns to the form", async () => {
    vi.mocked(auth.piAuthLogin).mockResolvedValue({
      ok: false,
      message: "Synthetic retry",
      providers: [],
      events: [],
    });
    const onComplete = vi.fn();
    openDialog({ providerRef: apiKeyProvider.id, onComplete });
    fireEvent.click(await screen.findByRole("button", { name: /provider api key/i }));
    const input = screen.getByPlaceholderText("Paste API key");
    expect(input).toHaveAttribute("type", "password");
    expect(input).toHaveAttribute("autocomplete", "off");
    fireEvent.change(input, { target: { value: "   " } });
    expect(screen.getByRole("button", { name: /save with pi/i })).toBeDisabled();
    fireEvent.change(input, { target: { value: " synthetic key " } });
    fireEvent.click(screen.getByRole("button", { name: /save with pi/i }));
    expect(await screen.findByPlaceholderText("Paste API key")).toHaveValue("");
    expect(auth.piAuthLogin).toHaveBeenCalledExactlyOnceWith({
      providerId: apiKeyProvider.id,
      method: "api_key",
      secret: " synthetic key ",
    });
    expect(auth.piAuthStartLogin).not.toHaveBeenCalled();
    expect(screen.queryByText("synthetic key")).not.toBeInTheDocument();
    expect(onComplete).not.toHaveBeenCalled();
  });

  it.each(["failed", "timeout", "cancelled"] as const)(
    "shows the method chooser on %s without completing",
    async (type) => {
      const onComplete = vi.fn();
      openDialog({ providerRef: oauthProvider.id, onComplete });
      const operationId = await startOAuth();
      emit(operationId, { type });
      expect(screen.getByRole("button", { name: /subscription/i })).toBeVisible();
      expect(
        screen.getByText(type === "cancelled" ? "Login cancelled." : "Pi login failed."),
      ).toBeVisible();
      expect(release).toHaveBeenCalledTimes(1);
      expect(onComplete).not.toHaveBeenCalled();
      expect(auth.piAuthCancelOperation).not.toHaveBeenCalled();
    },
  );

  it("cancels and unsubscribes an established operation on unmount", async () => {
    const { unmount } = openDialog();
    const operationId = await startOAuth();
    unmount();
    expect(auth.piAuthCancelOperation).toHaveBeenCalledExactlyOnceWith(operationId);
    expect(release).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["text", "text", "Send response to Pi"],
    ["manual_code", "text", "Send code to Pi"],
    ["secret", "password", "Send secret to Pi"],
  ] as const)(
    "renders %s with the right input type and submit label",
    async (type, inputType, label) => {
      openDialog();
      const operationId = await startOAuth();
      emit(operationId, {
        type: "prompt",
        prompt: { id: "fixture-prompt", type, message: "Synthetic prompt" },
      });
      const input = screen.getByPlaceholderText("Enter response");
      expect(input).toHaveAttribute("type", inputType);
      expect(input).toHaveAttribute("autocomplete", "off");
      fireEvent.change(input, { target: { value: "   " } });
      expect(screen.getByRole("button", { name: label })).toBeDisabled();
      fireEvent.submit(input.closest("form")!);
      expect(auth.piAuthRespondPrompt).not.toHaveBeenCalled();
    },
  );

  it("keeps ambient-only providers informational rather than offering a login", async () => {
    vi.mocked(auth.piAuthListProviders).mockResolvedValueOnce({
      providers: [
        {
          ...apiKeyProvider,
          methods: [{ type: "ambient", label: "Environment", interactive: false }],
        },
      ],
    });
    openDialog();
    fireEvent.click(await screen.findByRole("button", { name: /key provider/i }));
    expect(screen.getByText(/Pi did not expose an interactive login method/)).toBeVisible();
    expect(screen.queryByPlaceholderText("Paste API key")).not.toBeInTheDocument();
    expect(auth.piAuthLogin).not.toHaveBeenCalled();
    expect(auth.piAuthStartLogin).not.toHaveBeenCalled();
  });

  it("explains that logout cannot remove ambient credentials", async () => {
    openDialog({ mode: "logout" });
    expect(await screen.findByText(/No saved Pi login credentials were found/)).toBeVisible();
    expect(auth.piAuthLogout).not.toHaveBeenCalled();
  });

  it("shows provider-load failure without exposing any login action", async () => {
    vi.mocked(auth.piAuthListProviders).mockRejectedValueOnce(
      new Error("Synthetic provider failure"),
    );
    openDialog();
    expect(await screen.findByText(/Synthetic provider failure/)).toBeVisible();
    expect(
      screen.getByText("Pi did not report any login providers for this workspace."),
    ).toBeVisible();
  });

  it("offers logout only for stored providers and connects the action to completion", async () => {
    vi.mocked(auth.piAuthListProviders).mockResolvedValueOnce({
      providers: [oauthProvider, { ...apiKeyProvider, storedCredential: true }],
    });
    vi.mocked(auth.piAuthLogout).mockResolvedValue({
      ok: true,
      message: "Synthetic removal",
      providers: [],
      events: [],
    });
    const onComplete = vi.fn();
    openDialog({ mode: "logout", providerRef: apiKeyProvider.id, onComplete });
    const button = await screen.findByRole("button", { name: /key provider/i });
    expect(screen.queryByRole("button", { name: /account provider/i })).not.toBeInTheDocument();
    expect(auth.piAuthLogout).not.toHaveBeenCalled();
    fireEvent.click(button);
    expect(auth.piAuthLogout).toHaveBeenCalledExactlyOnceWith(apiKeyProvider.id);
    expect(await screen.findByRole("button", { name: "Done" })).toBeVisible();
    expect(onComplete).toHaveBeenCalledExactlyOnceWith("Synthetic removal");
  });

  it("cancels a running OAuth operation from the dialog button", async () => {
    openDialog({ providerRef: oauthProvider.id });
    const operationId = await startOAuth();
    fireEvent.click(screen.getByRole("button", { name: /cancel login/i }));
    expect(auth.piAuthCancelOperation).toHaveBeenCalledExactlyOnceWith(operationId);
    expect(screen.getByText("Login cancelled.")).toBeVisible();
  });
});
