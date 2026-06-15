import { describe, expect, it, vi } from "vitest";
import { fireEvent, render } from "@testing-library/react";
import { Provider } from "react-redux";
import { useAppLifecycle } from "../hooks/useAppLifecycle";
import { createTestStore } from "./factories/store";

vi.mock("../lib/performanceTrace", () => ({
  setPerformanceTraceWorkspaceRoot: vi.fn(),
  startMainThreadStallMonitor: vi.fn(() => () => undefined),
}));

function Harness() {
  useAppLifecycle();
  return <div />;
}

function renderLifecycle() {
  const store = createTestStore();
  render(
    <Provider store={store}>
      <Harness />
    </Provider>,
  );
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

  it("toggles cockpit with Cmd+Shift+K", () => {
    const store = renderLifecycle();

    fireEvent.keyDown(window, { key: "k", metaKey: true, shiftKey: true });

    expect(store.getState().uiPrefs.cockpitVisible).toBe(true);
    expect(store.getState().tabs.activeTabId).toBe("task-cockpit:live");
  });
});
