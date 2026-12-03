import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { StrictMode } from "react";
import { openIndicatorDetails, renderWithProviders as render } from "./test-utils";
import type { BranchHealthSnapshot } from "../shared/monitoring";
import { RemoteCiIndicator } from "../features/monitoring/ui/RemoteCiIndicator";
import type {
  RemoteCiRepairInspection,
  RemoteCiRepairHandler,
  ProtectedRepairRun,
} from "../services/remoteCiRepair";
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

const indicator = () => screen.getByRole("status", { name: /^Remote CI/ });
const dialog = () => screen.getByRole("dialog", { name: "Repair Nightly macOS Validation" });
function clickRepair() {
  fireEvent.click(screen.getByRole("button", { name: "Repair Nightly macOS Validation" }));
}
function openRepair() {
  openIndicatorDetails(indicator());
  clickRepair();
}
function renderIndicator(onRepair: RemoteCiRepairHandler) {
  return render(
    <RemoteCiIndicator
      snapshot={snapshot()}
      inFlight={false}
      lastError={null}
      onRepair={onRepair}
    />,
  );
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
    renderIndicator(onRepair);
    openRepair();
    await within(dialog()).findByRole("combobox");
    expect(screen.getByRole("status", { name: "Failed run diagnosis" }).textContent).toMatch(
      /Attempt 2 failed with no jobs. Cause unavailable/,
    );
    expect(screen.getByRole("link", { name: "run diagnostics" }).getAttribute("href")).toBe(
      emptyInspection().runFailure!.runUrl,
    );
    expect(onRepair).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(indicator()).toHaveFocus();
    expect(screen.queryByRole("dialog")).toBeNull();
    openRepair();
    await within(dialog()).findByRole("combobox");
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
      renderIndicator(onRepair);
      openRepair();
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
    renderIndicator(onRepair);
    openRepair();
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
      <StrictMode>
        <RemoteCiIndicator snapshot={value} inFlight={false} lastError={null} onRepair={onRepair} />
      </StrictMode>,
    );
    openIndicatorDetails(indicator());
    expect(inspectRemoteCiRepair).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Copy details" }));
    await waitFor(() => expect(copy).toHaveBeenCalledTimes(1));
    expect(copy.mock.calls[0][0]).toBe(
      describeIndicator({ snapshot: value, inFlight: false, lastError: null }).tooltip,
    );
    clickRepair();
    expect(screen.queryByRole("dialog", { name: "Status indicator details" })).toBeNull();
    expect(dialog()).toHaveAttribute("aria-modal", "true");
    expect(dialog()).toHaveFocus();
    await within(dialog()).findByRole("combobox");
    expect(inspectRemoteCiRepair).toHaveBeenCalledExactlyOnceWith(selectedRun);
    fireEvent.click(screen.getByRole("button", { name: "Choose model override" }));
    const picker = screen.getByRole("dialog", { name: "Choose repair model" });
    const pickerCancel = within(picker).getByRole("button", { name: "Cancel" });
    pickerCancel.focus();
    fireEvent.keyDown(pickerCancel, { key: "Escape" });
    expect(picker).not.toBeInTheDocument();
    expect(dialog()).toHaveFocus();
    expect(within(dialog()).getByRole("combobox")).toBeInTheDocument();
    fireEvent.keyDown(dialog(), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(indicator()).toHaveFocus();
    expect(onRepair).not.toHaveBeenCalled();
  });
});
