import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import {
  installScrollIntoViewMock,
  openIndicatorDetails,
  renderWithProviders as render,
} from "./test-utils";
import { branchSnapshot, protectedBranch } from "./factories/branchHealth";
import type { BranchHealthSnapshot } from "../shared/monitoring";
import { modelChoices } from "../features/session-interaction/adapters/modelChoices";
import { piRpcGetAvailableModelsSnapshot } from "../services/piRpc";
vi.mock("../services/piRpc", () => ({ piRpcGetAvailableModelsSnapshot: vi.fn() }));
import { RemoteCiIndicator } from "../features/monitoring/ui/RemoteCiIndicator";
import {
  inspectRemoteCiRepair,
  type ProtectedRepairRun,
  type RemoteCiRepairInspection,
  type RemoteCiRepairHandler,
} from "../services/remoteCiRepair";
vi.mock("../services/remoteCiRepair", () => ({ inspectRemoteCiRepair: vi.fn() }));
const run: ProtectedRepairRun = {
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
  workflowName: "Nightly",
};
const epic = { path: "/ws/epics/E0005-source", label: "E0005 — source" };
const second = { path: "/ws/epics/E0006-other", label: "E0006 — other" };
const snapshot: RemoteCiRepairInspection = {
  scope: "protected-run-v2",
  selection: "exact-complete-whole-run",
  runId: 42,
  attempt: 2,
  headSha: run.headSha,
  epics: [epic],
  availableEpics: [epic],
  destinationDiagnostics: [],
  failures: [
    {
      jobId: 1,
      name: "tests",
      jobUrl: "https://github.com/example/source/actions/runs/42/job/1",
      conclusion: "failure",
    },
    {
      jobId: 2,
      name: "tests",
      jobUrl: "https://github.com/example/source/actions/runs/42/job/2",
      conclusion: "timed_out",
    },
    {
      jobId: 3,
      name: "Required CI",
      jobUrl: "https://github.com/example/source/actions/runs/42/job/3",
      conclusion: "failure",
    },
  ],
};
beforeEach(() => {
  vi.clearAllMocks();
  installScrollIntoViewMock();
  modelChoices.invalidate();
  vi.mocked(piRpcGetAvailableModelsSnapshot).mockResolvedValue({
    models: [{ provider: "fixture", id: "repair", thinkingLevels: ["high"] }],
  });
  vi.mocked(inspectRemoteCiRepair).mockResolvedValue(snapshot);
});
function indicatorView(
  onRepair: RemoteCiRepairHandler,
  attempt = run.attempt,
  isRepairRunning?: (run: ProtectedRepairRun) => boolean,
) {
  const context = { workflowId: run.workflowId, event: run.event, ref: run.branch, pr: null };
  const evidence = {
    "workflow:7": {
      scope: "workflow:7",
      state: "failed" as const,
      name: run.workflowName,
      path: run.workflowPath,
      runId: run.runId,
      attempt,
      revision: run.headSha,
      url: `https://github.com/${run.repository}/actions/runs/${run.runId}`,
    },
  };
  const value = branchSnapshot([
    protectedBranch({ context, failures: evidence, outcomes: evidence }),
  ]);
  (value.raw as BranchHealthSnapshot).repositories[0].providerId = run.repositoryId;
  return (
    <RemoteCiIndicator
      snapshot={value}
      inFlight={false}
      lastError={null}
      onRepair={onRepair}
      isRepairRunning={isRepairRunning}
    />
  );
}
const indicator = () => screen.getByRole("status", { name: /^Remote CI/ });
const dialog = () => screen.getByRole("dialog", { name: "Repair Nightly" });
function openRepair() {
  openIndicatorDetails(indicator());
  fireEvent.click(screen.getByRole("button", { name: "Repair Nightly" }));
}
async function inspect() {
  openRepair();
  await within(dialog()).findByRole("combobox", { name: "Epic for Nightly" });
}

describe("explicit protected whole-run repair", () => {
  it("preselects exactly one candidate and sends one exact whole-run final gesture", async () => {
    const onRepair = vi.fn<RemoteCiRepairHandler>().mockResolvedValue(undefined);
    render(indicatorView(onRepair));
    expect(inspectRemoteCiRepair).not.toHaveBeenCalled();
    await inspect();
    expect(inspectRemoteCiRepair).toHaveBeenCalledExactlyOnceWith(run);
    expect(screen.getByRole("combobox")).toHaveValue(epic.path);
    expect(screen.queryByText(/job 1|Required CI/)).toBeNull();
    expect(onRepair).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Create and start repair" }));
    await waitFor(() =>
      expect(onRepair).toHaveBeenCalledExactlyOnceWith(
        epic.path,
        run,
        snapshot.selection,
        undefined,
      ),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(indicator()).toHaveFocus();
    expect(screen.queryByRole("status", { name: "Repair outcome" })).toBeNull();
    expect(screen.queryByText(/Normal Start confirmed/)).toBeNull();
  });
  it("discards pending inspection when the protected run changes", async () => {
    let resolve!: (inspection: RemoteCiRepairInspection) => void;
    vi.mocked(inspectRemoteCiRepair).mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      }),
    );
    const onRepair = vi.fn();
    const { rerender } = render(indicatorView(onRepair));
    openRepair();
    expect(dialog()).toHaveFocus();
    rerender(indicatorView(onRepair, 3));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(indicator()).toHaveFocus();
    await act(async () => resolve(snapshot));
    rerender(indicatorView(onRepair));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(inspectRemoteCiRepair).toHaveBeenCalledTimes(1);
    expect(onRepair).not.toHaveBeenCalled();
  });
  it("selects worker model/thinking in the same final surface and resets after cancellation", async () => {
    const onRepair = vi.fn<RemoteCiRepairHandler>().mockResolvedValue(undefined);
    render(indicatorView(onRepair));
    await inspect();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Choose model override" })).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Choose model override" }));
    fireEvent.click(screen.getByText("fixture/repair"));
    fireEvent.click(screen.getByRole("button", { name: "Choose thinking override" }));
    fireEvent.click(screen.getByText("high"));
    expect(onRepair).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Create and start repair" }));
    await waitFor(() =>
      expect(onRepair).toHaveBeenCalledExactlyOnceWith(epic.path, run, snapshot.selection, {
        model: { provider: "fixture", id: "repair" },
        thinkingLevel: "high",
      }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await inspect();
    expect(inspectRemoteCiRepair).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("button", { name: "Choose thinking override" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Choose model override" })).toHaveTextContent(
      /default/i,
    );
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(onRepair).toHaveBeenCalledTimes(1);
  });
  it.each([{ epics: [epic, second] }])(
    "multiple verified candidates require an explicit choice: %j",
    async ({ epics }) => {
      vi.mocked(inspectRemoteCiRepair).mockResolvedValue({
        ...snapshot,
        epics,
        availableEpics: epics,
      });
      const onRepair = vi.fn<RemoteCiRepairHandler>().mockResolvedValue(undefined);
      render(indicatorView(onRepair));
      await inspect();
      const button = screen.getByRole("button", { name: "Create and start repair" });
      expect(button).toBeDisabled();
      fireEvent.change(screen.getByRole("combobox"), { target: { value: second.path } });
      fireEvent.click(button);
      await waitFor(() =>
        expect(onRepair).toHaveBeenCalledExactlyOnceWith(
          second.path,
          run,
          snapshot.selection,
          undefined,
        ),
      );
    },
  );
  it.each(["none", "setup-required", "unavailable"] as const)(
    "zero verified owners stays disabled with actionable %s guidance",
    async (kind) => {
      vi.mocked(inspectRemoteCiRepair).mockResolvedValue({
        ...snapshot,
        epics: [],
        availableEpics: [],
        destinationDiagnostics:
          kind === "none"
            ? []
            : [
                {
                  epicPath: second.path,
                  label: second.label,
                  kind,
                  message:
                    kind === "setup-required"
                      ? "Configure repository/base CI and source clone setup."
                      : "Verification unavailable. Check catalog and refresh Repair.",
                },
              ],
      });
      const onRepair = vi.fn();
      render(indicatorView(onRepair));
      await inspect();
      expect(screen.queryByRole("option", { name: second.label })).toBeNull();
      expect(screen.getByText("example/source · main")).toBeVisible();
      if (kind === "none") {
        expect(screen.getByText(/No matching owning epic/)).toBeVisible();
        expect(screen.queryByText(/Why no epic is verified/)).toBeNull();
      } else {
        expect(screen.getByText(/No epic is verified to own this repair/)).toBeVisible();
        const reasons = screen.getByText(/Why no epic is verified \(1\)/);
        expect(reasons.closest("details")).not.toHaveAttribute("open");
        fireEvent.click(reasons);
        expect(
          screen.getByText(
            kind === "setup-required" ? /Configure repository\/base/ : /Verification unavailable/,
          ),
        ).toBeVisible();
      }
      fireEvent.click(screen.getByRole("button", { name: "Create and start repair" }));
      expect(screen.getByRole("button", { name: "Create and start repair" })).toBeDisabled();
      expect(onRepair).not.toHaveBeenCalled();
    },
  );
  it("hides destination diagnostics when a verified owner is available", async () => {
    vi.mocked(inspectRemoteCiRepair).mockResolvedValue({
      ...snapshot,
      destinationDiagnostics: [
        {
          epicPath: second.path,
          label: second.label,
          kind: "setup-required",
          message: "Configure exact-base CI setup.",
        },
      ],
    });
    render(indicatorView(vi.fn()));
    await inspect();
    expect(screen.queryByText(/Configure exact-base/)).toBeNull();
    expect(screen.queryByText(/Why no epic is verified/)).toBeNull();
    expect(screen.queryByRole("option", { name: second.label })).toBeNull();
    expect(screen.getByRole("combobox")).toHaveValue(epic.path);
  });
  it("Cancel rejects late inspection without publication or Start", async () => {
    let resolve!: (value: RemoteCiRepairInspection) => void;
    vi.mocked(inspectRemoteCiRepair).mockReturnValue(
      new Promise((done) => {
        resolve = done;
      }),
    );
    const onRepair = vi.fn();
    render(indicatorView(onRepair));
    openRepair();
    expect(dialog()).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await act(async () => resolve(snapshot));
    expect(indicator()).toHaveFocus();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(onRepair).not.toHaveBeenCalled();
  });
  it.each([
    { ...snapshot, failures: [] },
    { ...snapshot, selection: "" },
    { ...snapshot, scope: undefined },
    { ...snapshot, destinationDiagnostics: undefined },
    { ...snapshot, availableEpics: [epic, second] },
    {
      ...snapshot,
      destinationDiagnostics: [
        { epicPath: second.path, label: second.label, kind: "ready", message: "unsafe" },
      ],
    },
    { ...snapshot, epics: [epic, epic], availableEpics: [epic, epic] },
  ])("refuses incompatible/empty evidence before final gesture", async (value) => {
    vi.mocked(inspectRemoteCiRepair).mockResolvedValue(value as RemoteCiRepairInspection);
    const onRepair = vi.fn();
    render(indicatorView(onRepair));
    openRepair();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Complete protected-run evidence unavailable",
    );
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(onRepair).not.toHaveBeenCalled();
  });
  it("keeps the blocked-reason disclosure keyboard reachable and Escape still closes", async () => {
    vi.mocked(inspectRemoteCiRepair).mockResolvedValue({
      ...snapshot,
      epics: [],
      availableEpics: [],
      destinationDiagnostics: [
        {
          epicPath: second.path,
          label: second.label,
          kind: "unavailable",
          message: "Check catalog.",
        },
      ],
    });
    const onRepair = vi.fn();
    render(indicatorView(onRepair));
    await inspect();
    const summary = screen.getByText(/Why no epic is verified/);
    expect(summary.tagName).toBe("SUMMARY");
    summary.focus();
    expect(summary).toHaveFocus();
    expect(fireEvent.keyDown(dialog(), { key: "Tab" })).toBe(false);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(onRepair).not.toHaveBeenCalled();
  });
  it("provider/capability refusal has no fallback", async () => {
    vi.mocked(inspectRemoteCiRepair).mockRejectedValue(new Error("incompatible app/runtime"));
    const onRepair = vi.fn();
    render(indicatorView(onRepair));
    openRepair();
    expect(await screen.findByRole("alert")).toHaveTextContent("incompatible app/runtime");
    expect(onRepair).not.toHaveBeenCalled();
  });
  it("closes before creation settles and disables Repair for only the in-flight run", async () => {
    let settle!: () => void;
    const onRepair = vi.fn<RemoteCiRepairHandler>().mockReturnValue(
      new Promise((resolve) => {
        settle = resolve;
      }),
    );
    const running = ({ attempt }: ProtectedRepairRun) => attempt === run.attempt;
    const { rerender } = render(indicatorView(onRepair));
    await inspect();
    fireEvent.click(screen.getByRole("button", { name: "Create and start repair" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(indicator()).toHaveFocus();
    expect(onRepair).toHaveBeenCalledTimes(1);

    rerender(indicatorView(onRepair, run.attempt, running));
    openIndicatorDetails(indicator());
    const repair = screen.getByRole("button", { name: "Repair Nightly" });
    expect(repair).toBeDisabled();
    fireEvent.click(repair);
    expect(inspectRemoteCiRepair).toHaveBeenCalledTimes(1);
    rerender(indicatorView(onRepair, run.attempt + 1, running));
    expect(screen.getByRole("button", { name: "Repair Nightly" })).toBeEnabled();
    await act(async () => settle());
    expect(screen.queryByRole("dialog", { name: "Repair Nightly" })).toBeNull();
  });
});
