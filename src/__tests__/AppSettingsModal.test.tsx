import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { Provider } from "react-redux";
import { AppSettingsModal } from "../components/AppSettingsModal";
import { createTestStore } from "./factories/store";

function renderModal() {
  const onClose = vi.fn();
  const store = createTestStore();
  render(
    <Provider store={store}>
      <AppSettingsModal onClose={onClose} />
    </Provider>,
  );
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

  it("closes from the Close button and backdrop", () => {
    const { onClose } = renderModal();

    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    fireEvent.click(screen.getByRole("presentation"));

    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
