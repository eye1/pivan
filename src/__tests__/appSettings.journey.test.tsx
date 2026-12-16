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

it("selects a default model and its thinking level, retains both on remount, and can clear them", async () => {
  const store = createTestStore();
  const openSettings = () => renderWithProviders(<AppSettingsModal onClose={vi.fn()} />, { store });
  const settings = openSettings();
  const aiSessions = () => within(screen.getByRole("region", { name: "AI sessions" }));

  fireEvent.click(aiSessions().getAllByRole("button", { name: "Choose" })[0]);
  const modelPicker = screen.getByRole("dialog", { name: "Choose Default Pi Model" });
  fireEvent.change(within(modelPicker).getByRole("textbox"), { target: { value: "reasoning" } });
  fireEvent.click(await within(modelPicker).findByRole("option", { name: /example\/reasoning/ }));

  fireEvent.click(aiSessions().getAllByRole("button", { name: "Choose" })[1]);
  const thinking = await screen.findByRole("dialog", { name: "Choose Default Pi Thinking Level" });
  fireEvent.click(within(thinking).getByRole("option", { name: "high" }));
  expect(localStorage.getItem("pivan.default-pi-model")).toBe(
    JSON.stringify({ provider: "example", id: "reasoning" }),
  );
  expect(localStorage.getItem("pivan.default-pi-thinking-level")).toBe(JSON.stringify("high"));

  settings.unmount();
  openSettings();
  expect(aiSessions().getByText("example/reasoning")).toBeVisible();
  expect(aiSessions().getByText("high")).toBeVisible();
  const clear = aiSessions().getAllByRole("button", { name: "Use Pi default" });
  clear.forEach((button) => fireEvent.click(button));
  expect(clear[0]).toBeDisabled();
  expect(clear[1]).toBeDisabled();
});
