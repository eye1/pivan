import { useState, createRef } from "react";
import { Provider } from "react-redux";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { TreeApi } from "react-arborist";
import type { ProjectTreeNode } from "../types";
import { invoke } from "@tauri-apps/api/core";
import { Sidebar } from "../surfaces/Sidebar";
import { createTestStore } from "./factories/store";
import { makeWorkspaceSummary } from "./factories/workspace";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { refreshWorkspaceFiles } from "../features/workspace/state/workspaceThunks";
import { sidebarViewChanged, filesSubtabChanged } from "../store/slices/uiPrefsSlice";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("../features/workspace/ui/ProjectTreePanel", () => ({ ProjectTreePanel: () => null }));
vi.mock("../surfaces/PiSessionPanel", () => ({ PiSessionsSidebarPane: () => null }));
afterEach(cleanup);

it("keeps accessible Refresh beside expanded Search, busy through the read and preserves query/focus/navigation", async () => {
  let finish!: (entries: []) => void;
  vi.mocked(invoke)
    .mockReset()
    .mockImplementation(
      () =>
        new Promise<[]>((resolve) => {
          finish = resolve;
        }),
    );
  const store = createTestStore();
  store.dispatch(workspaceLoaded(makeWorkspaceSummary()));
  store.dispatch(sidebarViewChanged("project"));
  store.dispatch(filesSubtabChanged("workspace"));
  const input = createRef<HTMLInputElement>();
  function Fixture() {
    const [visible, setVisible] = useState(true);
    const [query, setQuery] = useState("kept-query");
    return (
      <Sidebar
        isFileSearchVisible={visible}
        setIsFileSearchVisible={setVisible}
        fileSearchQuery={query}
        setFileSearchQuery={setQuery}
        fileSearchResults={[]}
        isSearchingFiles={false}
        projectTreeRef={createRef<TreeApi<ProjectTreeNode>>()}
        fileSearchInputRef={input}
      />
    );
  }
  render(
    <Provider stabilityCheck="always" store={store}>
      <Fixture />
    </Provider>,
  );
  const refresh = screen.getByRole("button", { name: "Refresh Workspace files" });
  expect(refresh.tagName).toBe("BUTTON");
  refresh.focus();
  // detail=0 is the DOM activation shape used by keyboard button activation;
  // native trusted key delivery is not claimed by this component fixture.
  fireEvent.click(refresh, { detail: 0 });
  expect(refresh.getAttribute("aria-busy")).toBe("true");
  expect(refresh).toHaveProperty("disabled", true);
  expect(screen.getByRole("textbox", { name: "Search filenames" })).toHaveProperty(
    "value",
    "kept-query",
  );
  await act(async () => {
    finish([]);
  });
  await waitFor(() => expect(refresh).toHaveProperty("disabled", false));
  expect(refresh.getAttribute("aria-busy")).toBe("false");
  expect(screen.getByRole("textbox", { name: "Search filenames" })).toHaveProperty(
    "value",
    "kept-query",
  );
  expect(store.getState().uiPrefs.filesSubtab).toBe("workspace");
  expect(store.getState().selection.taskPath).toBeNull();
  expect(store.getState().tabs.order).toEqual([]);
  expect(
    vi.mocked(invoke).mock.calls.filter((call) => call[0] === "read_workspace_directory"),
  ).toEqual([["read_workspace_directory", { path: "/ws", physicalOnly: true }]]);
  const sameInput = input.current;
  sameInput?.focus();
  expect(document.activeElement).toBe(sameInput);
  vi.mocked(invoke).mockResolvedValue([]);
  await act(async () => {
    await store.dispatch(refreshWorkspaceFiles());
  });
  expect(input.current).toBe(sameInput);
  expect(document.activeElement).toBe(sameInput);
  expect(sameInput).toHaveProperty("value", "kept-query");
});
