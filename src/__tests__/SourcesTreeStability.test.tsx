import { createRef } from "react";
import { Provider } from "react-redux";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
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

function fixture(expanded: boolean) {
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
    for (const path of [root, group, checkout])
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
    <Provider store={store}>
      <Sidebar {...props} />
    </Provider>,
  );
  const burst = () => {
    for (let tick = 0; tick < 20; tick++) {
      act(() => {
        store.dispatch(gitDiffPathSelected(`/ws/fact-${tick}`));
        store.dispatch(harnessSlice.actions.agentBusy({ sessionId: 7, now: tick }));
      });
      view.rerender(
        <Provider store={store}>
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
      const { store, container, burst } = fixture(expanded);
      const name = expanded ? "note.txt" : "Sources";
      const row = (await screen.findByText(name)).closest("button")!;
      const workspaceRow = screen.getByRole("button", { name: /workspace.txt/ });
      const state = store.getState().sourceBrowser;
      const scroller = container.querySelector<HTMLElement>(
        ".sources-tree-section .project-arborist > div",
      )!;
      scroller.scrollTop = 19;
      row.focus();
      burst();
      expect(screen.getByText(name).closest("button")).toBe(row);
      expect(screen.getByRole("button", { name: /workspace.txt/ })).toBe(workspaceRow);
      expect(document.activeElement).toBe(row);
      expect(scroller.scrollTop).toBe(19);
      expect(store.getState().sourceBrowser).toBe(state);
      if (expanded) expect(row).toHaveClass("active");
      expect(sourceService.readSourceCatalog).not.toHaveBeenCalled();
      expect(sourceService.readSourceDirectory).not.toHaveBeenCalled();
      expect(sourceService.readSourceFile).not.toHaveBeenCalled();
      fireEvent.click(row);
      await waitFor(() =>
        expect(
          expanded ? sourceService.readSourceFile : sourceService.readSourceCatalog,
        ).toHaveBeenCalledTimes(1),
      );
    },
  );

  it("keeps a child context menu usable through bursts and uses the current catalog after replacement", async () => {
    const { store, burst, settle } = fixture(true);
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
    const { store, settle } = fixture(true);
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
    expect(store.getState().sourceBrowser.expanded).toEqual([]);
  });
});
