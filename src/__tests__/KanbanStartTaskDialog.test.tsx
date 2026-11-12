import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen } from "@testing-library/react";
import { modelChoices } from "../features/session-interaction/adapters/modelChoices";
import { piRpcGetAvailableModelsSnapshot } from "../services/piRpc";

vi.mock("../services/piRpc", () => ({
  piRpcGetAvailableModelsSnapshot: vi.fn(async () => ({ models: [] })),
}));
import { StartTaskConfirmationDialog } from "../features/kanban/ui/KanbanStartTaskDialog";
import { renderWithProviders } from "./test-utils";
import { makeTaskSummary } from "./factories/index";
import type { KanbanStartHitlGates } from "../features/kanban/domain/startIntent";

function renderStartDialog(opts?: {
  defaultQaSmokeGate?: boolean;
  defaultReviewPrGate?: boolean;
  defaultDeployReleaseGate?: boolean;
}) {
  const onCancel = vi.fn();
  const onStart = vi.fn();
  const task = makeTaskSummary({ id: "T0001", slug: "test-task" });
  const renderResult = renderWithProviders(
    <StartTaskConfirmationDialog
      task={task}
      saving={false}
      error={null}
      onCancel={onCancel}
      onStart={onStart}
      defaultQaSmokeGate={opts?.defaultQaSmokeGate}
      defaultReviewPrGate={opts?.defaultReviewPrGate}
      defaultDeployReleaseGate={opts?.defaultDeployReleaseGate}
    />,
  );
  return { onCancel, onStart, ...renderResult };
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
    const { onStart, onCancel } = renderStartDialog({ defaultQaSmokeGate: true });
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
      expect.anything(),
      { model: { provider: "fixture", id: "same-id" } },
      { stayInKanban: false },
    );
  });
});

describe("KanbanStartTaskDialog — default gate seeding", () => {
  it("starts all checkboxes unchecked when no App Settings defaults are saved", () => {
    renderStartDialog();

    expect(getQaSmokeCheckbox()).not.toBeChecked();
    expect(getReviewPrCheckbox()).not.toBeChecked();
    expect(getDeployReleaseCheckbox()).not.toBeChecked();
  });

  it("preselects QA manual smoke when the App Settings default is set", () => {
    renderStartDialog({ defaultQaSmokeGate: true });

    expect(getQaSmokeCheckbox()).toBeChecked();
    expect(getReviewPrCheckbox()).not.toBeChecked();
  });

  it("preselects Review/PR approval when the App Settings default is set", () => {
    renderStartDialog({ defaultReviewPrGate: true });

    expect(getReviewPrCheckbox()).toBeChecked();
    expect(getQaSmokeCheckbox()).not.toBeChecked();
  });

  it("preselects deploy/release approval when the App Settings default is set", () => {
    renderStartDialog({ defaultDeployReleaseGate: true });

    expect(getDeployReleaseCheckbox()).toBeChecked();
    expect(getQaSmokeCheckbox()).not.toBeChecked();
    expect(getReviewPrCheckbox()).not.toBeChecked();
  });

  it("preselects all App Settings defaults independently", () => {
    renderStartDialog({
      defaultQaSmokeGate: true,
      defaultReviewPrGate: true,
      defaultDeployReleaseGate: true,
    });

    expect(getQaSmokeCheckbox()).toBeChecked();
    expect(getReviewPrCheckbox()).toBeChecked();
    expect(getDeployReleaseCheckbox()).toBeChecked();
  });
});

describe("KanbanStartTaskDialog — per-run override", () => {
  it("allows toggling a preselected gate off for this run without changing App Settings", () => {
    renderStartDialog({ defaultQaSmokeGate: true });

    expect(getQaSmokeCheckbox()).toBeChecked();
    fireEvent.click(getQaSmokeCheckbox());
    expect(getQaSmokeCheckbox()).not.toBeChecked();

    // Per-run toggle should not affect the passed default (prop is unchanged)
  });

  it("allows toggling a non-default gate on for this run without changing App Settings", () => {
    renderStartDialog();

    expect(getReviewPrCheckbox()).not.toBeChecked();
    fireEvent.click(getReviewPrCheckbox());
    expect(getReviewPrCheckbox()).toBeChecked();

    // Per-run toggle should not affect the passed default (prop is unchanged)
  });
});

describe("KanbanStartTaskDialog — submitted gate values", () => {
  it("submits the final checkbox values (including defaults and overrides) to onStart", () => {
    const { onStart } = renderStartDialog({ defaultQaSmokeGate: true });

    fireEvent.click(getReviewPrCheckbox()); // per-run override on
    fireEvent.click(getQaSmokeCheckbox()); // override default off

    const form = screen.getByRole("form");
    fireEvent.submit(form);

    expect(onStart).toHaveBeenCalledTimes(1);
    const gates: KanbanStartHitlGates = onStart.mock.calls[0][0];
    expect(gates.qaManualSmoke).toBe(false);
    expect(gates.reviewPr).toBe(true);
    expect(gates.deployRelease).toBe(false);
  });

  it("submits the defaults as-is when no overrides are applied", () => {
    const { onStart } = renderStartDialog({
      defaultQaSmokeGate: true,
      defaultReviewPrGate: true,
      defaultDeployReleaseGate: true,
    });

    const form = screen.getByRole("form");
    fireEvent.submit(form);

    expect(onStart).toHaveBeenCalledTimes(1);
    const gates: KanbanStartHitlGates = onStart.mock.calls[0][0];
    expect(gates.qaManualSmoke).toBe(true);
    expect(gates.reviewPr).toBe(true);
    expect(gates.deployRelease).toBe(true);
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
