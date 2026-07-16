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

function renderLifecycle(preloadedState?: Parameters<typeof createTestStore>[0]) {
  const store = createTestStore(preloadedState);
  renderWithProviders(<Harness />, { store });
  return store;
}

describe("useAppLifecycle shortcuts", () => {
  it("opens recent files with Cmd+E", () => {
    const store = renderLifecycle();

    fireEvent.keyDown(window, { key: "e", metaKey: true });

    expect(store.getState().uiPrefs.recentsPickerVisible).toBe(true);
  });

  it("ignores Cmd+Shift+E and never opens the removed AI messages picker", () => {
    const store = renderLifecycle();

    fireEvent.keyDown(window, { key: "e", metaKey: true, shiftKey: true });
    fireEvent.keyDown(window, { key: "e", metaKey: true, shiftKey: true });

    expect(store.getState().uiPrefs.recentsPickerVisible).toBe(false);
    const state = store.getState().uiPrefs as unknown as Record<string, unknown>;
    expect(state).not.toHaveProperty("aiMessagesPickerVisible");
    expect(state).not.toHaveProperty("aiMessagesPickerIncludeThinking");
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

  // T374 — Sidebar shortcut expand/collapse toggle semantics.
  it("reveals the Sidebar and selects the requested tab when collapsed", () => {
    const store = renderLifecycle({
      uiPrefs: {
        ...createTestStore().getState().uiPrefs,
        sidebarHidden: true,
        sidebarView: "tasks",
      },
    });

    fireEvent.keyDown(window, { key: "2", metaKey: true });

    const state = store.getState().uiPrefs;
    expect(state.sidebarHidden).toBe(false);
    expect(state.sidebarView).toBe("project");
  });

  it("reveals the Sidebar even when the requested tab is already the active view", () => {
    const store = renderLifecycle({
      uiPrefs: {
        ...createTestStore().getState().uiPrefs,
        sidebarHidden: true,
        sidebarView: "tasks",
      },
    });

    fireEvent.keyDown(window, { key: "1", metaKey: true });

    const state = store.getState().uiPrefs;
    expect(state.sidebarHidden).toBe(false);
    expect(state.sidebarView).toBe("tasks");
  });

  it("collapses the Sidebar when the shortcut targets the visible active tab", () => {
    const store = renderLifecycle();
    // Default sidebarView is "tasks" and sidebarHidden is false.
    fireEvent.keyDown(window, { key: "1", metaKey: true });

    const state = store.getState().uiPrefs;
    expect(state.sidebarHidden).toBe(true);
    expect(state.sidebarView).toBe("tasks");
  });

  it("switches tabs and keeps the Sidebar visible when the shortcut targets a different tab", () => {
    const store = renderLifecycle();
    fireEvent.keyDown(window, { key: "3", metaKey: true });

    const state = store.getState().uiPrefs;
    expect(state.sidebarHidden).toBe(false);
    expect(state.sidebarView).toBe("diff");
  });

  it("performs a full show -> collapse sequence on repeated same-tab shortcuts", () => {
    const store = renderLifecycle({
      uiPrefs: {
        ...createTestStore().getState().uiPrefs,
        sidebarHidden: true,
        sidebarView: "diff",
      },
    });

    // Hidden + same tab -> reveal (no redundant view dispatch).
    fireEvent.keyDown(window, { key: "3", metaKey: true });
    expect(store.getState().uiPrefs).toMatchObject({ sidebarHidden: false, sidebarView: "diff" });

    // Visible + same tab -> collapse.
    fireEvent.keyDown(window, { key: "3", metaKey: true });
    expect(store.getState().uiPrefs).toMatchObject({ sidebarHidden: true, sidebarView: "diff" });
  });

  it("keeps the top-level Pi Sessions shortcut Sidebar-only and never opens the cockpit", () => {
    const store = renderLifecycle();

    fireEvent.keyDown(window, { key: "4", metaKey: true });

    const state = store.getState();
    expect(state.uiPrefs.sidebarView).toBe("pi-sessions");
    expect(state.uiPrefs.cockpitVisible).toBe(false);
    expect(state.harness.liveCockpitSessionId).toBeNull();
  });

  it("blocks webview reload shortcuts without changing app state", () => {
    const store = renderLifecycle();
    const shortcuts = [
      new KeyboardEvent("keydown", { key: "r", metaKey: true, bubbles: true, cancelable: true }),
      new KeyboardEvent("keydown", {
        key: "R",
        ctrlKey: true,
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      }),
      new KeyboardEvent("keydown", { key: "F5", bubbles: true, cancelable: true }),
    ];

    for (const event of shortcuts) {
      const dispatched = window.dispatchEvent(event);
      expect(dispatched).toBe(false);
      expect(event.defaultPrevented).toBe(true);
    }

    const state = store.getState();
    expect(state.uiPrefs.sidebarView).toBe("tasks");
    expect(state.uiPrefs.recentsPickerVisible).toBe(false);
  });

  it("suppresses the default webview context menu when no custom menu handled it", () => {
    renderLifecycle();
    const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });

    const dispatched = window.dispatchEvent(event);

    expect(dispatched).toBe(false);
    expect(event.defaultPrevented).toBe(true);
  });
});
