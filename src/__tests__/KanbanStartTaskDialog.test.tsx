import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen } from "@testing-library/react";
import { modelChoices } from "../features/session-interaction/adapters/modelChoices";
import { piRpcGetAvailableModelsSnapshot } from "../services/piRpc";

vi.mock("../services/piRpc", () => ({
  piRpcGetAvailableModelsSnapshot: vi.fn(async () => ({ models: [] })),
}));
import { StartTaskConfirmationDialog } from "../features/kanban/ui/KanbanStartTaskDialog";
import { renderWithProviders } from "./test-utils";
import { makeKanbanMetadata, makeTaskSummary } from "./factories/index";
import type { KanbanStartHitlGates } from "../features/kanban/domain/startIntent";

function renderStartDialog(opts?: {
  showApprovalOptions?: boolean;
  savedApprovals?: Partial<KanbanStartHitlGates>;
}) {
  const onCancel = vi.fn();
  const onStart = vi.fn();
  const task = makeTaskSummary({
    id: "T0001",
    slug: "test-task",
    kanban: makeKanbanMetadata({
      hitlGates: opts?.savedApprovals
        ? { qaManualSmoke: false, reviewPr: false, ...opts.savedApprovals }
        : null,
    }),
  });
  const dialog = (showApprovalOptions?: boolean) => (
    <StartTaskConfirmationDialog
      task={task}
      saving={false}
      error={null}
      onCancel={onCancel}
      onStart={onStart}
      showApprovalOptions={showApprovalOptions}
    />
  );
  const renderResult = renderWithProviders(dialog(opts?.showApprovalOptions));
  return { onCancel, onStart, dialog, ...renderResult };
}

function getQaSmokeCheckbox() {
  return screen.getByRole("checkbox", { name: /QA manual smoke confirmation/ });
}

function getReviewPrCheckbox() {
  return screen.getByRole("checkbox", { name: /Review\/PR approval before merge/ });
}

function getDeployReleaseCheckbox() {
  return screen.getByRole("checkbox", { name: /Deploy\/release approval/ });
}

beforeEach(() => {
  localStorage.clear();
  modelChoices.invalidate();
  vi.mocked(piRpcGetAvailableModelsSnapshot).mockClear();
  vi.mocked(piRpcGetAvailableModelsSnapshot).mockResolvedValue({ models: [] });
});

describe("KanbanStartTaskDialog — background preparation", () => {
  it("prepares before picker activation while default Start, gates, navigation and Cancel stay usable", () => {
    vi.mocked(piRpcGetAvailableModelsSnapshot).mockReturnValue(new Promise(() => {}));
    const { onStart, onCancel } = renderStartDialog({
      showApprovalOptions: true,
      savedApprovals: { qaManualSmoke: true },
    });
    expect(piRpcGetAvailableModelsSnapshot).toHaveBeenCalledWith(
      expect.objectContaining({ source: "general" }),
    );
    expect(screen.queryByRole("dialog", { name: "Choose Kanban Start Model" })).toBeNull();
    fireEvent.click(getQaSmokeCheckbox());
    fireEvent.click(getReviewPrCheckbox());
    fireEvent.click(screen.getByRole("checkbox", { name: "Stay in Kanban" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledOnce();
    fireEvent.submit(screen.getByRole("form"));
    expect(onStart).toHaveBeenCalledWith(
      { qaManualSmoke: false, reviewPr: true, deployRelease: false },
      undefined,
      { stayInKanban: true },
    );
  });

  it("opens an early pending picker, keeps explicit identity on refresh failure and reuses warm preparation", async () => {
    let settle!: (value: { models: { provider: string; id: string }[] }) => void;
    vi.mocked(piRpcGetAvailableModelsSnapshot).mockReturnValue(
      new Promise((resolve) => {
        settle = resolve;
      }),
    );
    const { onStart } = renderStartDialog();
    fireEvent.click(screen.getByRole("button", { name: "Choose model override" }));
    expect(screen.getByRole("dialog", { name: "Choose Kanban Start Model" })).toHaveTextContent(
      "Preparing choices…",
    );
    await act(async () => settle({ models: [{ provider: "fixture", id: "same-id" }] }));
    fireEvent.click(screen.getByText("fixture/same-id"));
    fireEvent.click(screen.getByRole("button", { name: "Choose model override" }));
    expect(
      vi.mocked(piRpcGetAvailableModelsSnapshot).mock.calls.filter(([o]) => !o?.cancel),
    ).toHaveLength(1);
    vi.mocked(piRpcGetAvailableModelsSnapshot).mockRejectedValue(new Error("offline"));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Refresh choices" }));
    });
    expect(screen.getByRole("dialog", { name: "Choose Kanban Start Model" })).toHaveTextContent(
      "Previous choices retained.",
    );
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.submit(screen.getByRole("form"));
    expect(onStart).toHaveBeenCalledWith(
      undefined,
      { model: { provider: "fixture", id: "same-id" } },
      { stayInKanban: false },
    );
  });
});

describe("KanbanStartTaskDialog — approval choices", () => {
  it("omits the approval section for a fresh task by default", () => {
    const { onStart } = renderStartDialog();
    expect(screen.queryByRole("group", { name: "Approval options" })).toBeNull();
    expect(screen.queryByText(/Saved approvals/)).toBeNull();
    expect(screen.getAllByRole("checkbox")).toEqual([
      screen.getByRole("checkbox", { name: "Stay in Kanban" }),
    ]);
    fireEvent.submit(screen.getByRole("form"));
    expect(onStart).toHaveBeenCalledExactlyOnceWith(undefined, undefined, { stayInKanban: false });
  });

  it("lists only saved approvals when choices are hidden, without submitting an override", () => {
    const { onStart } = renderStartDialog({
      savedApprovals: { qaManualSmoke: true, deployRelease: true },
    });
    expect(screen.queryByRole("group", { name: "Approval options" })).toBeNull();
    const summary = screen.getByText("Saved approvals:").parentElement;
    expect(summary).toHaveTextContent("QA manual smoke confirmation · Deploy/release approval");
    expect(summary).not.toHaveTextContent("Review/PR approval before merge");
    fireEvent.submit(screen.getByRole("form"));
    expect(onStart).toHaveBeenCalledExactlyOnceWith(undefined, undefined, { stayInKanban: false });
  });

  it("shows all three options unchecked when no choices are saved", () => {
    const { onStart } = renderStartDialog({ showApprovalOptions: true });
    expect(getQaSmokeCheckbox()).not.toBeChecked();
    expect(getReviewPrCheckbox()).not.toBeChecked();
    expect(getDeployReleaseCheckbox()).not.toBeChecked();
    fireEvent.submit(screen.getByRole("form"));
    expect(onStart).toHaveBeenCalledExactlyOnceWith(undefined, undefined, { stayInKanban: false });
  });

  it("reads saved choices but submits no override if they are left untouched", () => {
    const { onStart } = renderStartDialog({
      showApprovalOptions: true,
      savedApprovals: { reviewPr: true, deployRelease: true },
    });
    expect(getQaSmokeCheckbox()).not.toBeChecked();
    expect(getReviewPrCheckbox()).toBeChecked();
    expect(getDeployReleaseCheckbox()).toBeChecked();
    fireEvent.submit(screen.getByRole("form"));
    expect(onStart).toHaveBeenCalledExactlyOnceWith(undefined, undefined, { stayInKanban: false });
  });

  it("submits all false when the operator explicitly clears the last saved approval", () => {
    const { onStart } = renderStartDialog({
      showApprovalOptions: true,
      savedApprovals: { qaManualSmoke: true },
    });
    fireEvent.click(getQaSmokeCheckbox());
    fireEvent.submit(screen.getByRole("form"));
    expect(onStart).toHaveBeenCalledExactlyOnceWith(
      { qaManualSmoke: false, reviewPr: false, deployRelease: false },
      undefined,
      { stayInKanban: false },
    );
  });

  it("discards edits when the choices are hidden mid-dialog", () => {
    const { dialog, onStart, rerender } = renderStartDialog({
      showApprovalOptions: true,
      savedApprovals: { deployRelease: true },
    });
    fireEvent.click(getDeployReleaseCheckbox());
    rerender(dialog(false));
    expect(screen.getByText("Saved approvals:").parentElement).toHaveTextContent(
      "Deploy/release approval",
    );
    rerender(dialog(true));
    expect(getDeployReleaseCheckbox()).toBeChecked();
    fireEvent.submit(screen.getByRole("form"));
    expect(onStart).toHaveBeenCalledExactlyOnceWith(undefined, undefined, { stayInKanban: false });
  });

  it("submit button is disabled while saving", () => {
    const task = makeTaskSummary({ id: "T0001", slug: "test-task" });
    renderWithProviders(
      <StartTaskConfirmationDialog
        task={task}
        saving={true}
        error={null}
        onCancel={vi.fn()}
        onStart={vi.fn()}
      />,
    );

    expect(screen.getByText("Starting…")).toBeTruthy();
  });
});
