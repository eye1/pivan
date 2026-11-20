import { createRef } from "react";
import { Provider } from "react-redux";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Sidebar } from "../surfaces/Sidebar";
import { createTestStore } from "./factories/store";
import { installResizeObserverMock } from "./test-utils";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { allReposGitStatusRefreshed } from "../features/git/state/gitSlice";
import { sidebarViewChanged } from "../store/slices/uiPrefsSlice";
import { tabContentDirtied } from "../features/editor/state/tabsSlice";
import { readWorkspaceFile } from "../services/workspace";
import type { TreeApi } from "react-arborist";
import type { ProjectTreeNode } from "../types";

vi.mock("../services/workspace", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/workspace")>()),
  readWorkspaceFile: vi.fn(),
}));
vi.mock("../features/git/state/explicitCleanup", () => ({
  requestHarnessGitCleanup: vi.fn(),
}));
vi.mock("../features/workspace/hooks/useResolveGitHubUrl", () => ({
  useResolveGitHubUrl: () => ({ resolve: async () => null }),
}));

describe("Sidebar Diff internal open composition", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    installResizeObserverMock();
  });

  it("reaches the real project opener and reuses an existing dirty tab", async () => {
    const path = "/ws/docs/exact file (1).md";
    vi.mocked(readWorkspaceFile).mockResolvedValue("# Original");
    const store = createTestStore();
    store.dispatch(workspaceLoaded({ root: "/ws", epics: [], repos: [] }));
    store.dispatch(sidebarViewChanged("diff"));
    store.dispatch(
      allReposGitStatusRefreshed([
        {
          repoRoot: "/ws",
          branch: "main",
          displayName: "workspace",
          rootKind: "harness-control",
          rootKindLabel: "Harness",
          repoName: null,
          worktreeName: null,
          upstream: null,
          aheadBy: 0,
          behindBy: 0,
          files: [{ path, repoRelativePath: "docs/exact file (1).md", status: "M" }],
        },
      ]),
    );
    render(
      <Provider stabilityCheck="always" store={store}>
        <Sidebar
          isFileSearchVisible={false}
          setIsFileSearchVisible={vi.fn()}
          fileSearchQuery=""
          setFileSearchQuery={vi.fn()}
          fileSearchResults={[]}
          isSearchingFiles={false}
          projectTreeRef={createRef<TreeApi<ProjectTreeNode>>()}
          fileSearchInputRef={createRef<HTMLInputElement>()}
        />
      </Provider>,
    );
    fireEvent.click(screen.getByTitle("Expand workspace"));
    const open = () => {
      fireEvent.contextMenu(screen.getByText("exact file (1).md"));
      fireEvent.click(screen.getByRole("button", { name: "Open in Pivan" }));
    };
    const previousDiffPath = store.getState().git.selectedDiffPath;
    const previousTreePath = store.getState().workspace.projectSelectedPath;
    open();
    await waitFor(() => expect(store.getState().tabs.activeTabId).toBe(`project:${path}`));
    expect(readWorkspaceFile).toHaveBeenCalledExactlyOnceWith(path);
    expect(store.getState().git.selectedDiffPath).toBe(previousDiffPath);
    expect(store.getState().workspace.projectSelectedPath).toBe(previousTreePath);
    expect(screen.queryByText("Open in Pivan")).toBeNull();
    const id = store.getState().tabs.activeTabId!;
    store.dispatch(tabContentDirtied({ tabId: id }));
    open();
    await waitFor(() => expect(store.getState().tabs.byId[id].isDirty).toBe(true));
    expect(store.getState().tabs.order).toEqual([id]);
    expect(readWorkspaceFile).toHaveBeenCalledTimes(1);
  });
});
