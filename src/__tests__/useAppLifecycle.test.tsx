import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { useAppLifecycle } from "../hooks/useAppLifecycle";
import { userAiSessionsSubtabChanged } from "../store/slices/uiPrefsSlice";
import { renderWithProviders } from "./test-utils";
import { createTestStore } from "./factories/store";

vi.mock("../lib/performanceTrace", () => ({
  setPerformanceTraceWorkspaceRoot: vi.fn(),
  startMainThreadStallMonitor: vi.fn(() => () => undefined),
}));

function Harness() {
  useAppLifecycle();
  return (
    <>
      <input aria-label="Pi prompt" />
      <p data-testid="read-only-text">Read-only selected text</p>
      <dialog open data-testid="modal-copy-surface">
        <span>Dialog selected text</span>
      </dialog>
      <button type="button" onContextMenu={(event) => event.preventDefault()}>
        Custom menu owner
      </button>
    </>
  );
}

function renderLifecycle(preloadedState?: Parameters<typeof createTestStore>[0]) {
  const store = createTestStore(preloadedState);
  renderWithProviders(<Harness />, { store });
  return store;
}

function mockClipboard() {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  });
  return writeText;
}

afterEach(() => {
  window.getSelection()?.removeAllRanges();
  document.querySelectorAll("[data-testid='selected-text-context-menu']").forEach((node) => {
    node.remove();
  });
});

describe("useAppLifecycle shortcuts", () => {
  it("opens recent files with Cmd+E", () => {
    const store = renderLifecycle();

    fireEvent.keyDown(window, { key: "e", metaKey: true });

    expect(store.getState().uiPrefs.recentsPickerVisible).toBe(true);
  });

  it("switches Sidebar tabs with command-only numeric shortcuts even from focused inputs", () => {
    const store = renderLifecycle();
    const input = document.querySelector("input")!;

    fireEvent.keyDown(input, { key: "2", metaKey: true });
    expect(store.getState().uiPrefs.sidebarView).toBe("project");

    fireEvent.keyDown(input, { key: "3", metaKey: true });
    expect(store.getState().uiPrefs.sidebarView).toBe("diff");

    fireEvent.keyDown(input, { key: "1", metaKey: true });
    expect(store.getState().uiPrefs.sidebarView).toBe("pi-sessions");

    fireEvent.keyDown(input, { key: "4", metaKey: true });
    expect(store.getState().uiPrefs.sidebarView).toBe("tasks");
  });

  it("returns from Pinned to Open before toggling the AI Sessions sidebar", () => {
    const store = renderLifecycle();
    expect(store.getState().uiPrefs.aiSessionsSubtab).toBe("open");
    act(() => store.dispatch(userAiSessionsSubtabChanged("pinned")));

    fireEvent.keyDown(window, { key: "1", metaKey: true });
    expect(store.getState().uiPrefs).toMatchObject({
      sidebarView: "pi-sessions",
      sidebarHidden: false,
      aiSessionsSubtab: "open",
    });

    fireEvent.keyDown(window, { key: "1", metaKey: true });
    expect(store.getState().uiPrefs.sidebarHidden).toBe(true);
  });

  it("does not intercept Ctrl or modified numeric shortcuts", () => {
    const store = renderLifecycle();

    fireEvent.keyDown(window, { key: "2", ctrlKey: true });
    fireEvent.keyDown(window, { key: "3", metaKey: true, shiftKey: true });
    fireEvent.keyDown(window, { key: "1", metaKey: true, altKey: true });
    fireEvent.keyDown(window, { key: "4", ctrlKey: true });
    fireEvent.keyDown(window, { key: "4", metaKey: true, shiftKey: true });

    expect(store.getState().uiPrefs.sidebarView).toBe("pi-sessions");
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

    fireEvent.keyDown(window, { key: "4", metaKey: true });

    const state = store.getState().uiPrefs;
    expect(state.sidebarHidden).toBe(false);
    expect(state.sidebarView).toBe("tasks");
  });

  it("collapses the Sidebar when the shortcut targets the visible active tab", () => {
    const store = renderLifecycle();
    fireEvent.keyDown(window, { key: "1", metaKey: true });

    const state = store.getState().uiPrefs;
    expect(state.sidebarHidden).toBe(true);
    expect(state.sidebarView).toBe("pi-sessions");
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

    fireEvent.keyDown(window, { key: "3", metaKey: true });
    expect(store.getState().uiPrefs).toMatchObject({ sidebarHidden: false, sidebarView: "diff" });

    fireEvent.keyDown(window, { key: "3", metaKey: true });
    expect(store.getState().uiPrefs).toMatchObject({ sidebarHidden: true, sidebarView: "diff" });
  });

  it.each([
    ["1", "pi-sessions"],
    ["4", "tasks"],
  ] as const)("switches, collapses, and reveals the remapped %s target", (key, target) => {
    const other = target === "tasks" ? "pi-sessions" : "tasks";
    const store = renderLifecycle({
      uiPrefs: {
        ...createTestStore().getState().uiPrefs,
        sidebarHidden: false,
        sidebarView: other,
      },
    });
    fireEvent.keyDown(window, { key, metaKey: true });
    expect(store.getState().uiPrefs).toMatchObject({ sidebarHidden: false, sidebarView: target });
    fireEvent.keyDown(window, { key, metaKey: true });
    expect(store.getState().uiPrefs).toMatchObject({ sidebarHidden: true, sidebarView: target });
    fireEvent.keyDown(window, { key, metaKey: true });
    expect(store.getState().uiPrefs).toMatchObject({ sidebarHidden: false, sidebarView: target });
  });

  it("keeps the top-level Pi Sessions shortcut Sidebar-only and never opens the cockpit", () => {
    const store = renderLifecycle();

    fireEvent.keyDown(window, { key: "4", metaKey: true });
    fireEvent.keyDown(window, { key: "1", metaKey: true });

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
    expect(state.uiPrefs.sidebarView).toBe("pi-sessions");
    expect(state.uiPrefs.recentsPickerVisible).toBe(false);
  });

  it("suppresses the default webview context menu when no custom menu handled it", () => {
    renderLifecycle();
    const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });

    const dispatched = window.dispatchEvent(event);

    expect(dispatched).toBe(false);
    expect(event.defaultPrevented).toBe(true);
    expect(screen.queryByTestId("selected-text-context-menu")).toBeNull();
  });

  it("copies selected read-only DOM text with Cmd+C", async () => {
    const writeText = mockClipboard();
    renderLifecycle();
    const text = screen.getByTestId("read-only-text");
    const range = document.createRange();
    range.selectNodeContents(text);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);

    fireEvent.keyDown(window, { key: "c", metaKey: true });

    await waitFor(() => expect(writeText).toHaveBeenCalledWith("Read-only selected text"));
    expect(screen.queryByTestId("selected-text-context-menu")).toBeNull();
  });

  it("copies selected dialog text with Cmd+C", async () => {
    const writeText = mockClipboard();
    renderLifecycle();
    const text = screen.getByTestId("modal-copy-surface");
    const range = document.createRange();
    range.selectNodeContents(text);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);

    fireEvent.keyDown(window, { key: "c", metaKey: true });

    await waitFor(() => expect(writeText).toHaveBeenCalledWith("Dialog selected text"));
  });

  it("copies the exact selected text from editable fields with Cmd+C", async () => {
    const writeText = mockClipboard();
    renderLifecycle();
    const input = screen.getByLabelText("Pi prompt") as HTMLInputElement;
    input.value = "alpha beta gamma";
    input.setSelectionRange(6, 10);

    fireEvent.keyDown(input, { key: "c", metaKey: true });

    await waitFor(() => expect(writeText).toHaveBeenCalledWith("beta"));
  });

  it("restores native editing focus and the exact input selection after clipboard fallback", async () => {
    const writeText = mockClipboard();
    writeText.mockRejectedValue(new Error("clipboard denied"));
    renderLifecycle();
    const input = screen.getByLabelText("Pi prompt") as HTMLInputElement;
    input.value = "alpha beta gamma";
    input.focus();
    input.setSelectionRange(6, 10, "backward");
    const copy = vi.fn(() => {
      const temporary = document.querySelector("textarea")!;
      temporary.focus();
      expect(temporary.value).toBe("beta");
      return true;
    });
    Object.defineProperty(document, "execCommand", { configurable: true, value: copy });
    fireEvent.keyDown(input, { key: "c", metaKey: true });
    await waitFor(() => expect(copy).toHaveBeenCalledExactlyOnceWith("copy"));
    expect(document.activeElement).toBe(input);
    expect([input.selectionStart, input.selectionEnd, input.selectionDirection]).toEqual([
      6,
      10,
      "backward",
    ]);
    expect(document.querySelector("textarea")).toBeNull();
  });

  it("retains DOM selection and focus even when fallback copy reports failure", async () => {
    const writeText = mockClipboard();
    writeText.mockRejectedValue(new Error("clipboard denied"));
    renderLifecycle();
    const text = screen.getByTestId("read-only-text");
    const range = document.createRange();
    range.selectNodeContents(text);
    window.getSelection()?.addRange(range);
    const owner = document.activeElement;
    const copy = vi.fn(() => {
      document.querySelector<HTMLTextAreaElement>("textarea")!.focus();
      window.getSelection()?.removeAllRanges();
      return false;
    });
    Object.defineProperty(document, "execCommand", { configurable: true, value: copy });
    fireEvent.keyDown(window, { key: "c", metaKey: true });
    await waitFor(() => expect(copy).toHaveBeenCalled());
    expect(document.activeElement).toBe(owner);
    expect(window.getSelection()?.toString()).toBe("Read-only selected text");
    expect(document.querySelector("textarea")).toBeNull();
  });

  it("leaves the clipboard untouched when Cmd+C has no copyable selection", () => {
    const writeText = mockClipboard();
    renderLifecycle();

    fireEvent.keyDown(window, { key: "c", metaKey: true });

    expect(writeText).not.toHaveBeenCalled();
    expect(screen.queryByTestId("selected-text-context-menu")).toBeNull();
  });

  it("suppresses selected-text right-click without rendering a Copy menu", () => {
    const writeText = mockClipboard();
    renderLifecycle();
    const text = screen.getByTestId("read-only-text");
    const range = document.createRange();
    range.selectNodeContents(text);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);

    fireEvent.contextMenu(text, { clientX: 12, clientY: 12 });

    expect(writeText).not.toHaveBeenCalled();
    expect(screen.queryByTestId("selected-text-context-menu")).toBeNull();
  });

  it("does not replace existing app-owned context menus", () => {
    renderLifecycle();
    const text = screen.getByTestId("read-only-text");
    const range = document.createRange();
    range.selectNodeContents(text);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);

    fireEvent.contextMenu(screen.getByRole("button", { name: "Custom menu owner" }));

    expect(screen.queryByTestId("selected-text-context-menu")).toBeNull();
  });
});
