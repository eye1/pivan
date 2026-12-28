import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { Provider } from "react-redux";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GlobalErrorBanners } from "../components/GlobalErrorBanners";
import * as windowService from "../services/window";
import {
  notificationDismiss,
  notificationPush,
  workspaceErrorSet,
} from "../store/slices/uiPrefsSlice";
import { createTestStore } from "./factories/store";

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(28);
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(100);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function setup() {
  const store = createTestStore();
  const view = render(
    <Provider stabilityCheck="always" store={store}>
      <GlobalErrorBanners />
    </Provider>,
  );
  return { store, ...view };
}

const diagnostic = "Failed <script>alert('x')</script> & Ω🙂\n" + "/long/path".repeat(100);

describe("global error details", () => {
  it("drags from the gutter without intercepting banner controls or text", () => {
    const drag = vi.spyOn(windowService, "startWindowDragging").mockResolvedValue();
    const { store, container } = setup();
    act(() => store.dispatch(workspaceErrorSet("Read the warning")));
    const stack = container.querySelector(".global-error-banners")!;
    fireEvent.mouseDown(stack, { button: 2 });
    fireEvent.mouseDown(screen.getByText("Read the warning"), { button: 0 });
    fireEvent.mouseDown(screen.getByRole("button", { name: "Dismiss workspace error" }), {
      button: 0,
    });
    expect(drag).not.toHaveBeenCalled();
    fireEvent.mouseDown(stack, { button: 0 });
    expect(drag).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss workspace error" }));
    expect(store.getState().uiPrefs.workspaceError).toBeNull();
  });

  it("keeps workspace selection stable across replacement/dismissal and restores a safe fallback", () => {
    const { store, container } = setup();
    expect(container.querySelector(".error-banner")).toBeNull();
    act(() => store.dispatch(workspaceErrorSet(diagnostic)));
    fireEvent.click(screen.getByRole("button", { name: "View details" }));
    const dialog = screen.getByRole("dialog", { name: "Error details" });
    const close = within(dialog).getByRole("button", { name: "Close" });
    const text = within(dialog).getByRole("region", { name: "Full error message" });
    expect(text.textContent).toBe(diagnostic);
    expect(dialog.querySelector("script")).toBeNull();
    expect(document.activeElement).toBe(close);
    fireEvent.keyDown(close, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(text);
    fireEvent.keyDown(text, { key: "Tab" });
    expect(document.activeElement).toBe(close);
    const outside = screen.getByRole("button", { name: "Dismiss workspace error" });
    outside.focus();
    expect(document.activeElement).toBe(close);
    act(() => store.dispatch(workspaceErrorSet("replacement")));
    expect(text.textContent).toBe(diagnostic);
    act(() => store.dispatch(workspaceErrorSet(null)));
    expect(text.textContent).toBe(diagnostic);
    fireEvent.keyDown(close, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(container.querySelector(".global-error-banners"));
    expect(store.getState().uiPrefs.workspaceError).toBeNull();
  });

  it("selects each distinct error and returns focus without dismissing its source", () => {
    const { store } = setup();
    act(() => {
      store.dispatch(workspaceErrorSet("workspace original"));
      store.dispatch(notificationPush({ id: "a", type: "error", message: diagnostic }));
      store.dispatch(notificationPush({ id: "b", type: "error", message: "second diagnostic" }));
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    for (const [index, message] of [
      "workspace original",
      diagnostic,
      "second diagnostic",
    ].entries()) {
      const trigger = screen.getAllByRole("button", { name: "View details" })[index];
      fireEvent.click(trigger);
      expect(screen.getByRole("region").textContent).toBe(message);
      fireEvent.click(screen.getByRole("button", { name: "Close" }));
      expect(document.activeElement).toBe(trigger);
    }
    expect(store.getState().uiPrefs.notifications).toHaveLength(2);
    expect(store.getState().uiPrefs.workspaceError).toBe("workspace original");
    fireEvent.click(screen.getByRole("button", { name: "Dismiss workspace error" }));
    fireEvent.click(screen.getAllByRole("button", { name: "Dismiss notification" })[0]);
    expect(store.getState().uiPrefs.workspaceError).toBeNull();
    expect(store.getState().uiPrefs.notifications.map((n) => n.id)).toEqual(["b"]);
  });

  it("renders one banner per repeated notification ID and leaves no orphan banners after dismissal", () => {
    const errors = vi.spyOn(console, "error");
    const { store, container } = setup();
    act(() =>
      store.dispatch(
        notificationPush({ id: "session-a", type: "warning", message: "Unavailable" }),
      ),
    );
    const original = container.querySelector(".notification-banner");
    act(() => {
      store.dispatch(
        notificationPush({ id: "session-b", type: "warning", message: "Other warning" }),
      );
      store.dispatch(
        notificationPush({ id: "session-a", type: "warning", message: "Updated diagnostic" }),
      );
      store.dispatch(
        notificationPush({ id: "session-a", type: "warning", message: "Updated diagnostic" }),
      );
    });
    expect(container.querySelectorAll(".notification-banner")).toHaveLength(2);
    expect(container.querySelector(".notification-banner")).toBe(original);
    expect(screen.queryByText("Unavailable")).toBeNull();
    expect(screen.getByText("Updated diagnostic")).toBeTruthy();
    fireEvent.click(
      within(original as HTMLElement).getByRole("button", { name: "Dismiss notification" }),
    );
    expect(container.querySelectorAll(".notification-banner")).toHaveLength(1);
    expect(screen.getByText("Other warning")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss notification" }));
    expect(container.querySelectorAll(".notification-banner")).toHaveLength(0);
    expect(store.getState().uiPrefs.notifications).toEqual([]);
    expect(errors).not.toHaveBeenCalled();
  });

  it("retains expired notification details and does not restart its timer on open or close", () => {
    vi.useFakeTimers();
    const { store, container } = setup();
    act(() =>
      store.dispatch(
        notificationPush({
          id: "expires",
          type: "error",
          message: diagnostic,
          autoDismissMs: 1000,
        }),
      ),
    );
    act(() => vi.advanceTimersByTime(400));
    fireEvent.click(screen.getByRole("button", { name: "View details" }));
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(store.getState().uiPrefs.notifications).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "View details" }));
    act(() => vi.advanceTimersByTime(600));
    expect(store.getState().uiPrefs.notifications).toHaveLength(0);
    expect(screen.getByRole("region").textContent).toBe(diagnostic);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(document.activeElement).toBe(container.querySelector(".global-error-banners"));
  });

  it("does not clamp info/warning or change their dismissal and info expiry", () => {
    vi.useFakeTimers();
    const { store, container } = setup();
    act(() => {
      store.dispatch(
        notificationPush({ id: "info", type: "info", message: diagnostic, autoDismissMs: 1000 }),
      );
      store.dispatch(notificationPush({ id: "warning", type: "warning", message: diagnostic }));
    });
    expect(container.querySelectorAll(".error-message-clamped")).toHaveLength(0);
    expect(screen.queryByRole("button", { name: "View details" })).toBeNull();
    act(() => vi.advanceTimersByTime(1000));
    expect(store.getState().uiPrefs.notifications.map((n) => n.id)).toEqual(["warning"]);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss notification" }));
    expect(store.getState().uiPrefs.notifications).toHaveLength(0);
  });

  it("does not retarget an open message when a notification is replaced or another arrives", () => {
    const { store } = setup();
    act(() =>
      store.dispatch(notificationPush({ id: "first", type: "error", message: diagnostic })),
    );
    fireEvent.click(screen.getByRole("button", { name: "View details" }));
    act(() => {
      store.dispatch(notificationDismiss("first"));
      store.dispatch(notificationPush({ id: "first", type: "error", message: "replacement" }));
      store.dispatch(notificationPush({ id: "second", type: "error", message: "new arrival" }));
    });
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(screen.getByRole("region").textContent).toBe(diagnostic);
  });
});
