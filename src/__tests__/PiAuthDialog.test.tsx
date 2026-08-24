import { describe, it, expect, beforeEach, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PiAuthDialog } from "../components/PiAuthDialog";
import type { PiAuthEventEnvelope } from "../services/piAuth";

const {
  mockCancelOperation,
  mockListProviders,
  mockLogin,
  mockLogout,
  mockRespondPrompt,
  mockStartLogin,
  mockListenPiAuthEvents,
  emitPiAuthEvent,
} = vi.hoisted(() => {
  let listener: ((event: PiAuthEventEnvelope) => void) | null = null;
  return {
    mockCancelOperation: vi.fn(() => Promise.resolve()),
    mockListProviders: vi.fn(),
    mockLogin: vi.fn(),
    mockLogout: vi.fn(),
    mockRespondPrompt: vi.fn(() => Promise.resolve()),
    mockStartLogin: vi.fn(() => Promise.resolve({ operationId: "op-test" })),
    mockListenPiAuthEvents: vi.fn((handler: (event: PiAuthEventEnvelope) => void) => {
      listener = handler;
      return Promise.resolve(() => {
        listener = null;
      });
    }),
    emitPiAuthEvent: (event: PiAuthEventEnvelope) => listener?.(event),
  };
});

vi.mock("../services/piAuth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../services/piAuth")>();
  return {
    ...actual,
    piAuthCancelOperation: mockCancelOperation,
    piAuthListProviders: mockListProviders,
    piAuthLogin: mockLogin,
    piAuthLogout: mockLogout,
    piAuthRespondPrompt: mockRespondPrompt,
    piAuthStartLogin: mockStartLogin,
    listenPiAuthEvents: mockListenPiAuthEvents,
  };
});

const oauthProvider = {
  id: "codex",
  name: "Codex",
  methods: [{ type: "oauth" as const, label: "ChatGPT subscription", interactive: true }],
  status: "missing" as const,
  sourceLabel: null,
  storedCredential: false,
};

const apiKeyProvider = {
  id: "anthropic",
  name: "Anthropic",
  methods: [{ type: "api_key" as const, label: "Anthropic API key", interactive: true }],
  status: "missing" as const,
  sourceLabel: null,
  storedCredential: false,
};

const dualMethodProvider = {
  id: "openai",
  name: "OpenAI",
  methods: [
    { type: "oauth" as const, label: "ChatGPT subscription", interactive: true },
    { type: "api_key" as const, label: "OpenAI API key", interactive: true },
  ],
  status: "missing" as const,
  sourceLabel: null,
  storedCredential: false,
};

function latestStartedOperationId(): string {
  const calls = mockStartLogin.mock.calls as unknown as Array<[options: { operationId: string }]>;
  expect(calls.length).toBeGreaterThan(0);
  return calls[calls.length - 1][0].operationId;
}

describe("PiAuthDialog OAuth prompt flow", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListProviders.mockResolvedValue({ providers: [oauthProvider, apiKeyProvider] });
    mockLogin.mockResolvedValue({
      ok: true,
      providerId: "anthropic",
      providerName: "Anthropic",
      message: "Saved API key for Anthropic.",
      events: [],
      providers: [],
    });
  });

  it("renders mixed login methods under separate auth-type groups", async () => {
    render(<PiAuthDialog mode="login" onClose={vi.fn()} onComplete={vi.fn()} />);

    expect(
      await screen.findByRole("heading", { name: "Subscription / account sign-in" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "API key login" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /codex/i })).toHaveTextContent(
      "ChatGPT subscription",
    );
    expect(screen.getByRole("button", { name: /anthropic/i })).toHaveTextContent(
      "Anthropic API key",
    );
  });

  it("starts OAuth as a live operation and answers select prompts without persisting a secret", async () => {
    const onComplete = vi.fn();
    render(<PiAuthDialog mode="login" onClose={vi.fn()} onComplete={onComplete} />);

    fireEvent.click(await screen.findByRole("button", { name: /codex/i }));

    await waitFor(() => expect(mockListenPiAuthEvents).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(mockStartLogin).toHaveBeenCalledWith(
        expect.objectContaining({
          providerId: "codex",
          method: "oauth",
          operationId: expect.any(String),
        }),
      ),
    );
    expect(mockLogin).not.toHaveBeenCalled();

    const operationId = latestStartedOperationId();
    act(() => {
      emitPiAuthEvent({
        operationId,
        event: {
          type: "prompt",
          prompt: {
            id: "prompt-1",
            type: "select",
            message: "Choose a login method",
            options: [{ id: "browser", label: "Browser OAuth" }],
          },
        },
      });
    });

    expect(await screen.findAllByText("Choose a login method")).not.toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: /browser oauth/i }));

    expect(mockRespondPrompt).toHaveBeenCalledWith({
      operationId,
      promptId: "prompt-1",
      value: "browser",
    });
    expect(screen.queryByDisplayValue(/browser/i)).not.toBeInTheDocument();
  });

  it("renders auth URL/device-code events and completes with refreshed provider facts", async () => {
    const onComplete = vi.fn();
    render(
      <PiAuthDialog mode="login" providerRef="codex" onClose={vi.fn()} onComplete={onComplete} />,
    );

    fireEvent.click(await screen.findByRole("button", { name: /chatgpt subscription/i }));
    await waitFor(() => expect(mockStartLogin).toHaveBeenCalled());
    const operationId = latestStartedOperationId();

    const authUrl =
      "https://auth.openai.com/oauth/authorize?response_type=code&code_challenge=" +
      "A".repeat(43) +
      "&state=" +
      "b".repeat(32);

    act(() => {
      emitPiAuthEvent({
        operationId,
        event: { type: "auth_url", url: authUrl, instructions: "Open browser" },
      });
      emitPiAuthEvent({
        operationId,
        event: {
          type: "device_code",
          userCode: "ABCD-1234",
          verificationUri: "https://example.test/device",
        },
      });
    });

    expect(await screen.findByRole("link", { name: /open provider sign-in/i })).toHaveAttribute(
      "href",
      authUrl,
    );
    expect(screen.getByText(/ABCD-1234/)).toBeInTheDocument();

    act(() => {
      emitPiAuthEvent({
        operationId,
        event: {
          type: "complete",
          result: {
            ok: true,
            providerId: "codex",
            providerName: "Codex",
            message: "Logged in to Codex.",
            events: [],
            providers: [{ ...oauthProvider, status: "configured", storedCredential: true }],
          },
        },
      });
    });

    expect(await screen.findByRole("button", { name: "Done" })).toBeInTheDocument();
    expect(onComplete).toHaveBeenCalledWith("Logged in to Codex.");
  });

  it("keeps API-key login on the existing masked one-shot path", async () => {
    render(
      <PiAuthDialog mode="login" providerRef="anthropic" onClose={vi.fn()} onComplete={vi.fn()} />,
    );

    fireEvent.click(await screen.findByRole("button", { name: /anthropic api key/i }));
    fireEvent.change(screen.getByPlaceholderText("Paste API key"), {
      target: { value: "sk-test-secret" },
    });
    fireEvent.click(screen.getByRole("button", { name: /save with pi/i }));

    expect(mockLogin).toHaveBeenCalledWith({
      providerId: "anthropic",
      method: "api_key",
      secret: "sk-test-secret",
    });
    expect(mockStartLogin).not.toHaveBeenCalled();
  });

  it("keeps a dual-method provider reachable through both grouped auth types", async () => {
    mockListProviders.mockResolvedValue({ providers: [dualMethodProvider] });
    const { unmount } = render(
      <PiAuthDialog mode="login" onClose={vi.fn()} onComplete={vi.fn()} />,
    );

    expect(
      await screen.findByRole("heading", { name: "Subscription / account sign-in" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "API key login" })).toBeInTheDocument();

    fireEvent.click(screen.getByText(/ChatGPT subscription/).closest("button") as HTMLElement);
    await waitFor(() =>
      expect(mockStartLogin).toHaveBeenCalledWith(
        expect.objectContaining({ providerId: "openai", method: "oauth" }),
      ),
    );

    unmount();
    mockStartLogin.mockClear();
    mockLogin.mockClear();
    mockListProviders.mockResolvedValue({ providers: [dualMethodProvider] });
    render(<PiAuthDialog mode="login" onClose={vi.fn()} onComplete={vi.fn()} />);

    fireEvent.click((await screen.findByText(/OpenAI API key/)).closest("button") as HTMLElement);
    fireEvent.change(screen.getByPlaceholderText("Paste API key"), {
      target: { value: "sk-test-secret" },
    });
    fireEvent.click(screen.getByRole("button", { name: /save with pi/i }));

    expect(mockLogin).toHaveBeenCalledWith({
      providerId: "openai",
      method: "api_key",
      secret: "sk-test-secret",
    });
  });

  it("cancels a running OAuth operation when the user cancels login", async () => {
    render(
      <PiAuthDialog mode="login" providerRef="codex" onClose={vi.fn()} onComplete={vi.fn()} />,
    );

    fireEvent.click(await screen.findByRole("button", { name: /chatgpt subscription/i }));
    await waitFor(() => expect(mockStartLogin).toHaveBeenCalled());
    const operationId = latestStartedOperationId();
    fireEvent.click(await screen.findByRole("button", { name: /cancel login/i }));

    expect(mockCancelOperation).toHaveBeenCalledWith(operationId);
    expect(await screen.findByText("Login cancelled.")).toBeInTheDocument();
  });
});
