import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { RecentsPickerModal } from "../features/editor/ui/RecentsPickerModal";
import { fileOpened } from "../features/editor/state/recentsSlice";
import { userRecentsPickerShown } from "../store/slices/uiPrefsSlice";
import { installScrollIntoViewMock, renderWithProviders } from "./test-utils";
import { createTestStore } from "./factories/store";
import { makeWorkspaceSummary } from "./factories/workspace";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { openFile } from "../features/editor/commands";
import { selectActiveTab } from "../features/editor/state/tabsSelectors";
import { logAutoRefreshChanged, userTabClosed } from "../features/editor/state/tabsSlice";
import type { LogTailSnapshot } from "../shared/logTail";

const readWorkspaceFileMock = vi.hoisted(() => vi.fn());
const readLogTailMock = vi.hoisted(() => vi.fn());

vi.mock("../services/workspace", () => ({
  readWorkspaceFile: readWorkspaceFileMock,
  readLogTail: readLogTailMock,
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

  it.each(["click", "list Enter", "filter Enter"] as const)(
    "reopens filtered recent logs with real openFile via %s and preserves reuse settings",
    async (gesture) => {
      const store = createTestStore();
      store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/workspace" })));
      const path = "/workspace/build.LOG";
      const snapshot: LogTailSnapshot = {
        state: "ready",
        path,
        text: "native log output",
        message: null,
        size: 17,
        start: 0,
        version: "1",
        omittedPrefix: false,
      };
      readLogTailMock.mockResolvedValue(snapshot);
      await store.dispatch(openFile({ path, source: "project" }));
      const logId = store.getState().tabs.activeTabId!;
      store.dispatch(userTabClosed(logId));
      store.dispatch(fileOpened({ path: "/workspace/other.md", source: "task-artifact" }));
      store.dispatch(userRecentsPickerShown());
      const { container } = renderWithProviders(<RecentsPickerModal />, { store });
      const activate = async () => {
        const input = screen.getByPlaceholderText("Type to filter…");
        fireEvent.change(input, { target: { value: "BUILD" } });
        expect(screen.queryByRole("button", { name: /other\.md/ })).toBeNull();
        if (gesture === "click")
          fireEvent.click(screen.getByRole("button", { name: /build\.LOG/ }));
        else if (gesture === "list Enter") {
          (container.querySelector(".recents-picker-list") as HTMLElement).focus();
          fireEvent.keyDown(window, { key: "Enter" });
        } else {
          input.focus();
          fireEvent.keyDown(input, { key: "Enter" });
        }
        await waitFor(() => expect(store.getState().tabs.activeTabId).toBe(logId));
        expect(store.getState().uiPrefs.recentsPickerVisible).toBe(false);
      };
      await activate();
      expect(selectActiveTab(store.getState())).toMatchObject({
        kind: "log-preview",
        isReadOnly: true,
        autoRefresh: true,
        snapshot,
      });
      store.dispatch(logAutoRefreshChanged({ tabId: logId, enabled: false }));
      const retained = store.getState().tabs.byId[logId];
      await store.dispatch(openFile({ path: "/workspace/doc.ts", source: "project" }));
      store.dispatch(userRecentsPickerShown());
      await screen.findByText("Recent files");
      await activate();
      expect(selectActiveTab(store.getState())).toBe(retained);
      expect(readLogTailMock).toHaveBeenCalledTimes(2);
      expect(readLogTailMock).toHaveBeenLastCalledWith("/workspace", path);
      expect(store.getState().recents.entries.map((entry) => entry.path)).toEqual([
        path,
        "/workspace/doc.ts",
        "/workspace/other.md",
      ]);
    },
  );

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
