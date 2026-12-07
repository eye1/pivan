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
  type RemoteCiRepairResult,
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
const result: RemoteCiRepairResult = {
  key: "b".repeat(64),
  taskId: "T0999",
  taskPath: "/ws/repair",
  publication: { state: "published" },
  start: { state: "confirmed" },
  replayed: false,
  nextAction: "Inspect exact task/session",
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
function indicatorView(onRepair: RemoteCiRepairHandler, attempt = run.attempt) {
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
    <RemoteCiIndicator snapshot={value} inFlight={false} lastError={null} onRepair={onRepair} />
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
    const onRepair = vi.fn().mockResolvedValue(result);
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
        snapshot.selection,
        "create-and-start",
        expect.any(Function),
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
    const onRepair = vi.fn().mockResolvedValue(result);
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
      expect(onRepair).toHaveBeenCalledExactlyOnceWith(
        epic.path,
        snapshot.selection,
        "create-and-start",
        expect.any(Function),
        { model: { provider: "fixture", id: "repair" }, thinkingLevel: "high" },
      ),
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
      const onRepair = vi.fn().mockResolvedValue(result);
      render(indicatorView(onRepair));
      await inspect();
      const button = screen.getByRole("button", { name: "Create and start repair" });
      expect(button).toBeDisabled();
      fireEvent.change(screen.getByRole("combobox"), { target: { value: second.path } });
      fireEvent.click(button);
      await waitFor(() =>
        expect(onRepair).toHaveBeenCalledExactlyOnceWith(
          second.path,
          snapshot.selection,
          "create-and-start",
          expect.any(Function),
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
  it("busy creation prevents repeated effects and does not disguise issued effects as cancellation", async () => {
    let resolve!: (value: RemoteCiRepairResult) => void;
    const onRepair = vi.fn().mockReturnValue(
      new Promise((done) => {
        resolve = done;
      }),
    );
    render(indicatorView(onRepair));
    await inspect();
    fireEvent.click(screen.getByRole("button", { name: "Create and start repair" }));
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    expect(dialog()).toHaveFocus();
    fireEvent.keyDown(dialog(), { key: "Escape" });
    expect(dialog()).toHaveFocus();
    expect(fireEvent.keyDown(dialog(), { key: "Tab" })).toBe(false);
    expect(dialog()).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Creating repair…" }));
    expect(onRepair).toHaveBeenCalledTimes(1);
    await act(async () =>
      resolve({ ...result, start: { state: "refused", message: "Start refused." } }),
    );
    expect(within(dialog()).getByRole("button", { name: "Close" })).toBeEnabled();
  });
  it("invalidates an in-flight create instead of retargeting the new run", async () => {
    let resolve!: (value: RemoteCiRepairResult) => void;
    const onRepair = vi.fn<RemoteCiRepairHandler>().mockReturnValue(
      new Promise((done) => {
        resolve = done;
      }),
    );
    const { rerender } = render(indicatorView(onRepair));
    await inspect();
    fireEvent.click(screen.getByRole("button", { name: "Create and start repair" }));
    const isCurrent = onRepair.mock.calls[0][3]!;
    expect(isCurrent()).toBe(true);
    rerender(indicatorView(onRepair, 3));
    expect(isCurrent()).toBe(false);
    expect(screen.queryByRole("dialog")).toBeNull();
    await act(async () => resolve(result));
    expect(screen.queryByRole("status", { name: "Repair outcome" })).toBeNull();
    expect(onRepair).toHaveBeenCalledTimes(1);
  });
  it.each(["pending", "uncertain"] as const)(
    "retains exact %s publication identity without fallback",
    async (state) => {
      const onRepair = vi.fn().mockResolvedValue({
        ...result,
        taskId: null,
        taskPath: null,
        publication: { state },
        start: { state: "uncertain" },
        nextAction: "Reconcile exact request; never recreate.",
      });
      render(indicatorView(onRepair));
      await inspect();
      fireEvent.click(screen.getByRole("button", { name: "Create and start repair" }));
      const status = await screen.findByRole("status", { name: "Repair outcome" });
      expect(status).toHaveTextContent(result.key);
      expect(status).toHaveTextContent(state);
      expect(status).toHaveTextContent("Reconcile exact request");
      expect(onRepair).toHaveBeenCalledTimes(1);
    },
  );
  it("a refused Start stays visible in the dialog and does not close it", async () => {
    const onRepair = vi.fn().mockResolvedValue({
      ...result,
      start: { state: "refused", message: "Provider refused the Start." },
    });
    render(indicatorView(onRepair));
    await inspect();
    fireEvent.click(screen.getByRole("button", { name: "Create and start repair" }));
    expect(await screen.findByRole("status", { name: "Repair outcome" })).toHaveTextContent(
      "refused: Provider refused the Start.",
    );
    expect(dialog()).toBeVisible();
  });
  it("published-but-unstarted outcome keeps task/session recovery visible", async () => {
    const onRepair = vi.fn().mockResolvedValue({
      ...result,
      start: { state: "uncertain", message: "Inspect exact session; use Resume" },
    });
    render(indicatorView(onRepair));
    await inspect();
    fireEvent.click(screen.getByRole("button", { name: "Create and start repair" }));
    expect(await screen.findByRole("status", { name: "Repair outcome" })).toHaveTextContent(
      "T0999",
    );
    expect(screen.getByRole("status", { name: "Repair outcome" })).toHaveTextContent(
      "Inspect exact session; use Resume",
    );
  });
});
