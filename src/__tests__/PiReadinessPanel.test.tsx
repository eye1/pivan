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

  it("shows Pi missing state without offering smoke", async () => {
    mockRunPiReadinessCheck.mockResolvedValueOnce({
      ...readyReport,
      status: "missing",
      summary: "Install Pi before starting a RepoHub AI session.",
      piPath: null,
      version: null,
      modelCount: 0,
      smokeCommand: null,
      checks: [
        {
          ...readyReport.checks[0],
          id: "pi-cli",
          title: "Pi CLI",
          status: "failed",
          explanation: "Pi CLI is required.",
          outputSummary: "pi binary not found in PATH or known locations",
          remediationCommand: "npm install -g --ignore-scripts @earendil-works/pi-coding-agent",
        },
      ],
    });

    render(<PiReadinessPanel />);

    expect(await screen.findByText("Pi missing")).toBeTruthy();
    expect(screen.getByText("Not found")).toBeTruthy();
    expect(screen.getByText("1 required Pi check need action.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Copy smoke" })).toBeNull();
  });

  it("shows RPC-failed state with retryable remediation", async () => {
    mockRunPiReadinessCheck.mockResolvedValueOnce({
      ...readyReport,
      status: "rpc-failed",
      summary: "Pi is installed, but RPC startup/readiness failed.",
      smokeCommand: null,
      checks: [
        readyReport.checks[0],
        {
          ...readyReport.checks[0],
          id: "pi-rpc",
          title: "Pi RPC",
          status: "failed",
          explanation: "Pi was found, but `pi --mode rpc` could not answer the readiness request.",
          command: "pi --mode rpc --no-project",
          outputSummary: "Pi RPC readiness request timed out",
          remediationCommand: "pi --mode rpc",
        },
      ],
    });

    render(<PiReadinessPanel />);

    expect(await screen.findByText("RPC failed")).toBeTruthy();
    expect(screen.getByText("Pi RPC readiness request timed out")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Copy next action" }));
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith("pi --mode rpc");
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
