import { StrictMode, createRef } from "react";
import { Provider } from "react-redux";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { beforeEach, expect, it, vi } from "vitest";
import { Sidebar } from "../surfaces/Sidebar";
import { createTestStore } from "./factories/store";
import { installResizeObserverMock } from "./test-utils";
import { workspaceLoaded, directoryLoaded } from "../features/workspace/state/workspaceSlice";
import { loadSourceDirectory } from "../features/workspace/state/sourceBrowserThunks";
import { tabsSlice } from "../features/editor/state/tabsSlice";
import { uiPrefsSlice } from "../store/slices/uiPrefsSlice";
import type { SourceCheckout } from "../services/sourceBrowser";
import type { FileTreeEntry } from "../types";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("../surfaces/PiSessionPanel", () => ({ PiSessionsSidebarPane: () => null }));
vi.mock("../features/workspace/hooks/useResolveGitHubUrl", () => ({
  useResolveGitHubUrl: () => ({ resolve: async () => null }),
}));
const primary = "/configured repos/primary-only";
const mixed = "/configured repos/mixed";
const worktree = "/configured worktrees/mixed/task";
const entry = (path: string, isDirectory = false): FileTreeEntry => ({
  path,
  name: path.split("/").pop()!,
  isDirectory,
  isFile: !isDirectory,
});
const primaries: SourceCheckout[] = [
  { path: primary, repository: "primary-only", name: "primary-only", kind: "primary" },
  { path: mixed, repository: "mixed", name: "mixed", kind: "primary" },
];
let catalog: SourceCheckout[];
const requests = () =>
  vi
    .mocked(invoke)
    .mock.calls.filter(([c]) => c === "source_browser")
    .map(([, a]) => (a as { request: Record<string, unknown> }).request);
beforeEach(() => {
  installResizeObserverMock();
  catalog = [...primaries, { path: worktree, repository: "mixed", name: "task", kind: "worktree" }];
  vi.mocked(invoke)
    .mockReset()
    .mockImplementation(async (command, args) => {
      if (command !== "source_browser") throw new Error(`Unexpected native command: ${command}`);
      const request = (args as { request: Record<string, unknown> }).request;
      if (request.operation === "catalog") return catalog;
      if (!catalog.some((c) => c.path === request.checkout)) throw new Error("missing checkout");
      if (request.operation === "list")
        return [entry(`${request.path}/child`, true), entry(`${request.path}/note.txt`)];
      if (request.operation === "read") return "disk contents";
      throw new Error(`Unexpected source operation: ${request.operation}`);
    });
});

it("discovers primary-only clones through transport, lazily opens them and retains mixed primaries after the last worktree disappears", async () => {
  const store = createTestStore();
  store.dispatch(workspaceLoaded({ root: "/ws", epics: [], repos: [] }));
  store.dispatch(directoryLoaded({ path: "/ws", entries: [entry("/ws/workspace.txt")] }));
  store.dispatch(uiPrefsSlice.actions.sidebarHiddenSet(false));
  store.dispatch(uiPrefsSlice.actions.sidebarViewChanged("project"));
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
  fireEvent.click(screen.getByRole("tab", { name: "Sources" }));
  expect(await screen.findByRole("button", { name: /primary-only$/ })).toBeVisible();
  expect(store.getState().sourceBrowser.catalog).toEqual(catalog);
  expect(requests()).toEqual([{ operation: "catalog" }]);
  expect(screen.queryByRole("button", { name: /Primary clone/ })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /primary-only$/ }));
  fireEvent.click(await screen.findByRole("button", { name: /Primary clone/ }));
  const note = await screen.findByRole("button", { name: /note.txt/ });
  expect(requests()).toContainEqual({ operation: "list", checkout: primary, path: primary });
  expect(requests().filter((r) => r.operation === "list")).toHaveLength(1);
  expect(screen.queryByText("nested.txt")).toBeNull();
  fireEvent.click(note);
  await waitFor(() => expect(store.getState().tabs.order).toHaveLength(1));
  const tabId = store.getState().tabs.order[0];
  expect(store.getState().tabs.byId[tabId]).toMatchObject({
    content: "disk contents",
    sourceCheckout: primary,
  });
  expect(requests()).toContainEqual({
    operation: "read",
    checkout: primary,
    path: `${primary}/note.txt`,
    image: false,
  });
  act(() =>
    store.dispatch(
      tabsSlice.actions.tabEditorSnapshotCaptured({
        tabId,
        content: "dirty contents",
        viewState: null,
      }),
    ),
  );

  fireEvent.click(screen.getByRole("button", { name: /mixed$/ }));
  expect(await screen.findByRole("button", { name: /Worktree · task/ })).toBeVisible();
  const clones = screen.getAllByRole("button", { name: /Primary clone/ });
  fireEvent.click(clones[0]); // Sorted repository groups put mixed first.
  await waitFor(() => expect(store.getState().sourceBrowser.entries[mixed]).toBeDefined());
  fireEvent.click(screen.getByRole("button", { name: /Worktree · task/ }));
  await waitFor(() => expect(store.getState().sourceBrowser.entries[worktree]).toBeDefined());
  let resolveLate!: (value: FileTreeEntry[]) => void;
  vi.mocked(invoke).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolveLate = resolve;
      }),
  );
  let pending!: Promise<unknown>;
  act(() => {
    pending = store.dispatch(loadSourceDirectory({ checkout: worktree, path: worktree }));
  });
  catalog = primaries;
  fireEvent.click(screen.getByRole("button", { name: "Refresh Sources" }));
  await waitFor(() => expect(store.getState().sourceBrowser.catalog).toEqual(primaries));
  await act(async () => {
    resolveLate([entry(`${worktree}/late.txt`)]);
    await pending;
  });
  await waitFor(() => expect(store.getState().sourceBrowser.requests).toEqual({}));
  expect(screen.queryByRole("button", { name: /Worktree · task/ })).toBeNull();
  expect(screen.getAllByRole("button", { name: /Primary clone/ })).toHaveLength(2);
  expect(screen.getByRole("button", { name: /mixed$/ })).toBeVisible();
  expect(store.getState().sourceBrowser.entries[worktree]).toBeUndefined();
  expect(store.getState().tabs.byId[tabId]).toMatchObject({
    content: "dirty contents",
    isDirty: true,
  });
  expect(requests().filter((r) => r.operation === "read")).toHaveLength(1);
  const sourceState = store.getState().sourceBrowser;
  fireEvent.click(screen.getByRole("tab", { name: "Workspace" }));
  expect(
    within(screen.getByRole("tabpanel")).getByRole("button", { name: /workspace.txt/ }),
  ).toBeVisible();
  fireEvent.click(screen.getByRole("tab", { name: "Sources" }));
  expect(store.getState().sourceBrowser).toBe(sourceState);
  fireEvent.click(screen.getByRole("button", { name: /primary-only$/ }));
  expect(store.getState().sourceBrowser.expanded).not.toContain("pivan:repository:primary-only");
  fireEvent.click(screen.getByRole("button", { name: /primary-only$/ }));
  expect(requests().filter((r) => r.operation === "catalog")).toHaveLength(2);
  fireEvent.click(screen.getByRole("button", { name: "Refresh Sources" }));
  await waitFor(() => expect(requests().filter((r) => r.operation === "catalog")).toHaveLength(3));
  expect(await screen.findByRole("button", { name: /primary-only$/ })).toBeVisible();
  catalog = [];
  fireEvent.click(screen.getByRole("button", { name: "Refresh Sources" }));
  await waitFor(() => expect(store.getState().sourceBrowser.catalog).toEqual([]));
  expect(screen.queryByRole("button", { name: /primary-only$/ })).toBeNull();
  expect(store.getState().tabs.byId[tabId]).toMatchObject({
    content: "dirty contents",
    isDirty: true,
  });
});
