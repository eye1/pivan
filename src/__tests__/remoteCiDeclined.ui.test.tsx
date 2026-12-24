import { render, screen, waitFor, act, fireEvent } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { RemoteCiIndicator } from "../features/monitoring/ui/RemoteCiIndicator";
import { readRemoteCiDecisions } from "../services/remoteCiDecisions";
import { branchSnapshot, protectedBranch } from "./factories/branchHealth";
import { openIndicatorDetails } from "./test-utils";
import type { BranchHealthSnapshot } from "../shared/monitoring";

vi.mock("../services/remoteCiDecisions", () => ({
  readRemoteCiDecisions: vi.fn(),
  listenRemoteCiDecisionsChanged: vi.fn(() => Promise.resolve(() => {})),
}));

afterEach(() => vi.unstubAllGlobals());

it("shows why a run needs no repair at that run and includes it in Copy", async () => {
  const revision = "a".repeat(40);
  const url = "https://github.com/example/source/actions/runs/10";
  const failed = {
    scope: "workflow:1",
    name: "CI",
    path: ".github/workflows/ci.yaml",
    state: "failed" as const,
    revision,
    runId: 10,
    attempt: 1,
    url,
  };
  const snapshot = branchSnapshot([
    protectedBranch({ failures: { "workflow:1": failed }, outcomes: { "workflow:1": failed } }),
  ]);
  (snapshot.raw as BranchHealthSnapshot).repositories[0].providerId = 9;
  vi.mocked(readRemoteCiDecisions).mockResolvedValue([
    { repository: "example/source", runId: 10, attempt: 1, reason: "A newer commit fixed it" },
  ]);
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { clipboard: { writeText } });

  render(
    <RemoteCiIndicator snapshot={snapshot} inFlight={false} lastError={null} onRepair={vi.fn()} />,
  );
  await waitFor(() => expect(readRemoteCiDecisions).toHaveBeenCalledWith("/ws"));
  openIndicatorDetails(screen.getByRole("status"));

  expect(await screen.findByText("No repair needed: A newer commit fixed it")).toBeVisible();
  expect(screen.getByRole("button", { name: "Repair CI" })).toBeEnabled();
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Copy details" })));
  expect(writeText.mock.calls[0][0]).toContain(
    `${url} · No repair needed: A newer commit fixed it`,
  );
});
