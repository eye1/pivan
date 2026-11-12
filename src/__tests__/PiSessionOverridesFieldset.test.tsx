import { createRef } from "react";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  PiSessionOverridesFieldset,
  type PiSessionOverridesFieldsetHandle,
} from "../features/session-interaction/ui/PiSessionOverridesFieldset";
import {
  getModelThinkingLevelPreview,
  normalizePiThinkingLevels,
} from "../lib/piThinkingCapabilities";
import { piRpcGetAvailableModelsSnapshot } from "../services/piRpc";
import type { AvailableModel } from "../types/piRpc";
import { installScrollIntoViewMock, renderWithProviders as render } from "./test-utils";
import { modelChoices } from "../features/session-interaction/adapters/modelChoices";

vi.mock("../services/piRpc", () => ({ piRpcGetAvailableModelsSnapshot: vi.fn() }));
const standard = ["off", "minimal", "low", "medium", "high", "xhigh"];
const unknown: AvailableModel = { provider: "fixture", id: "unknown", reasoning: true };
beforeEach(() => {
  installScrollIntoViewMock();
  modelChoices.invalidate();
  vi.mocked(piRpcGetAvailableModelsSnapshot).mockResolvedValue({ models: [unknown] });
});
function setup(model: AvailableModel = unknown) {
  vi.mocked(piRpcGetAvailableModelsSnapshot).mockResolvedValue({ models: [model] });
  const ref = createRef<PiSessionOverridesFieldsetHandle>();
  const view = render(<PiSessionOverridesFieldset ref={ref} />);
  return { ...view, ref };
}
async function selectModel(id = "unknown") {
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Choose model override" })).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole("button", { name: "Choose model override" }));
  fireEvent.click(screen.getByText(`fixture/${id}`));
}
const thinkingButton = () => screen.getByRole("button", { name: "Choose thinking override" });
function selectHigh() {
  fireEvent.click(thinkingButton());
  fireEvent.click(screen.getByText("high"));
}

describe("shared pre-launch thinking preferences", () => {
  it.each([
    { reasoning: true },
    {},
    { reasoning: true, thinkingLevels: [] },
    { thinkingLevels: [1] },
    { thinkingLevels: [" "] },
    { thinkingLevels: Array(33).fill("high") },
    { thinkingLevels: ["x".repeat(65)] },
    { thinkingLevelMap: { high: "vendor-high" } },
  ])("offers UI-only preferences for missing/invalid metadata %j", async (metadata) => {
    const model = { provider: "fixture", id: "unknown", ...metadata } as AvailableModel;
    const { ref, rerender } = setup(model);
    expect(thinkingButton()).toBeDisabled();
    expect(ref.current?.buildOverrides()).toBeUndefined();
    await selectModel();
    expect(thinkingButton()).toBeEnabled();
    // Compact consumers hide help text; the control must still disclose uncertainty.
    expect(thinkingButton()).toHaveTextContent("unverified until launch");
    expect(screen.getByText(/Unverified preferences/)).toBeVisible();
    expect(getModelThinkingLevelPreview(model)).toMatchObject({ exact: false, levels: [] });
    fireEvent.click(thinkingButton());
    const picker = within(screen.getByRole("dialog", { name: "Choose thinking level" }));
    expect(
      picker
        .getAllByRole("option", { name: /^(off|minimal|low|medium|high|xhigh)$/ })
        .map((button) => button.textContent),
    ).toEqual(standard);
    fireEvent.change(picker.getByPlaceholderText("Filter thinking levels..."), {
      target: { value: "high" },
    });
    expect(picker.queryByText("low")).toBeNull();
    fireEvent.click(picker.getByText("high"));
    rerender(<PiSessionOverridesFieldset ref={ref} />);
    await act(async () => {});
    expect(thinkingButton()).toHaveTextContent("high");
    expect(ref.current?.buildOverrides()).toEqual({
      model: { provider: "fixture", id: "unknown" },
      thinkingLevel: "high",
    });
    const field = thinkingButton().closest(".kanban-start-override-field")!;
    fireEvent.click(within(field as HTMLElement).getByRole("button", { name: "Clear" }));
    expect(ref.current?.buildOverrides()).toEqual({
      model: { provider: "fixture", id: "unknown" },
    });
  });

  it.each([
    { reasoning: true, thinkingLevels: [" adaptive ", "high", "adaptive"] },
    { reasoning: false, availableThinkingLevels: ["adaptive", "high"] },
    { thinkingLevels: [], availableThinkingLevels: ["adaptive", "high"] },
  ])("prefers exact additive metadata and preserves order %j", async (metadata) => {
    setup({ ...unknown, ...metadata });
    await selectModel();
    expect(screen.getByText(/Model-specific choices/)).toBeVisible();
    expect(screen.queryByText(/Unverified preferences/)).toBeNull();
    expect(thinkingButton()).not.toHaveTextContent("unverified");
    fireEvent.click(thinkingButton());
    const picker = within(screen.getByRole("dialog", { name: "Choose thinking level" }));
    expect(
      picker
        .getAllByRole("option", { name: /^(adaptive|high)$/ })
        .map((button) => button.textContent),
    ).toEqual(["adaptive", "high"]);
    expect(picker.queryByText("low")).toBeNull();
  });

  it("restricts explicitly non-reasoning models to off", async () => {
    const { ref } = setup({ ...unknown, reasoning: false });
    await selectModel();
    fireEvent.click(thinkingButton());
    expect(screen.queryByText("high")).toBeNull();
    fireEvent.click(screen.getByText("off"));
    expect(ref.current?.buildOverrides()?.thinkingLevel).toBe("off");
  });

  it("resets on model switch/clear even when both models allow the same preference", async () => {
    vi.mocked(piRpcGetAvailableModelsSnapshot).mockResolvedValue({
      models: [unknown, { ...unknown, id: "other" }],
    });
    const ref = createRef<PiSessionOverridesFieldsetHandle>();
    render(<PiSessionOverridesFieldset ref={ref} />);
    await selectModel();
    selectHigh();
    await selectModel("other");
    expect(thinkingButton()).toHaveTextContent("Use Pi default");
    expect(ref.current?.buildOverrides()).toEqual({ model: { provider: "fixture", id: "other" } });
    selectHigh();
    const modelField = screen
      .getByRole("button", { name: "Choose model override" })
      .closest(".kanban-start-override-field")!;
    fireEvent.click(within(modelField as HTMLElement).getByRole("button", { name: "Clear" }));
    expect(ref.current?.buildOverrides()).toBeUndefined();
    expect(thinkingButton()).toBeDisabled();
  });

  it("closes pickers when disabled and ignores late model load after unmount", async () => {
    const { ref, rerender, unmount } = setup();
    await selectModel();
    selectHigh();
    fireEvent.click(thinkingButton());
    rerender(<PiSessionOverridesFieldset ref={ref} disabled />);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(thinkingButton()).toBeDisabled();
    unmount();
    let resolve!: (value: { models: AvailableModel[] }) => void;
    vi.mocked(piRpcGetAvailableModelsSnapshot).mockReturnValue(
      new Promise((yes) => {
        resolve = yes;
      }),
    );
    const pending = render(<PiSessionOverridesFieldset />);
    expect(thinkingButton()).toBeDisabled();
    pending.unmount();
    await act(async () => resolve({ models: [unknown] }));
    expect(screen.queryByRole("group")).toBeNull();
  });

  it("keeps failed model discovery default-only", async () => {
    vi.mocked(piRpcGetAvailableModelsSnapshot).mockRejectedValue(new Error("offline"));
    const ref = createRef<PiSessionOverridesFieldsetHandle>();
    render(<PiSessionOverridesFieldset ref={ref} />);
    await screen.findByText(/Model choices unavailable/);
    expect(thinkingButton()).toBeDisabled();
    expect(ref.current?.buildOverrides()).toBeUndefined();
  });
});

describe("capability normalization remains strict", () => {
  it.each([null, undefined, [], [1], [""], [" "], Array(33).fill("high"), ["x".repeat(65)]])(
    "rejects %j without inventing capabilities",
    (value) => {
      expect(normalizePiThinkingLevels(value)).toBeNull();
    },
  );
  it("normalizes exact lists only", () => {
    expect(normalizePiThinkingLevels([" high ", "adaptive", "high"])).toEqual(["high", "adaptive"]);
    expect(getModelThinkingLevelPreview(null)).toMatchObject({ exact: false, levels: [] });
  });
});
