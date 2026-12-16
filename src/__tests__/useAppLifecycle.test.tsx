import { afterEach, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { useAppLifecycle } from "../hooks/useAppLifecycle";
import { userAiSessionsSubtabChanged } from "../store/slices/uiPrefsSlice";
import { renderWithProviders } from "./test-utils";

vi.mock("../lib/performanceTrace", () => ({
  setPerformanceTraceWorkspaceRoot: vi.fn(),
  startMainThreadStallMonitor: vi.fn(() => () => undefined),
}));
vi.mock("@tauri-apps/api/event", () => ({
  emit: vi.fn(async () => undefined),
  listen: vi.fn(async () => vi.fn()),
}));

function Harness() {
  useAppLifecycle();
  return (
    <>
      <input aria-label="Pi prompt" defaultValue="alpha beta gamma" />
      <p>Read-only selected text</p>
      <button type="button" onContextMenu={(event) => event.preventDefault()}>
        Custom menu owner
      </button>
    </>
  );
}

const renderLifecycle = () => renderWithProviders(<Harness />);
const input = () => screen.getByRole<HTMLInputElement>("textbox", { name: "Pi prompt" });
function selectParagraph() {
  const paragraph = screen.getByText("Read-only selected text");
  const range = document.createRange();
  range.selectNodeContents(paragraph);
  const selection = window.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
  return paragraph;
}
function mockClipboard() {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  return writeText;
}

afterEach(() => window.getSelection()?.removeAllRanges());

it("binds capture-phase shortcuts from an input and keeps Sidebar changes out of Cockpit", () => {
  const { store, unmount } = renderLifecycle();
  input().focus();
  expect(fireEvent.keyDown(input(), { key: "r", metaKey: true })).toBe(false);
  expect(fireEvent.keyDown(input(), { key: "4", metaKey: true })).toBe(false);
  expect(store.getState().uiPrefs).toMatchObject({ sidebarView: "tasks", sidebarHidden: false });
  act(() => store.dispatch(userAiSessionsSubtabChanged("pinned")));
  fireEvent.keyDown(input(), { key: "1", metaKey: true });
  expect(store.getState().uiPrefs).toMatchObject({
    sidebarView: "pi-sessions",
    sidebarHidden: false,
    aiSessionsSubtab: "open",
    cockpitVisible: false,
  });
  expect(store.getState().harness.liveCockpitSessionId).toBeNull();
  fireEvent.keyDown(input(), { key: "1", metaKey: true });
  expect(store.getState().uiPrefs.sidebarHidden).toBe(true);
  fireEvent.keyDown(input(), { key: "e", metaKey: true });
  expect(store.getState().uiPrefs.recentsPickerVisible).toBe(true);
  unmount();
  expect(fireEvent.keyDown(window, { key: "F5" })).toBe(true);
});

it("copies only an intersecting DOM selection and keeps the default context menu suppressed", async () => {
  const writeText = mockClipboard();
  renderLifecycle();
  expect(fireEvent.keyDown(window, { key: "c", metaKey: true })).toBe(true);
  const paragraph = selectParagraph();
  const customOwner = screen.getByRole("button", { name: "Custom menu owner" });
  expect(fireEvent.keyDown(customOwner, { key: "c", metaKey: true })).toBe(true);
  expect(writeText).not.toHaveBeenCalled();
  expect(fireEvent.keyDown(paragraph, { key: "c", metaKey: true })).toBe(false);
  await waitFor(() => expect(writeText).toHaveBeenCalledExactlyOnceWith("Read-only selected text"));
  expect(fireEvent.contextMenu(paragraph)).toBe(false);
  expect(fireEvent.contextMenu(customOwner)).toBe(false);
  expect(writeText).toHaveBeenCalledTimes(1);
  expect(screen.queryByTestId("selected-text-context-menu")).toBeNull();
});

it("restores the focused field and exact directional selection after clipboard fallback", async () => {
  const writeText = mockClipboard();
  writeText.mockRejectedValue(new Error("clipboard denied"));
  renderLifecycle();
  const field = input();
  field.focus();
  field.setSelectionRange(6, 10, "backward");
  const copy = vi.fn(() => {
    const temporary = document.querySelector("textarea")!;
    temporary.focus();
    expect(temporary.value).toBe("beta");
    return true;
  });
  Object.defineProperty(document, "execCommand", { configurable: true, value: copy });
  fireEvent.keyDown(field, { key: "c", metaKey: true });
  await waitFor(() => expect(copy).toHaveBeenCalledExactlyOnceWith("copy"));
  expect(writeText).toHaveBeenCalledExactlyOnceWith("beta");
  expect(field).toHaveFocus();
  expect([field.selectionStart, field.selectionEnd, field.selectionDirection]).toEqual([
    6,
    10,
    "backward",
  ]);
  expect(document.querySelector("textarea")).toBeNull();
});

it("restores the document range and focus even when fallback copy reports failure", async () => {
  mockClipboard().mockRejectedValue(new Error("clipboard denied"));
  renderLifecycle();
  const owner = screen.getByRole("button", { name: "Custom menu owner" });
  owner.focus();
  const paragraph = selectParagraph();
  const copy = vi.fn(() => {
    document.querySelector("textarea")!.focus();
    window.getSelection()?.removeAllRanges();
    return false;
  });
  Object.defineProperty(document, "execCommand", { configurable: true, value: copy });
  fireEvent.keyDown(paragraph, { key: "c", metaKey: true });
  await waitFor(() => expect(copy).toHaveBeenCalledExactlyOnceWith("copy"));
  expect(owner).toHaveFocus();
  expect(window.getSelection()?.toString()).toBe("Read-only selected text");
  expect(document.querySelector("textarea")).toBeNull();
});
