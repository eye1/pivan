import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PiReadinessPanel } from "../features/onboarding/ui/PiReadinessPanel";
import type { PiReadinessReport, PrerequisiteCheckResult } from "../shared/onboarding";

vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));

const check = (overrides: Partial<PrerequisiteCheckResult>): PrerequisiteCheckResult => ({
  id: "pi-auth",
  title: "Provider authentication",
  severity: "warning",
  status: "warning",
  explanation: "Provider authentication is not ready.",
  command: "pi auth check --model openai/gpt-5 --json --no-refresh",
  outputSummary:
    "status: not_ready; provider: openai; reason: credentials_not_configured; auth type: api_key",
  remediationCommand: "pi",
  docsUrl: "https://pi.dev/docs/latest/providers",
  retryable: true,
  ...overrides,
});

const report: PiReadinessReport = {
  status: "degraded",
  summary:
    "Pi runtime and model catalog are available, but provider authentication is not confirmed.",
  piPath: "/usr/local/bin/pi",
  version: "1.10.0",
  selectedModel: "openai/gpt-5",
  modelCount: 2,
  agentDir: "/Users/dev/.pi/agent",
  smokeCommand: null,
  activePiSource: "bundled",
  bundledPiPath: "/app/bundled/pi",
  bundledPiVersion: "1.10.0",
  systemPiPath: null,
  systemPiVersion: null,
  nodePath: "/opt/homebrew/bin/node",
  nodeVersion: "v22.22.0",
  checks: [
    check({
      id: "pi-models",
      title: "Model catalog",
      status: "passed",
      explanation: "Catalog available.",
    }),
    check({}),
  ],
  setupLog: [],
};

describe("PiReadinessPanel", () => {
  it("labels model catalog and provider authentication as separate readiness facts", () => {
    render(<PiReadinessPanel report={report} busy={false} />);

    expect(screen.getAllByText("Model catalog").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Provider authentication").length).toBeGreaterThan(0);
    expect(
      screen.getByText(/model catalog availability, local provider authentication/),
    ).toBeInTheDocument();
    expect(screen.getAllByText(/credentials_not_configured/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/--json --no-refresh/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/--credentials/)).not.toBeInTheDocument();
  });

  it("shows Node without reviving the npm row from an older report", () => {
    const olderReport = { ...report, npmRuntimeRole: "not required" };
    render(<PiReadinessPanel report={olderReport} busy={false} />);

    expect(screen.getByText(/v22\.22\.0/)).toBeInTheDocument();
    expect(screen.queryByText("npm")).not.toBeInTheDocument();
  });
});
