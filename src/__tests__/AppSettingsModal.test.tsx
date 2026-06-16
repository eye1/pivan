import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { AppSettingsModal } from "../components/AppSettingsModal";
import { renderWithProviders } from "./test-utils";
import { createTestStore } from "./factories/store";

function renderModal() {
  const onClose = vi.fn();
  const store = createTestStore();
  renderWithProviders(<AppSettingsModal onClose={onClose} />, { store });
  return { store, onClose };
}

beforeEach(() => {
  localStorage.clear();
});

describe("AppSettingsModal", () => {
  it("renders app-level persistent settings", () => {
    renderModal();

    expect(screen.getByRole("dialog", { name: "App Settings" })).toBeTruthy();
    expect(screen.queryByRole("checkbox", { name: /Auto-commit/i })).toBeNull();
    expect(screen.getByRole("checkbox", { name: /Hide completed tasks/i })).toBeTruthy();
  });

  it("toggles hide completed tasks through the existing uiPrefs persistence path", () => {
    const { store } = renderModal();
    const hideDone = screen.getByRole("checkbox", { name: /Hide completed tasks/i });

    fireEvent.click(hideDone);

    expect(store.getState().uiPrefs.hideDone).toBe(true);
    expect(localStorage.getItem("repohub-gui.hide-done")).toBe("true");
  });

  it("closes from the Close button, backdrop, and Escape while focused in settings", () => {
    const { onClose } = renderModal();

    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    fireEvent.click(screen.getByRole("presentation"));
    screen.getByRole("checkbox", { name: /Hide completed tasks/i }).focus();
    fireEvent.keyDown(window, { key: "Escape" });

    expect(onClose).toHaveBeenCalledTimes(3);
  });
});
