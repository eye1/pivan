import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PiReadinessPanel } from "../components/PiReadinessPanel";

const { mockRunPiReadinessCheck, mockOpenUrl } = vi.hoisted(() => ({
  mockRunPiReadinessCheck: vi.fn(),
  mockOpenUrl: vi.fn(),
}));

vi.mock("../services/piReadiness", () => ({
  runPiReadinessCheck: () => mockRunPiReadinessCheck(),
}));

vi.mock("@tauri-apps/plugin-opener", () => ({
  openUrl: (url: string) => mockOpenUrl(url),
}));

const readyReport = {
  status: "ready",
  summary: "Pi is ready for RepoHub GUI AI sessions.",
  piPath: "/usr/local/bin/pi",
  version: "0.78.0",
  selectedModel: "anthropic/claude-sonnet-4",
  modelCount: 2,
  agentDir: "/Users/dev/.pi/agent",
  smokeCommand: "pi --tools read,grep,find,ls --no-session -p 'Reply with READY.'",
  checks: [
    {
      id: "pi-cli",
      title: "Pi CLI",
      severity: "required",
      status: "passed",
      explanation: "Pi CLI is installed.",
      command: "pi --version",
      outputSummary: "0.78.0",
      remediationCommand: null,
      docsUrl: "https://example.com/pi",
      retryable: true,
    },
  ],
  setupLog: ["Pi CLI: passed via `pi --version`"],
} as const;

describe("PiReadinessPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: vi.fn(() => Promise.resolve()) },
    });
    mockRunPiReadinessCheck.mockResolvedValue(readyReport);
  });

  it("renders readiness facts and a copyable smoke command", async () => {
    render(<PiReadinessPanel />);

    expect(await screen.findByText("Ready")).toBeTruthy();
    expect(screen.getByText("/usr/local/bin/pi")).toBeTruthy();
    expect(screen.getByText("anthropic/claude-sonnet-4")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Copy smoke" }));
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(readyReport.smokeCommand);
  });

  it("opens docs and retries the bounded check", async () => {
    render(<PiReadinessPanel />);

    await screen.findByText("Pi CLI");
    fireEvent.click(screen.getByRole("button", { name: "Open docs" }));
    expect(mockOpenUrl).toHaveBeenCalledWith("https://example.com/pi");

    fireEvent.click(screen.getByRole("button", { name: "Retry Pi checks" }));
    await waitFor(() => expect(mockRunPiReadinessCheck).toHaveBeenCalledTimes(2));
  });

  it("shows remediation for missing models without offering smoke", async () => {
    mockRunPiReadinessCheck.mockResolvedValueOnce({
      ...readyReport,
      status: "no-model",
      summary: "Pi RPC works, but no usable model/auth path is visible yet.",
      modelCount: 0,
      smokeCommand: null,
      checks: [
        {
          ...readyReport.checks[0],
          id: "pi-models",
          title: "Models/auth",
          status: "failed",
          explanation: "Set up /login or API key config.",
          remediationCommand: "Open pi and run /login",
        },
      ],
    });

    render(<PiReadinessPanel />);

    expect(await screen.findByText("Model setup needed")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Copy smoke" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Copy next action" }));
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith("Open pi and run /login");
  });
});
