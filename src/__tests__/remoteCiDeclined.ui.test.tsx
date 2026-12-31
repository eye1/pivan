import { render, screen, waitFor, act, fireEvent } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { RemoteCiIndicator } from "../features/monitoring/ui/RemoteCiIndicator";
import {
  listenRemoteCiDecisionsChanged,
  readRemoteCiDecisions,
} from "../services/remoteCiDecisions";
import { branchSnapshot, protectedBranch } from "./factories/branchHealth";
import { openIndicatorDetails } from "./test-utils";

vi.mock("../services/remoteCiDecisions", () => ({
  readRemoteCiDecisions: vi.fn(),
  listenRemoteCiDecisionsChanged: vi.fn(() => Promise.resolve(() => {})),
}));

afterEach(() => vi.unstubAllGlobals());

it("refreshes the failed run's repair detail, includes it in Copy and opens the owning task", async () => {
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
  const identity = { repository: "example/source", runId: 10, attempt: 1 };
  const taskPath = "/ws/epics/E0001-demo/T2611-repair-ci-10";
  const openTask = vi.fn();
  vi.mocked(readRemoteCiDecisions)
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([{ ...identity, reason: "A newer commit fixed it" }])
    .mockResolvedValueOnce([{ ...identity, repairTaskPath: taskPath }]);
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { clipboard: { writeText } });

  render(
    <RemoteCiIndicator
      snapshot={snapshot}
      inFlight={false}
      lastError={null}
      onOpenRepairTask={openTask}
    />,
  );
  await waitFor(() => expect(readRemoteCiDecisions).toHaveBeenCalledWith("/ws"));
  openIndicatorDetails(screen.getByRole("status"));
  const refresh = vi.mocked(listenRemoteCiDecisionsChanged).mock.calls[0][0];
  const copy = async () => {
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: /^(Copy details|Copied)$/ })),
    );
    return writeText.mock.lastCall?.[0];
  };

  expect(screen.getByRole("link", { name: "CI — Failed" })).toBeVisible();
  expect(screen.queryByText(/^(Repair:|No repair needed:)/)).not.toBeInTheDocument();
  expect(await copy()).not.toMatch(/Repair:|No repair needed:/);

  await act(async () => refresh());
  expect(screen.getByText("No repair needed: A newer commit fixed it")).toBeVisible();
  expect(await copy()).toContain(`${url} · No repair needed: A newer commit fixed it`);

  await act(async () => refresh());
  const repair = screen.getByRole("link", { name: "T2611" });
  expect(repair).toBeVisible();
  expect(screen.queryByText(/No repair needed:/)).not.toBeInTheDocument();
  expect(await copy()).toContain(`${url} · Repair: T2611`);
  fireEvent.click(repair);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(openTask).toHaveBeenCalledWith(taskPath);
});
