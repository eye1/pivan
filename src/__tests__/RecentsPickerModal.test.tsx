import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { RecentsPickerModal } from "../features/editor/ui/RecentsPickerModal";
import { fileOpened } from "../features/editor/state/recentsSlice";
import { userRecentsPickerShown } from "../store/slices/uiPrefsSlice";
import { installScrollIntoViewMock, renderWithProviders } from "./test-utils";
import { createTestStore } from "./factories/store";

const readWorkspaceFileMock = vi.hoisted(() => vi.fn());

vi.mock("../services/workspace", () => ({
  readWorkspaceFile: readWorkspaceFileMock,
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

  const rendered = renderWithProviders(<RecentsPickerModal />, { store });
  return rendered;
}

beforeEach(() => {
  vi.clearAllMocks();
  installScrollIntoViewMock();
  readWorkspaceFileMock.mockImplementation(async (path: string) => `disk:${path}`);
});

describe("RecentsPickerModal", () => {
  it("renders nothing while hidden", () => {
    renderPicker({ visible: false });

    expect(screen.queryByText("Recent files")).toBeNull();
  });

  it("shows visible recents and the empty state", () => {
    renderPicker();

    expect(screen.getByText("Recent files")).toBeTruthy();
    expect(screen.getByRole("button", { name: /beta\.md/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /alpha\.ts/ })).toBeTruthy();

    const emptyStore = createTestStore();
    emptyStore.dispatch(userRecentsPickerShown());
    renderWithProviders(<RecentsPickerModal />, { store: emptyStore });

    expect(screen.getByText("No recent files yet")).toBeTruthy();
  });

  it("filters by filename and reports no matches", () => {
    renderPicker();

    const input = screen.getByPlaceholderText("Type to filter…");
    fireEvent.change(input, { target: { value: "beta" } });
    expect(screen.getByRole("button", { name: /beta\.md/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /alpha\.ts/ })).toBeNull();

    fireEvent.change(input, { target: { value: "missing" } });
    expect(screen.getByText("No matching files")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /beta\.md/ })).toBeNull();
  });

  it("opens the clicked file and dismisses", async () => {
    const { store } = renderPicker();

    fireEvent.click(screen.getByRole("button", { name: /beta\.md/ }));

    await waitFor(() =>
      expect(store.getState().tabs.activeTabId).toBe("task-artifact:/workspace/docs/beta.md"),
    );
    expect(store.getState().tabs.byId["task-artifact:/workspace/docs/beta.md"]?.content).toBe(
      "disk:/workspace/docs/beta.md",
    );
    expect(store.getState().uiPrefs.recentsPickerVisible).toBe(false);
  });

  it("supports keyboard open and dismissal paths", async () => {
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
