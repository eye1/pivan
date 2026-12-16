import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { RecentsPickerModal } from "../features/editor/ui/RecentsPickerModal";
import { fileOpened } from "../features/editor/state/recentsSlice";
import { userRecentsPickerShown } from "../store/slices/uiPrefsSlice";
import { installScrollIntoViewMock, renderWithProviders } from "./test-utils";
import { createTestStore } from "./factories/store";

vi.mock("../services/workspace", () => ({
  readWorkspaceFile: vi.fn(async (path: string) => `disk:${path}`),
  readWorkspaceAssetDataUrl: vi.fn(),
  writeWorkspaceFile: vi.fn(),
  openWorkspacePathInDefaultApp: vi.fn(),
  getMemorySnapshot: vi.fn(async () => null),
}));

function renderPicker({ visible = true }: { visible?: boolean } = {}) {
  const store = createTestStore();
  store.dispatch(fileOpened({ path: "/workspace/src/alpha.ts", source: "project" }));
  store.dispatch(fileOpened({ path: "/workspace/docs/beta.md", source: "task-artifact" }));
  if (visible) store.dispatch(userRecentsPickerShown());
  return renderWithProviders(<RecentsPickerModal />, { store });
}

beforeEach(() => installScrollIntoViewMock());

describe("RecentsPickerModal", () => {
  it("renders nothing while hidden", () => {
    renderPicker({ visible: false });
    expect(screen.queryByText("Recent files")).toBeNull();
  });

  it("shows visible recents and the empty state", () => {
    renderPicker();
    expect(screen.getByText("Recent files")).toBeVisible();
    expect(screen.getByRole("button", { name: /beta\.md/ })).toBeVisible();
    expect(screen.getByRole("button", { name: /alpha\.ts/ })).toBeVisible();

    const emptyStore = createTestStore();
    emptyStore.dispatch(userRecentsPickerShown());
    renderWithProviders(<RecentsPickerModal />, { store: emptyStore });
    expect(screen.getByText("No recent files yet")).toBeVisible();
  });

  it("filters by filename and reports no matches", () => {
    renderPicker();
    const input = screen.getByPlaceholderText("Type to filter…");
    fireEvent.change(input, { target: { value: "BETA" } });
    expect(screen.getByRole("button", { name: /beta\.md/ })).toBeVisible();
    expect(screen.queryByRole("button", { name: /alpha\.ts/ })).toBeNull();
    fireEvent.change(input, { target: { value: "docs" } });
    expect(screen.getByText("No matching files")).toBeVisible();
    expect(screen.queryByRole("button", { name: /beta\.md/ })).toBeNull();
  });

  it("opens the filtered artifact from the input's Enter and dismisses", async () => {
    const { store } = renderPicker();
    const input = screen.getByPlaceholderText("Type to filter…");
    input.focus();
    fireEvent.change(input, { target: { value: "beta" } });
    fireEvent.keyDown(input, { key: "Enter" });
    const id = "task-artifact:/workspace/docs/beta.md";
    await waitFor(() => expect(store.getState().tabs.activeTabId).toBe(id));
    expect(store.getState().tabs.byId[id]?.content).toBe("disk:/workspace/docs/beta.md");
    expect(store.getState().uiPrefs.recentsPickerVisible).toBe(false);
  });

  it("supports list navigation, Enter, Escape and backdrop dismissal", async () => {
    const { store, container } = renderPicker();
    const input = screen.getByPlaceholderText("Type to filter…");
    input.focus();
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(window, { key: "ArrowDown" });
    fireEvent.keyDown(window, { key: "Enter" });
    await waitFor(() =>
      expect(store.getState().tabs.activeTabId).toBe("project:/workspace/src/alpha.ts"),
    );
    expect(store.getState().uiPrefs.recentsPickerVisible).toBe(false);

    store.dispatch(userRecentsPickerShown());
    await screen.findByText("Recent files");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(store.getState().uiPrefs.recentsPickerVisible).toBe(false);

    store.dispatch(userRecentsPickerShown());
    await screen.findByText("Recent files");
    fireEvent.click(container.querySelector(".recents-picker-backdrop")!);
    expect(store.getState().uiPrefs.recentsPickerVisible).toBe(false);
  });
});
