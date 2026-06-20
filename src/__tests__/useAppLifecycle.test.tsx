import { describe, expect, it, vi } from "vitest";
import { fireEvent } from "@testing-library/react";
import { useAppLifecycle } from "../hooks/useAppLifecycle";
import { renderWithProviders } from "./test-utils";
import { createTestStore } from "./factories/store";

vi.mock("../lib/performanceTrace", () => ({
  setPerformanceTraceWorkspaceRoot: vi.fn(),
  startMainThreadStallMonitor: vi.fn(() => () => undefined),
}));

function Harness() {
  useAppLifecycle();
  return <input aria-label="Pi prompt" />;
}

function renderLifecycle() {
  const store = createTestStore();
  renderWithProviders(<Harness />, { store });
  return store;
}

describe("useAppLifecycle shortcuts", () => {
  it("opens recent files with Cmd+E", () => {
    const store = renderLifecycle();

    fireEvent.keyDown(window, { key: "e", metaKey: true });

    expect(store.getState().uiPrefs.recentsPickerVisible).toBe(true);
    expect(store.getState().uiPrefs.aiMessagesPickerVisible).toBe(false);
  });

  it("opens AI messages assistant-only, then toggles thinking when repeated while open", () => {
    const store = renderLifecycle();

    fireEvent.keyDown(window, { key: "e", metaKey: true, shiftKey: true });
    expect(store.getState().uiPrefs.aiMessagesPickerVisible).toBe(true);
    expect(store.getState().uiPrefs.aiMessagesPickerIncludeThinking).toBe(false);

    fireEvent.keyDown(window, { key: "e", metaKey: true, shiftKey: true });
    expect(store.getState().uiPrefs.aiMessagesPickerVisible).toBe(true);
    expect(store.getState().uiPrefs.aiMessagesPickerIncludeThinking).toBe(true);
  });

  it("switches Sidebar tabs with command-only numeric shortcuts even from focused inputs", () => {
    const store = renderLifecycle();
    const input = document.querySelector("input")!;

    fireEvent.keyDown(input, { key: "2", metaKey: true });
    expect(store.getState().uiPrefs.sidebarView).toBe("project");

    fireEvent.keyDown(input, { key: "3", metaKey: true });
    expect(store.getState().uiPrefs.sidebarView).toBe("diff");

    fireEvent.keyDown(input, { key: "1", metaKey: true });
    expect(store.getState().uiPrefs.sidebarView).toBe("tasks");

    fireEvent.keyDown(input, { key: "4", metaKey: true });
    expect(store.getState().uiPrefs.sidebarView).toBe("pi-sessions");
  });

  it("does not intercept Ctrl or modified numeric shortcuts", () => {
    const store = renderLifecycle();

    fireEvent.keyDown(window, { key: "2", ctrlKey: true });
    fireEvent.keyDown(window, { key: "3", metaKey: true, shiftKey: true });
    fireEvent.keyDown(window, { key: "1", metaKey: true, altKey: true });
    fireEvent.keyDown(window, { key: "4", ctrlKey: true });
    fireEvent.keyDown(window, { key: "4", metaKey: true, shiftKey: true });

    expect(store.getState().uiPrefs.sidebarView).toBe("tasks");
  });

  it("prevents browser defaults for Sidebar numeric shortcuts", () => {
    const store = renderLifecycle();
    const event = new KeyboardEvent("keydown", {
      key: "2",
      metaKey: true,
      bubbles: true,
      cancelable: true,
    });

    const dispatched = window.dispatchEvent(event);

    expect(dispatched).toBe(false);
    expect(event.defaultPrevented).toBe(true);
    expect(store.getState().uiPrefs.sidebarView).toBe("project");
  });
});
