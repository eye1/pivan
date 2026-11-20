import { createRef } from "react";
import { Provider } from "react-redux";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Sidebar } from "../surfaces/Sidebar";
import { createTestStore } from "./factories/store";
import { installResizeObserverMock } from "./test-utils";
import { sourceBrowserSlice } from "../features/workspace/state/sourceBrowserSlice";
import { workspaceSlice } from "../features/workspace/state/workspaceSlice";
import { gitDiffPathSelected } from "../features/git/state/gitSlice";
import { harnessSlice } from "../store/slices/harnessSlice";
import { uiPrefsSlice } from "../store/slices/uiPrefsSlice";
import * as sourceService from "../services/sourceBrowser";
import { tabsSlice } from "../features/editor/state/tabsSlice";

vi.mock("../services/sourceBrowser");
vi.mock("../services/workspace");
vi.mock("../surfaces/PiSessionPanel", () => ({ PiSessionsSidebarPane: () => null }));
vi.mock("../features/workspace/hooks/useResolveGitHubUrl", () => ({
  useResolveGitHubUrl: () => ({ resolve: async () => null }),
}));

const checkout = "/repos/app";
const group = "pivan:repository:app";
const root = "pivan:sources";
const actions = sourceBrowserSlice.actions;
const entry = (path: string, isDirectory = false) => ({
  path,
  name: path.split("/").pop()!,
  isDirectory,
  isFile: !isDirectory,
});

async function fixture(expanded: boolean) {
  const store = createTestStore();
  store.dispatch(workspaceSlice.actions.workspaceLoaded({ root: "/ws", epics: [], repos: [] }));
  store.dispatch(
    workspaceSlice.actions.directoryLoaded({ path: "/ws", entries: [entry("/ws/workspace.txt")] }),
  );
  store.dispatch(uiPrefsSlice.actions.sidebarViewChanged("project"));
  const catalog: sourceService.SourceCheckout[] = [
    { path: checkout, kind: "primary", name: "app", repository: "app" },
  ];
  const files = [entry(`${checkout}/note.txt`), entry(`${checkout}/child`, true)];
  const settle = (
    path: string,
    value: { catalog?: sourceService.SourceCheckout[]; entries?: ReturnType<typeof entry>[] },
  ) => {
    store.dispatch(actions.requestStarted({ path, id: path }));
    store.dispatch(
      actions.requestSettled({
        path,
        id: path,
        generation: store.getState().sourceBrowser.generation,
        ...value,
      }),
    );
  };
  settle(root, { catalog });
  settle(checkout, { entries: files });
  if (expanded) {
    for (const path of [group, checkout])
      store.dispatch(actions.expansionChanged({ path, open: true }));
    store.dispatch(actions.selectionChanged(`${checkout}/note.txt`));
  }
  vi.mocked(sourceService.readSourceCatalog).mockResolvedValue(catalog);
  vi.mocked(sourceService.readSourceDirectory).mockResolvedValue(files);
  vi.mocked(sourceService.readSourceFile).mockResolvedValue("note");
  const props: React.ComponentProps<typeof Sidebar> = {
    isFileSearchVisible: false,
    setIsFileSearchVisible: vi.fn(),
    fileSearchQuery: "",
    setFileSearchQuery: vi.fn(),
    fileSearchResults: [],
    isSearchingFiles: false,
    projectTreeRef: createRef(),
    fileSearchInputRef: createRef(),
  };
  const view = render(
    <Provider stabilityCheck="always" store={store}>
      <Sidebar {...props} />
    </Provider>,
  );
  fireEvent.click(screen.getByRole("tab", { name: "Sources" }));
  // Initial discovery is now part of visiting Sources, not the later no-churn burst.
  await waitFor(() => expect(sourceService.readSourceCatalog).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(store.getState().sourceBrowser.requests).toEqual({}));
  vi.clearAllMocks();
  const burst = () => {
    for (let tick = 0; tick < 20; tick++) {
      act(() => {
        store.dispatch(gitDiffPathSelected(`/ws/fact-${tick}`));
        store.dispatch(harnessSlice.actions.agentBusy({ sessionId: 7, now: tick }));
      });
      view.rerender(
        <Provider stabilityCheck="always" store={store}>
          <Sidebar {...props} fileSearchQuery={`parent-${tick}`} />
        </Provider>,
      );
    }
  };
  return { store, settle, burst, ...view };
}

// Real react-arborist proves DOM continuity; only platform IO/session presentation are doubled.
describe("Sources in connected Sidebar with real react-arborist", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    installResizeObserverMock();
  });

  it.each([false, true])(
    "retains row DOM, focus, selection and scroll during unrelated bursts (expanded=%s)",
    async (expanded) => {
      const { store, container, burst } = await fixture(expanded);
      const name = expanded ? "note.txt" : "app";
      const pane = within(screen.getByRole("tabpanel"));
      const row = (await pane.findByText(name)).closest("button")!;
      const workspaceRow = screen.getByRole("button", { name: /workspace.txt/, hidden: true });
      const state = store.getState().sourceBrowser;
      const scroller = container.querySelector<HTMLElement>(
        ".sources-tree-section .project-arborist > div",
      )!;
      scroller.scrollTop = 19;
      row.focus();
      burst();
      expect(pane.getByText(name).closest("button")).toBe(row);
      expect(screen.getByRole("button", { name: /workspace.txt/, hidden: true })).toBe(
        workspaceRow,
      );
      expect(document.activeElement).toBe(row);
      expect(scroller.scrollTop).toBe(19);
      expect(store.getState().sourceBrowser).toBe(state);
      if (expanded) expect(row).toHaveClass("active");
      expect(sourceService.readSourceCatalog).not.toHaveBeenCalled();
      expect(sourceService.readSourceDirectory).not.toHaveBeenCalled();
      expect(sourceService.readSourceFile).not.toHaveBeenCalled();
      fireEvent.click(row);
      if (expanded)
        await waitFor(() => expect(sourceService.readSourceFile).toHaveBeenCalledTimes(1));
      else {
        await screen.findByRole("button", { name: /Primary clone/ });
        expect(store.getState().sourceBrowser.expanded).toEqual([group]);
        expect(sourceService.readSourceCatalog).not.toHaveBeenCalled();
        expect(sourceService.readSourceDirectory).not.toHaveBeenCalled();
      }
    },
  );

  it("renders direct depth-zero rows, preserves nesting and protects semantic containers", async () => {
    const { container, store } = await fixture(true);
    const sources = within(screen.getByRole("tabpanel", { name: "Sources" }));
    const repository = sources.getByRole("button", { name: /app$/ });
    const primary = sources.getByRole("button", { name: /Primary clone/ });
    const file = sources.getByRole("button", { name: /note.txt/ });
    const workspaceFile = screen.getByRole("button", { name: /workspace.txt/, hidden: true });
    expect(repository.parentElement?.style.paddingLeft).toBe(
      workspaceFile.parentElement?.style.paddingLeft,
    );
    expect(primary.parentElement?.style.paddingLeft).not.toBe(
      repository.parentElement?.style.paddingLeft,
    );
    expect(file.parentElement?.style.paddingLeft).not.toBe(
      primary.parentElement?.style.paddingLeft,
    );
    expect(screen.queryByRole("button", { name: /📁\s*Workspace$/, hidden: true })).toBeNull();
    expect(screen.queryByRole("button", { name: /📁\s*Sources$/, hidden: true })).toBeNull();
    expect(store.getState().sourceBrowser.expanded).not.toContain(root);
    fireEvent.contextMenu(repository);
    expect(screen.queryByRole("button", { name: "New .txt file" })).toBeNull();
    fireEvent.contextMenu(container.querySelector(".sources-tree-section .project-tree-panel")!);
    expect(screen.queryByRole("button", { name: "New .txt file" })).toBeNull();
    fireEvent.contextMenu(primary);
    expect(screen.queryByRole("button", { name: /Delete/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "New .txt file" }));
    expect(store.getState().modal.createEntryRequest).toMatchObject({
      parentPath: checkout,
      sourceCheckout: checkout,
    });
    fireEvent.click(sources.getByRole("button", { name: /app$/ }));
    expect(store.getState().sourceBrowser.expanded).not.toContain(group);
    await waitFor(() => expect(sources.queryByRole("button", { name: /note.txt/ })).toBeNull());
    fireEvent.click(sources.getByRole("button", { name: /app$/ }));
    expect(await sources.findByRole("button", { name: /note.txt/ })).toBeVisible();
    fireEvent.click(sources.getByRole("button", { name: "Refresh Sources" }));
    await waitFor(() =>
      expect(sourceService.readSourceDirectory).toHaveBeenCalledWith(checkout, checkout),
    );
  });

  it("retains both real trees and dirty source buffers through hidden-pane and main-tab round trips", async () => {
    const { store, container, burst, settle } = await fixture(true);
    const sourceRow = await screen.findByRole("button", { name: /note.txt/ });
    fireEvent.click(sourceRow);
    await waitFor(() => expect(store.getState().tabs.order).toHaveLength(1));
    const tabId = store.getState().tabs.order[0];
    act(() =>
      store.dispatch(
        tabsSlice.actions.tabEditorSnapshotCaptured({
          tabId,
          content: "dirty note",
          viewState: null,
        }),
      ),
    );
    const sourceState = store.getState().sourceBrowser;
    const scroller = container.querySelector<HTMLElement>(
      ".sources-tree-section .project-arborist > div",
    )!;
    scroller.scrollTop = 19;
    const workspaceRow = screen.getByRole("button", { name: /workspace.txt/, hidden: true });
    vi.clearAllMocks();
    for (let round = 0; round < 3; round++) {
      fireEvent.click(screen.getByRole("tab", { name: "Workspace" }));
      expect(screen.queryByRole("button", { name: /note.txt/ })).toBeNull();
      expect(screen.getByRole("button", { name: /workspace.txt/ })).toBe(workspaceRow);
      expect(container.querySelector("#files-sources-pane")).toHaveAttribute("inert");
      for (const name of ["Epics (⌘4)", "Diff (⌘3)", "AI Sessions (⌘1)"]) {
        fireEvent.click(screen.getByRole("button", { name }));
        fireEvent.click(screen.getByRole("button", { name: "Files (⌘2)" }));
      }
      fireEvent.click(screen.getByRole("tab", { name: "Sources" }));
      expect(screen.getByRole("button", { name: /note.txt/ })).toBe(sourceRow);
      expect(scroller.scrollTop).toBe(19);
    }
    burst();
    expect(store.getState().sourceBrowser).toBe(sourceState);
    expect(store.getState().tabs.byId[tabId]).toMatchObject({
      content: "dirty note",
      isDirty: true,
    });
    expect(sourceService.readSourceCatalog).not.toHaveBeenCalled();
    expect(sourceService.readSourceDirectory).not.toHaveBeenCalled();
    expect(sourceService.readSourceFile).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("tab", { name: "Workspace" }));
    act(() => settle(checkout, { entries: [entry(`${checkout}/fresh.txt`)] }));
    expect(screen.queryByRole("button", { name: /fresh.txt/ })).toBeNull();
    expect(store.getState().uiPrefs.filesSubtab).toBe("workspace");
    fireEvent.click(screen.getByRole("tab", { name: "Sources" }));
    expect(await screen.findByRole("button", { name: /fresh.txt/ })).toBeVisible();
  });

  it("keeps a child context menu usable through bursts and uses the current catalog after replacement", async () => {
    const { store, burst, settle } = await fixture(true);
    fireEvent.contextMenu(await screen.findByRole("button", { name: /child/ }));
    const menuItem = screen.getByRole("button", { name: "New .txt file" });
    burst();
    expect(screen.getByRole("button", { name: "New .txt file" })).toBe(menuItem);
    fireEvent.click(menuItem);
    expect(store.getState().modal.createEntryRequest).toMatchObject({
      parentPath: `${checkout}/child`,
      sourceCheckout: checkout,
    });
    const next = "/worktrees/app/current";
    act(() => {
      settle(root, {
        catalog: [{ path: next, kind: "worktree", name: "current", repository: "app" }],
      });
      settle(next, { entries: [entry(`${next}/fresh.txt`)] });
      store.dispatch(actions.expansionChanged({ path: next, open: true }));
    });
    expect(screen.queryByText("note.txt")).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: /fresh.txt/ }));
    await waitFor(() =>
      expect(sourceService.readSourceFile).toHaveBeenCalledWith(next, `${next}/fresh.txt`),
    );
    fireEvent.contextMenu(screen.getByRole("button", { name: /Worktree · current/ }));
    fireEvent.click(screen.getByRole("button", { name: "Remove worktree…" }));
    expect(store.getState().modal.removeWorktreeRequest).toMatchObject({
      workspace: "/ws",
      checkout: { path: next },
      generation: store.getState().sourceBrowser.generation,
    });
  });

  it("shows genuine pending, error, listing and workspace-generation changes", async () => {
    const { store, settle } = await fixture(true);
    await screen.findByText("note.txt");
    act(() => store.dispatch(actions.requestStarted({ path: checkout, id: "pending" })));
    expect(screen.getByText("loading")).toBeDefined();
    act(() =>
      store.dispatch(
        actions.requestSettled({
          path: checkout,
          id: "pending",
          generation: store.getState().sourceBrowser.generation,
          error: "access refused",
        }),
      ),
    );
    expect(screen.getByRole("alert")).toHaveTextContent("access refused");
    expect(screen.queryByText("loading")).toBeNull();
    act(() => settle(checkout, { entries: [entry(`${checkout}/added.txt`)] }));
    expect(await screen.findByText("added.txt")).toBeDefined();
    expect(screen.queryByText("note.txt")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    act(() =>
      store.dispatch(
        workspaceSlice.actions.workspaceLoaded({ root: "/other", epics: [], repos: [] }),
      ),
    );
    expect(screen.queryByText("added.txt")).toBeNull();
    expect(store.getState().sourceBrowser.generation).toBe(2);
    await waitFor(() => expect(store.getState().sourceBrowser.requests).toEqual({}));
    expect(store.getState().sourceBrowser.expanded).toEqual([]);
    expect(sourceService.readSourceCatalog).toHaveBeenCalledTimes(1);
    expect(sourceService.readSourceDirectory).not.toHaveBeenCalled();
  });
});
