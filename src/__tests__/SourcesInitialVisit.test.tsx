import { StrictMode, createRef } from "react";
import { Provider } from "react-redux";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Sidebar } from "../surfaces/Sidebar";
import { createTestStore } from "./factories/store";
import { installResizeObserverMock } from "./test-utils";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { sourceBrowserSlice } from "../features/workspace/state/sourceBrowserSlice";
import { uiPrefsSlice } from "../store/slices/uiPrefsSlice";
import * as service from "../services/sourceBrowser";

vi.mock("../services/sourceBrowser");
vi.mock("../services/workspace");
vi.mock("../surfaces/PiSessionPanel", () => ({ PiSessionsSidebarPane: () => null }));
vi.mock("../features/workspace/hooks/useResolveGitHubUrl", () => ({
  useResolveGitHubUrl: () => ({ resolve: async () => null }),
}));
const group = "pivan:repository:app";
const prefs = uiPrefsSlice.actions;
const catalog = [{ path: "/repos/app", kind: "primary" as const, name: "app", repository: "app" }];
function fixture(visibleSources = false, workspace = true) {
  const store = createTestStore();
  if (workspace) store.dispatch(workspaceLoaded({ root: "/ws", epics: [], repos: [] }));
  store.dispatch(prefs.sidebarHiddenSet(false));
  store.dispatch(prefs.sidebarViewChanged("project"));
  if (visibleSources) store.dispatch(prefs.filesSubtabChanged("sources"));
  render(
    <StrictMode>
      <Provider stabilityCheck="always" store={store}>
        <Sidebar
          isFileSearchVisible={false}
          setIsFileSearchVisible={vi.fn()}
          fileSearchQuery=""
          setFileSearchQuery={vi.fn()}
          fileSearchResults={[]}
          isSearchingFiles={false}
          projectTreeRef={createRef()}
          fileSearchInputRef={createRef()}
        />
      </Provider>
    </StrictMode>,
  );
  return store;
}
async function discovered(store: ReturnType<typeof createTestStore>, count = 1) {
  await waitFor(() => expect(service.readSourceCatalog).toHaveBeenCalledTimes(count));
  await waitFor(() => expect(store.getState().sourceBrowser.requests).toEqual({}));
}
beforeEach(() => {
  vi.resetAllMocks();
  installResizeObserverMock();
  vi.mocked(service.readSourceCatalog).mockResolvedValue(catalog);
});
describe("first visible Sources visit in connected real trees", () => {
  it("defaults to Workspace, initializes by keyboard once, and preserves manual collapse across visibility round trips", async () => {
    const store = fixture();
    expect(screen.getByRole("tab", { name: "Workspace" })).toHaveAttribute("aria-selected", "true");
    expect(service.readSourceCatalog).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByRole("tab", { name: "Workspace" }), { key: "ArrowRight" });
    await discovered(store);
    expect(await screen.findByRole("button", { name: /app$/ })).toBeVisible();
    expect(store.getState().sourceBrowser.expanded).toEqual([]);
    expect(screen.queryByRole("button", { name: /Primary clone/ })).toBeNull();
    expect(service.readSourceDirectory).not.toHaveBeenCalled();
    expect(service.readSourceFile).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /app$/ }));
    expect(store.getState().sourceBrowser.expanded).toEqual([group]);
    expect(screen.getByRole("button", { name: /Primary clone/ })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: /app$/ }));
    expect(store.getState().sourceBrowser.expanded).toEqual([]);
    fireEvent.keyDown(screen.getByRole("tab", { name: "Sources" }), { key: "Home" });
    fireEvent.keyDown(screen.getByRole("tab", { name: "Workspace" }), { key: "ArrowRight" });
    fireEvent.click(screen.getByRole("button", { name: "Epics (⌘4)" }));
    fireEvent.click(screen.getByRole("button", { name: "Files (⌘2)" }));
    act(() => store.dispatch(prefs.sidebarHiddenSet(true)));
    act(() => store.dispatch(prefs.sidebarHiddenSet(false)));
    act(() => store.dispatch(workspaceLoaded({ root: "/ws", epics: [], repos: [] })));
    expect(store.getState().sourceBrowser.expanded).toEqual([]);
    expect(service.readSourceCatalog).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: /app$/ })).toBeVisible();
    expect(screen.queryByRole("button", { name: /Primary clone/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Refresh Sources" }));
    await discovered(store, 2);
    expect(service.readSourceDirectory).not.toHaveBeenCalled();
    expect(service.readSourceFile).not.toHaveBeenCalled();
  });

  it("waits for valid workspace and actual visibility, and initializes new workspace while selected", async () => {
    const store = fixture(true, false);
    expect(service.readSourceCatalog).not.toHaveBeenCalled();
    act(() => store.dispatch(prefs.sidebarHiddenSet(true)));
    act(() => store.dispatch(workspaceLoaded({ root: "/ws", epics: [], repos: [] })));
    expect(service.readSourceCatalog).not.toHaveBeenCalled();
    act(() => store.dispatch(prefs.sidebarViewChanged("tasks")));
    act(() => store.dispatch(prefs.sidebarHiddenSet(false)));
    expect(service.readSourceCatalog).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Files (⌘2)" }));
    await discovered(store);
    act(() =>
      store.dispatch(sourceBrowserSlice.actions.expansionChanged({ path: group, open: true })),
    );
    act(() => store.dispatch(workspaceLoaded({ root: "/other", epics: [], repos: [] })));
    await discovered(store, 2);
    expect(store.getState().sourceBrowser.expanded).toEqual([]);
    expect(await screen.findByRole("button", { name: /app$/ })).toBeVisible();
    expect(service.readSourceDirectory).not.toHaveBeenCalled();
    expect(service.readSourceFile).not.toHaveBeenCalled();
  });
});
