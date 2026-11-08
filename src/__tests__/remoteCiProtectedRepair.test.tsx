import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { BranchHealthSnapshot } from "../shared/monitoring";
import { RemoteCiIndicator } from "../features/monitoring/ui/RemoteCiIndicator";
import { inspectRemoteCiRepair } from "../services/remoteCiRepair";
import { branchSnapshot, describeIndicator, protectedBranch } from "./factories/branchHealth";
vi.mock("../services/remoteCiRepair", () => ({ inspectRemoteCiRepair: vi.fn() }));

function snapshot() {
  const passed = protectedBranch({
    state: "passed",
    failures: {},
    outcomes: {
      "workflow:8": {
        scope: "workflow:8",
        state: "passed",
        revision: "a".repeat(40),
        name: "CI",
        path: ".github/workflows/ci.yaml",
        runId: 41,
        attempt: 1,
        url: "https://github.com/example/source/actions/runs/41",
      },
    },
  });
  const value = branchSnapshot([passed]);
  const raw = value.raw as BranchHealthSnapshot;
  raw.repositories[0].providerId = 9;
  const nightly = protectedBranch({
    context: { workflowId: 7, event: "schedule", ref: "main", pr: null },
    failures: {},
    outcomes: {
      "workflow:7": {
        scope: "workflow:7",
        state: "failed",
        revision: "a".repeat(40),
        name: "Nightly macOS Validation",
        path: ".github/workflows/nightly.yaml",
        runId: 42,
        attempt: 2,
        url: "https://github.com/example/source/actions/runs/42",
      },
    },
  });
  nightly.failures = { ...nightly.outcomes };
  raw.repositories[0].contexts['[7,"schedule","main",null]'] = nightly;
  raw.summary.branches = 2;
  raw.summary.attention = 1;
  return value;
}
beforeEach(() => vi.clearAllMocks());

describe("exact failed protected-link repair projection", () => {
  it("binds only the failed nightly, not passed same-head push CI or aggregate branch failure", () => {
    const value = snapshot();
    const view = describeIndicator({ snapshot: value, inFlight: false, lastError: null });
    const links = view.rows[0].runLinks;
    expect(links.map((link) => link.label)).toEqual([
      "Nightly macOS Validation — Failed",
      "CI — Passed",
    ]);
    expect(links[0].repair).toMatchObject({
      repositoryId: 9,
      event: "schedule",
      runId: 42,
      attempt: 2,
      workflowId: 7,
    });
    expect(links[1].repair).toBeUndefined();
    expect(view.tooltip).not.toMatch(/Repair|epic|protected-run-v2|repositoryId/);
  });
  it("parent and adverse child resolve to the same whole-run locator without losing either link", () => {
    const value = snapshot();
    const raw = value.raw as BranchHealthSnapshot;
    const row = raw.repositories[0].contexts['[7,"schedule","main",null]'];
    row.failures.child = {
      scope: "child",
      state: "failed",
      revision: "a".repeat(40),
      runId: 42,
      attempt: 2,
      name: "Tests",
      url: "https://github.com/example/source/actions/runs/42/job/701",
    };
    const links = describeIndicator({ snapshot: value, inFlight: false, lastError: null }).rows[0]
      .runLinks;
    const failed = links.filter((link) => link.repair);
    expect(failed).toHaveLength(2);
    expect(failed[0].repair).toEqual(failed[1].repair);
  });
  it.each(["passed", "pending", "unavailable"] as const)(
    "%s evidence never gains a Repair action from a failed neighbor",
    (state) => {
      const value = snapshot();
      const raw = value.raw as BranchHealthSnapshot;
      const row = raw.repositories[0].contexts['[7,"schedule","main",null]'];
      row.failures = {};
      row.state = state;
      row.outcomes!["workflow:7"].state = state;
      const view = describeIndicator({ snapshot: value, inFlight: false, lastError: null });
      expect(
        view.rows.flatMap((item) => item.runLinks).every((link) => link.repair === undefined),
      ).toBe(true);
    },
  );
  it("hover/focus/Copy are report-only; only the exact Repair gesture inspects, Cancel/Escape never create", async () => {
    const value = snapshot();
    const onRepair = vi.fn();
    const copy = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: copy },
    });
    vi.mocked(inspectRemoteCiRepair).mockResolvedValue({
      scope: "protected-run-v2",
      runId: 42,
      attempt: 2,
      headSha: "a".repeat(40),
      selection: "frozen",
      failures: [
        {
          jobId: 701,
          name: "Tests",
          conclusion: "failure",
          jobUrl: "https://github.com/example/source/actions/runs/42/job/701",
        },
      ],
      epics: [{ path: "/ws/epics/E0005-source", label: "E0005 — source" }],
      availableEpics: [{ path: "/ws/epics/E0005-source", label: "E0005 — source" }],
    });
    render(
      <RemoteCiIndicator snapshot={value} inFlight={false} lastError={null} onRepair={onRepair} />,
    );
    fireEvent.focus(screen.getByRole("status"));
    expect(inspectRemoteCiRepair).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Copy details" }));
    await waitFor(() => expect(copy).toHaveBeenCalledTimes(1));
    expect(copy.mock.calls[0][0]).toBe(
      describeIndicator({ snapshot: value, inFlight: false, lastError: null }).tooltip,
    );
    fireEvent.click(screen.getByRole("button", { name: "Repair Nightly macOS Validation" }));
    await screen.findByRole("combobox");
    expect(inspectRemoteCiRepair).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("combobox")).toBeNull();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onRepair).not.toHaveBeenCalled();
  });
});
