import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AppSettingsModal } from "../features/preferences/ui/AppSettingsModal";
import { modelChoices } from "../features/session-interaction/adapters/modelChoices";
import { fakeSettingsNative } from "./factories/settingsNative";
import { createTestStore } from "./factories/store";
import { renderWithProviders } from "./test-utils";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

beforeEach(() => {
  invoke.mockImplementation(fakeSettingsNative());
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  modelChoices.invalidate();
  localStorage.clear();
});

it("chooses each role's model and thinking, and retains independent resets across reload", async () => {
  const openSettings = () =>
    renderWithProviders(<AppSettingsModal onClose={vi.fn()} />, { store: createTestStore() });
  let settings = openSettings();
  const group = (name: string) => within(screen.getByRole("group", { name }));

  for (const [role, model, modelLabel, level] of [
    ["Planner", /example\/compact/, "example/compact", "low"],
    ["Implementation", /example\/reasoning/, "example/reasoning", "high"],
  ] as const) {
    const choose = group(role).getByRole("button", { name: `Choose ${role} model` });
    fireEvent.click(choose);
    const modelPicker = screen.getByRole("dialog", { name: `Choose ${role} Model` });
    fireEvent.click(await within(modelPicker).findByRole("option", { name: model }));
    expect(choose).toHaveFocus();
    expect(choose).toHaveAccessibleDescription(modelLabel);

    fireEvent.click(group(role).getByRole("button", { name: `Choose ${role} thinking level` }));
    const thinking = await screen.findByRole("dialog", { name: `Choose ${role} Thinking Level` });
    fireEvent.click(within(thinking).getByRole("option", { name: level }));
  }

  const repair = () => group("Repair & cleanup");
  const chooseRepairThinking = async () => {
    fireEvent.click(
      repair().getByRole("button", { name: "Choose Repair & cleanup thinking level" }),
    );
    return within(
      await screen.findByRole("dialog", { name: "Choose Repair & cleanup Thinking Level" }),
    );
  };
  expect(repair().getAllByText("Same as Planner")).toHaveLength(2);
  fireEvent.click((await chooseRepairThinking()).getByRole("option", { name: "low" }));
  fireEvent.click(repair().getByRole("button", { name: "Choose Repair & cleanup model" }));
  fireEvent.click(
    within(screen.getByRole("dialog", { name: "Choose Repair & cleanup Model" })).getByRole(
      "option",
      { name: /example\/reasoning/ },
    ),
  );
  fireEvent.click((await chooseRepairThinking()).getByRole("option", { name: "high" }));

  settings.unmount();
  settings = openSettings();
  expect(repair().getByText("example/reasoning")).toBeVisible();
  expect(repair().getByText("high")).toBeVisible();
  fireEvent.click(repair().getByRole("button", { name: "Reset Repair & cleanup thinking level" }));
  expect(repair().getByText("Same as Planner")).toBeVisible();
  expect(repair().getByText("example/reasoning")).toBeVisible();
  expect(group("Planner").getByText("low")).toBeVisible();
  expect(group("Implementation").getByText("high")).toBeVisible();
  fireEvent.click(group("Planner").getByRole("button", { name: "Reset Planner model" }));
  fireEvent.click(group("Planner").getByRole("button", { name: "Reset Planner thinking level" }));

  settings.unmount();
  openSettings();
  expect(group("Planner").getAllByText("Use Pi default")).toHaveLength(2);
  expect(group("Implementation").getByText("example/reasoning")).toBeVisible();
  expect(group("Implementation").getByText("high")).toBeVisible();
});
