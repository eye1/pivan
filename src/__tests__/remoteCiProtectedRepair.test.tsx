import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { renderWithProviders as render } from "./test-utils";
import type { BranchHealthSnapshot } from "../shared/monitoring";
import { RemoteCiIndicator } from "../features/monitoring/ui/RemoteCiIndicator";
import { RemoteCiRepairAction } from "../features/monitoring/ui/RemoteCiRepairAction";
import type { RemoteCiRepairInspection, ProtectedRepairRun } from "../services/remoteCiRepair";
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

const selectedRun: ProtectedRepairRun = {
  scope: "protected-run-v2",
  repository: "example/source",
  repositoryId: 9,
  runId: 42,
  attempt: 2,
  headSha: "a".repeat(40),
  branch: "main",
  event: "schedule",
  workflowId: 7,
  workflowPath: ".github/workflows/nightly.yaml",
  workflowName: "Nightly macOS Validation",
};
function emptyInspection(): RemoteCiRepairInspection {
  return {
    runId: 42,
    attempt: 2,
    headSha: "a".repeat(40),
    scope: "protected-run-v2",
    selection: "exact-no-jobs",
    failures: [],
    runFailure: {
      kind: "no-jobs",
      status: "completed",
      conclusion: "failure",
      runUrl: "https://github.com/example/source/actions/runs/42",
      cause: null,
    },
    epics: [{ path: "/ws/epics/E0005-source", label: "E0005-source" }],
    availableEpics: [{ path: "/ws/epics/E0005-source", label: "E0005-source" }],
    destinationDiagnostics: [],
  };
}

describe("explicit protected no-job repair", () => {
  it("shows honest run diagnosis, keeps exact explicit create gesture and Cancel focus", async () => {
    vi.mocked(inspectRemoteCiRepair).mockResolvedValue(emptyInspection());
    const onRepair = vi.fn().mockResolvedValue({
      key: "k",
      taskId: "T0002",
      taskPath: "/retained/T0002",
      publication: { state: "published" },
      start: { state: "refused", message: "current attempt 3 is running; task retained" },
      replayed: false,
      nextAction: "Observe current attempt",
    });
    render(<RemoteCiRepairAction run={selectedRun} onRepair={onRepair} />);
    fireEvent.click(screen.getByRole("button", { name: "Repair Nightly macOS Validation" }));
    await screen.findByRole("combobox");
    expect(screen.getByRole("status", { name: "Failed run diagnosis" }).textContent).toMatch(
      /Attempt 2 failed with no jobs. Cause unavailable/,
    );
    expect(screen.getByRole("link", { name: "run diagnostics" }).getAttribute("href")).toBe(
      emptyInspection().runFailure!.runUrl,
    );
    expect(onRepair).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: "Repair Nightly macOS Validation" })).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Repair Nightly macOS Validation" }));
    await screen.findByRole("combobox");
    fireEvent.click(screen.getByRole("button", { name: "Create and start repair" }));
    await screen.findByText(/current attempt 3 is running; task retained/);
    expect(onRepair).toHaveBeenCalledTimes(1);
    expect(onRepair).toHaveBeenCalledWith(
      "/ws/epics/E0005-source",
      "exact-no-jobs",
      "create-and-start",
      expect.any(Function),
      undefined,
    );
    expect(screen.queryByRole("button", { name: "Create and start repair" })).toBeNull();
  });
  it.each(["bare", "contradiction", "unknown-cause", "foreign-url"])(
    "rejects %s evidence without create",
    async (damage) => {
      const fresh = emptyInspection();
      if (damage === "bare") delete fresh.runFailure;
      if (damage === "contradiction")
        fresh.failures = [{ jobId: 1, name: "invented", jobUrl: "fake", conclusion: "failure" }];
      if (damage === "unknown-cause") Object.assign(fresh.runFailure!, { cause: "guessed" });
      if (damage === "foreign-url") fresh.runFailure!.runUrl = "https://example.invalid";
      vi.mocked(inspectRemoteCiRepair).mockResolvedValue(fresh);
      const onRepair = vi.fn();
      render(<RemoteCiRepairAction run={selectedRun} onRepair={onRepair} />);
      fireEvent.click(screen.getByRole("button", { name: "Repair Nightly macOS Validation" }));
      await screen.findByRole("alert");
      expect(screen.queryByRole("combobox")).toBeNull();
      expect(onRepair).not.toHaveBeenCalled();
    },
  );
  it("keeps current-running inspection refusal actionable and non-mutating", async () => {
    vi.mocked(inspectRemoteCiRepair).mockRejectedValue(
      new Error(
        "Selected attempt 2 changed: current attempt 3 is running. Observe and refresh Remote CI.",
      ),
    );
    const onRepair = vi.fn();
    render(<RemoteCiRepairAction run={selectedRun} onRepair={onRepair} />);
    fireEvent.click(screen.getByRole("button", { name: "Repair Nightly macOS Validation" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/current attempt 3 is running/);
    expect(onRepair).not.toHaveBeenCalled();
  });
});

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
      destinationDiagnostics: [],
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
    fireEvent.click(screen.getByRole("button", { name: "Choose model override" }));
    const filter = screen.getByRole("textbox", { name: "Filter Choose repair model" });
    filter.focus();
    fireEvent.keyDown(filter, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Choose repair model" })).toBeNull();
    expect(screen.getByRole("combobox")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("combobox")).toBeNull();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onRepair).not.toHaveBeenCalled();
  });
});
